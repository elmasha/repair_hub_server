import { Router } from 'express'
import { prisma } from '../lib/prisma.js'
import jwt from 'jsonwebtoken'

const router = Router()

// 1. Master Login
router.post('/login', async (req, res) => {
  const { email, password } = req.body
  if (email !== process.env.MASTER_EMAIL || password !== process.env.MASTER_PASSWORD) {
    return res.status(401).json({ error: 'Invalid master credentials' })
  }
  const token = jwt.sign({ type: 'SYSTEM_ADMIN' }, process.env.JWT_ACCESS_SECRET, { expiresIn: '1d' })
  res.json({ token })
})

// 2. Middleware
const requireSystemAdmin = (req, res, next) => {
  const token = req.headers.authorization?.split(' ')[1]
  if (!token) return res.status(401).json({ error: 'Unauthorized' })
  try {
    const decoded = jwt.verify(token, process.env.JWT_ACCESS_SECRET)
    if (decoded.type !== 'SYSTEM_ADMIN') throw new Error('Not admin')
    next()
  } catch (e) { res.status(401).json({ error: 'Invalid admin token' }) }
}

// 3. Get Platform Metrics & All Businesses
router.get('/metrics', requireSystemAdmin, async (req, res, next) => {
  try {
    const totalBusinesses = await prisma.business.count()
    const totalRepairs = await prisma.repairTicket.count()
    
    // What the merchants made
    const revenue = await prisma.payment.aggregate({ _sum: { amount: true } })
    
    // What YOU make (SaaS MRR)
    const activeSubs = await prisma.subscription.findMany({
      where: { status: 'ACTIVE' },
      include: { plan: true }
    })
    
    let platformMRR = 0
    const planBreakdown = {}

    activeSubs.forEach(sub => {
      const price = sub.plan.priceKes
      platformMRR += price
      if (!planBreakdown[sub.plan.name]) {
        planBreakdown[sub.plan.name] = { count: 0, revenue: 0 }
      }
      planBreakdown[sub.plan.name].count += 1
      planBreakdown[sub.plan.name].revenue += price
    })

    // Actual money collected via Invoices
    const paidInvoices = await prisma.invoice.aggregate({
      where: { status: 'paid' },
      _sum: { amountKes: true }
    })

    const businesses = await prisma.business.findMany({
      include: { 
        subscription: { include: { plan: true } },
        _count: { select: { users: true, repairs: true, customers: true } }
      },
      orderBy: { createdAt: 'desc' }
    })

    res.json({
      stats: { 
        totalBusinesses, 
        totalRepairs, 
        totalMerchantRevenue: revenue._sum.amount || 0, 
        platformMRR,
        totalInvoiced: paidInvoices._sum.amountKes || 0
      },
      planBreakdown,
      businesses
    })
  } catch (error) { next(error) }
})

// 4. Deep Dive: Get Single Business + Billing History
router.get('/business/:id', requireSystemAdmin, async (req, res, next) => {
  try {
    const business = await prisma.business.findUnique({
      where: { id: req.params.id },
      include: {
        subscription: { include: { plan: true } },
        users: { select: { id: true, name: true, email: true, role: true } },
        invoices: { orderBy: { createdAt: 'desc' }, take: 10 }
      }
    })
    res.json(business)
  } catch (error) { next(error) }
})

// 5. Toggle Business Active/Suspended
router.patch('/business/:id/toggle', requireSystemAdmin, async (req, res, next) => {
  try {
    const business = await prisma.business.findUnique({ where: { id: req.params.id } })
    const isCurrentlySuspended = business.status === 'SUSPENDED'
    
    const newStatus = isCurrentlySuspended ? 'ACTIVE' : 'SUSPENDED'

    await prisma.business.update({
      where: { id: req.params.id },
      data: { status: newStatus }
    })

    await prisma.subscription.update({
      where: { businessId: req.params.id },
      data: { status: newStatus }
    })

    res.json({ success: true, status: newStatus })
  } catch (error) { next(error) }
})

// 6. Force Activate / Grant Free Time
router.post('/business/:id/activate', requireSystemAdmin, async (req, res, next) => {
  try {
    const { planCode, days } = req.body
    const plan = await prisma.plan.findUnique({ where: { code: planCode } })
    
    const newPeriodEnd = new Date()
    newPeriodEnd.setDate(newPeriodEnd.getDate() + (days || 30))

    await prisma.subscription.update({
      where: { businessId: req.params.id },
      data: { 
        planId: plan.id, 
        status: 'ACTIVE',
        currentPeriodEnd: newPeriodEnd
      }
    })
    
    await prisma.business.update({
      where: { id: req.params.id },
      data: { status: 'ACTIVE' }
    })

    res.json({ success: true })
  } catch (error) { next(error) }
})

export default router