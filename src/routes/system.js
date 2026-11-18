import { Router } from 'express'
import { prisma } from '../lib/prisma.js'
import jwt from 'jsonwebtoken'

const router = Router()

// --- Auth & Middleware ---
router.post('/login', async (req, res) => {
  const { email, password } = req.body
  if (email !== process.env.MASTER_EMAIL || password !== process.env.MASTER_PASSWORD) {
    return res.status(401).json({ error: 'Invalid master credentials' })
  }
  const token = jwt.sign({ type: 'SYSTEM_ADMIN' }, process.env.JWT_ACCESS_SECRET, { expiresIn: '1d' })
  res.json({ token })
})

const requireSystemAdmin = (req, res, next) => {
  const token = req.headers.authorization?.split(' ')[1]
  try {
    const decoded = jwt.verify(token, process.env.JWT_ACCESS_SECRET)
    if (decoded.type !== 'SYSTEM_ADMIN') throw new Error()
    next()
  } catch (e) { res.status(401).json({ error: 'Unauthorized' }) }
}

router.use(requireSystemAdmin)

// --- Platform Overview ---
router.get('/metrics', async (req, res) => {
  const totalBusinesses = await prisma.business.count()
  const totalRepairs = await prisma.repairTicket.count()
  const revenue = await prisma.payment.aggregate({ _sum: { amount: true } })
  
  const businesses = await prisma.business.findMany({
    include: { 
      subscription: { include: { plan: true } },
      _count: { select: { users: true, repairs: true } }
    },
    orderBy: { createdAt: 'desc' }
  })

  res.json({
    stats: { totalBusinesses, totalRepairs, totalRevenue: revenue._sum.amount || 0 },
    businesses
  })
})

// --- Deep Dive into ANY Tenant ---
router.get('/business/:id', async (req, res) => {
  const businessId = req.params.id
  
  const business = await prisma.business.findUnique({
    where: { id: businessId },
    include: {
      subscription: { include: { plan: true } },
      users: { select: { id: true, name: true, email: true, role: true } },
      _count: { select: { customers: true, repairs: true, parts: true } }
    }
  })
  
  // Get recent repairs for this business
  const recentRepairs = await prisma.repairTicket.findMany({
    where: { businessId },
    take: 10,
    orderBy: { createdAt: 'desc' },
    include: { customer: { select: { name: true } } }
  })
  
  const revenue = await prisma.payment.aggregate({ 
    where: { businessId },
    _sum: { amount: true } 
  })

  res.json({ business, recentRepairs, tenantRevenue: revenue._sum.amount || 0 })
})

// --- Manage Subscriptions ---
router.post('/business/:id/change-plan', async (req, res) => {
  const { planCode } = req.body
  const plan = await prisma.plan.findUnique({ where: { code: planCode } })
  
  await prisma.subscription.update({
    where: { businessId: req.params.id },
    data: { 
      planId: plan.id,
      status: 'ACTIVE',
      currentPeriodEnd: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000) // +30 days
    }
  })
  res.json({ success: true })
})

// --- Lock/Unlock ---
router.patch('/business/:id/status', async (req, res) => {
  await prisma.business.update({
    where: { id: req.params.id },
    data: { status: req.body.status }
  })
  res.json({ success: true })
})

export default router