import { Router } from 'express'
import { prisma } from '../lib/prisma.js'
import { verifyPassword, signAccessToken } from '../lib/auth.js' // Use your existing auth functions
import { requireAuth, requireRole } from '../middleware/auth.js'

const router = Router()

// 1. System Admin Login
router.post('/login', async (req, res, next) => {
  try {
    const { email, password } = req.body
    
    const user = await prisma.user.findUnique({ where: { email } })
    
    // Must exist, must be SUPER_ADMIN, and password must match
    if (!user || user.role !== 'SUPER_ADMIN' || !(await verifyPassword(password, user.passwordHash))) {
      return res.status(401).json({ error: 'Invalid admin credentials' })
    }

    // Generate standard access token
    const accessToken = signAccessToken({ 
      sub: user.id, 
      businessId: user.businessId, 
      branchId: user.branchId, 
      role: user.role 
    })
    
    res.json({ token: accessToken })
  } catch (error) {
    next(error)
  }
})

// ---------------------------------------------------------
// All routes below are protected by requireAuth + requireRole
// ---------------------------------------------------------
router.use(requireAuth)
router.use(requireRole('SUPER_ADMIN'))

// 2. Get Platform Metrics
router.get('/metrics', async (req, res, next) => {
  try {
    const totalBusinesses = await prisma.business.count()
    const totalRepairs = await prisma.repairTicket.count()
    
    const revenue = await prisma.payment.aggregate({ _sum: { amount: true } })
    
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

// 3. Deep Dive into a Business
router.get('/business/:id', async (req, res, next) => {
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

// 4. Toggle Business Status
router.patch('/business/:id/toggle', async (req, res, next) => {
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

// 5. Force Activate Subscription--
router.post('/business/:id/activate', async (req, res, next) => {
  try {
    const { planCode, days } = req.body
    const plan = await prisma.plan.findUnique({ where: { code: planCode } })
    
    const newPeriodEnd = new Date()
    newPeriodEnd.setDate(newPeriodEnd.getDate() + (days || 30))

    await prisma.subscription.update({
      where: { businessId: req.params.id },
      data: { planId: plan.id, status: 'ACTIVE', currentPeriodEnd: newPeriodEnd }
    })
    await prisma.business.update({
      where: { id: req.params.id },
      data: { status: 'ACTIVE' }
    })

    res.json({ success: true })
  } catch (error) { next(error) }
})

export default router