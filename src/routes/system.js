import { Router } from 'express'
import { z } from 'zod'
import rateLimit from 'express-rate-limit'
import { prisma } from '../lib/prisma.js'
import { verifyPassword, signAccessToken } from '../lib/auth.js'
import { requireAuth, requireRole } from '../middleware/auth.js'
import { sendInvoiceEmail } from '../lib/mailer.js'

const router = Router()

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function zodGuard(error, res) {
  if (error instanceof z.ZodError) {
    res.status(400).json({ error: error.flatten() })
    return true
  }
  return false
}

// Every privileged mutation writes one of these. Best-effort: never let a
// failed audit write mask the real response, but do await it so it lands
// before the client sees success.
async function audit(req, action, targetType, targetId, metadata = {}) {
  try {
    await prisma.auditLog.create({
      data: {
        actorId: req.user?.sub || null,
        action,
        targetType,
        targetId,
        metadata,
        ip: req.ip,
      },
    })
  } catch (e) {
    // Don't fail the request on audit-write failure; log it loudly instead.
    console.error('[audit] failed to write audit log', { action, targetType, targetId, e })
  }
}

function clampInt(value, { min = 1, max = 365, fallback = 30 } = {}) {
  const n = parseInt(value, 10)
  if (Number.isNaN(n)) return fallback
  return Math.min(Math.max(n, min), max)
}

// ---------------------------------------------------------------------------
// 1. System Admin Login  (rate-limited)
// ---------------------------------------------------------------------------

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many login attempts. Try again in 15 minutes.' },
})

router.post('/login', loginLimiter, async (req, res, next) => {
  try {
    const parsed = z.object({
      email: z.string().email(),
      password: z.string().min(1),
    }).safeParse(req.body)
    if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() })

    const { email, password } = parsed.data
    const user = await prisma.user.findUnique({ where: { email } })

    if (
      !user ||
      user.role !== 'SUPER_ADMIN' ||
      !(await verifyPassword(password, user.passwordHash))
    ) {
      // Audit failed admin login attempts (no actor, but useful signal).
      await audit(req, 'ADMIN_LOGIN_FAILED', 'User', null, { email })
      return res.status(401).json({ error: 'Invalid admin credentials' })
    }

    const accessToken = signAccessToken({
      sub: user.id,
      businessId: user.businessId ?? null,
      branchId: user.branchId ?? null,
      role: user.role,
    })

    await audit(req, 'ADMIN_LOGIN', 'User', user.id)
    res.json({ token: accessToken })
  } catch (error) { next(error) }
})

// Everything below is super-admin only.
router.use(requireAuth)
router.use(requireRole('SUPER_ADMIN'))

// ---------------------------------------------------------------------------
// 2. Get Platform Metrics  (paginated businesses, date-filtered revenue)
// ---------------------------------------------------------------------------

router.get('/metrics', async (req, res, next) => {
  try {
    const parsed = z.object({
      from: z.string().datetime().optional(),
      to: z.string().datetime().optional(),
      page: z.coerce.number().int().min(1).default(1),
      pageSize: z.coerce.number().int().min(1).max(100).default(20),
    }).safeParse(req.query)
    if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() })

    const { from, to, page, pageSize } = parsed.data
    const dateFilter = {}
    if (from) dateFilter.gte = new Date(from)
    if (to) dateFilter.lte = new Date(to)
    const hasDateFilter = Object.keys(dateFilter).length > 0

    const [
      totalBusinesses,
      totalRepairs,
      revenue,
      activeSubs,
      paidInvoices,
      businesses,
    ] = await Promise.all([
      prisma.business.count(),
      prisma.repairTicket.count(),
      prisma.payment.aggregate({
        _sum: { amount: true },
        ...(hasDateFilter ? { where: { createdAt: dateFilter } } : {}),
      }),
      prisma.subscription.findMany({
        where: { status: 'ACTIVE' },
        include: { plan: true },
      }),
      prisma.invoice.aggregate({
        where: {
          status: 'paid',
          ...(hasDateFilter ? { paidAt: dateFilter } : {}),
        },
        _sum: { amountKes: true },
      }),
      prisma.business.findMany({
        include: {
          subscription: { include: { plan: true } },
          _count: { select: { users: true, repairs: true, customers: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ])

    let platformMRR = 0
    const planBreakdown = {}
    for (const sub of activeSubs) {
      const price = sub.plan?.priceKes || 0
      platformMRR += price
      const name = sub.plan?.name || 'Unknown'
      if (!planBreakdown[name]) planBreakdown[name] = { count: 0, revenue: 0 }
      planBreakdown[name].count += 1
      planBreakdown[name].revenue += price
    }

    res.json({
      stats: {
        totalBusinesses,
        totalRepairs,
        totalMerchantRevenue: revenue._sum.amount || 0,
        platformMRR,
        totalInvoiced: paidInvoices._sum.amountKes || 0,
      },
      planBreakdown,
      businesses,
      pagination: {
        page,
        pageSize,
        total: totalBusinesses,
        totalPages: Math.max(1, Math.ceil(totalBusinesses / pageSize)),
      },
    })
  } catch (error) { next(error) }
})

// ---------------------------------------------------------------------------
// 2b. Search / list businesses
// ---------------------------------------------------------------------------

router.get('/businesses', async (req, res, next) => {
  try {
    const parsed = z.object({
      q: z.string().trim().optional(),
      status: z.enum(['ACTIVE', 'TRIAL', 'SUSPENDED', 'CANCELLED']).optional(),
      planCode: z.string().optional(),
      page: z.coerce.number().int().min(1).default(1),
      pageSize: z.coerce.number().int().min(1).max(100).default(20),
    }).safeParse(req.query)
    if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() })

    const { q, status, planCode, page, pageSize } = parsed.data

    const where = {}
    if (status) where.status = status
    if (q) {
      where.OR = [
        { name: { contains: q } },
        { users: { some: { email: { contains: q } } } },
      ]
    }
    if (planCode) {
      where.subscription = { plan: { code: planCode } }
    }

    const [items, total] = await Promise.all([
      prisma.business.findMany({
        where,
        include: {
          subscription: { include: { plan: true } },
          _count: { select: { users: true, repairs: true, customers: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.business.count({ where }),
    ])

    res.json({
      items,
      pagination: {
        page,
        pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
      },
    })
  } catch (error) { next(error) }
})

// ---------------------------------------------------------------------------
// 3. Deep Dive into a Business
// ---------------------------------------------------------------------------

router.get('/business/:id', async (req, res, next) => {
  try {
    const business = await prisma.business.findUnique({
      where: { id: req.params.id },
      include: {
        subscription: { include: { plan: true } },
        users: { select: { id: true, name: true, email: true, role: true } },
        invoices: { orderBy: { createdAt: 'desc' }, take: 10 },
      },
    })
    if (!business) return res.status(404).json({ error: 'Business not found' })
    res.json(business)
  } catch (error) { next(error) }
})

// ---------------------------------------------------------------------------
// 4. Toggle Business Status (Lock/Unlock)
// ---------------------------------------------------------------------------

router.patch('/business/:id/toggle', async (req, res, next) => {
  try {
    const business = await prisma.business.findUnique({ where: { id: req.params.id } })
    if (!business) return res.status(404).json({ error: 'Business not found' })

    const isCurrentlySuspended = business.status === 'SUSPENDED'
    const newStatus = isCurrentlySuspended ? 'ACTIVE' : 'SUSPENDED'

    await prisma.business.update({
      where: { id: req.params.id },
      data: { status: newStatus },
    })

    // Subscription may not exist for a brand-new business; don't fail the toggle.
    await prisma.subscription.updateMany({
      where: { businessId: req.params.id },
      data: { status: newStatus },
    })

    await audit(req, isCurrentlySuspended ? 'BUSINESS_REACTIVATED' : 'BUSINESS_SUSPENDED',
      'Business', req.params.id, { newStatus })

    res.json({ success: true, status: newStatus })
  } catch (error) { next(error) }
})

// ---------------------------------------------------------------------------
// 4b. Extend subscription
// ---------------------------------------------------------------------------

router.patch('/business/:id/extend', async (req, res, next) => {
  try {
    const parsed = z.object({
      days: z.coerce.number().int().min(1).max(365).default(7),
    }).safeParse(req.body)
    if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() })

    const sub = await prisma.subscription.findUnique({
      where: { businessId: req.params.id },
    })
    if (!sub) return res.status(404).json({ error: 'No subscription for this business' })

    // Extend from the later of "now" and the current period end, so an expired
    // sub gets N days from today rather than N days from a date in the past.
    const base = sub.currentPeriodEnd > new Date() ? sub.currentPeriodEnd : new Date()
    const newEnd = new Date(base)
    newEnd.setDate(newEnd.getDate() + parsed.data.days)

    await prisma.subscription.update({
      where: { businessId: req.params.id },
      data: { currentPeriodEnd: newEnd },
    })

    await audit(req, 'SUBSCRIPTION_EXTENDED', 'Business', req.params.id,
      { days: parsed.data.days, newPeriodEnd: newEnd })

    res.json({ success: true, currentPeriodEnd: newEnd })
  } catch (error) { next(error) }
})

// ---------------------------------------------------------------------------
// 4c. Impersonate a business owner
// ---------------------------------------------------------------------------

router.post('/business/:id/impersonate', async (req, res, next) => {
  try {
    const business = await prisma.business.findUnique({ where: { id: req.params.id } })
    if (!business) return res.status(404).json({ error: 'Business not found' })

    const owner = await prisma.user.findFirst({
      where: { businessId: business.id, role: 'OWNER' },
      select: { id: true, businessId: true, branchId: true, role: true },
    })
    if (!owner) return res.status(404).json({ error: 'No owner user for this business' })

    const token = signAccessToken({
      sub: owner.id,
      businessId: owner.businessId,
      branchId: owner.branchId,
      role: owner.role,
      impersonatedBy: req.user.sub, // audit trail on every impersonated request
    })

    await audit(req, 'IMPERSONATE', 'Business', business.id)

    res.json({ token, businessName: business.name })
  } catch (error) { next(error) }
})

// ---------------------------------------------------------------------------
// 5. Mark Invoice as Paid (Manual M-Pesa Verification)
// ---------------------------------------------------------------------------

router.patch('/invoice/:id/pay', async (req, res, next) => {
  try {
    const parsed = z.object({
      reference: z.string().trim().min(3).max(100),
      amountKes: z.coerce.number().positive().optional(),
    }).safeParse(req.body)
    if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() })

    const invoice = await prisma.invoice.findUnique({ 
      where: { id: req.params.id },
      include: { business: { include: { subscription: true } } } 
    })
    if (!invoice) return res.status(404).json({ error: 'Invoice not found' })
    if (invoice.status === 'paid') {
      return res.status(409).json({ error: 'Invoice already marked paid' })
    }

    // 1. Mark the invoice as paid
    await prisma.invoice.update({
      where: { id: req.params.id },
      data: {
        status: 'paid',
        paidAt: new Date(),
        reference: parsed.data.reference, // FIXED: Prisma field is 'reference'
      },
    })

    // 2. AUTOMATICALLY EXTEND THEIR SUBSCRIPTION
    if (invoice.business.subscription) {
      const sub = invoice.business.subscription
      
      const base = sub.currentPeriodEnd > new Date() ? new Date(sub.currentPeriodEnd) : new Date()
      const newPeriodEnd = new Date(base)
      newPeriodEnd.setDate(newPeriodEnd.getDate() + 30)

      await prisma.subscription.updateMany({
        where: { businessId: invoice.businessId }, 
        data: { 
          currentPeriodEnd: newPeriodEnd,
          status: 'ACTIVE' 
        },
      })
      
      await prisma.business.update({
        where: { id: invoice.businessId },
        data: { status: 'ACTIVE' }
      })
    }

    await audit(req, 'INVOICE_MARKED_PAID', 'Invoice', req.params.id, {
      reference: parsed.data.reference,
      amountKes: parsed.data.amountKes ?? invoice.amountKes,
    })

    res.json({ success: true })
  } catch (error) { 
    console.error('❌ CRASH ON INVOICE PAY:', error)
    next(error) 
  }
})

// ---------------------------------------------------------------------------
// 5b. List invoices  (FIXED status enum to match billing.controller.js)
// ---------------------------------------------------------------------------

router.get('/invoices', async (req, res, next) => {
  try {
    const parsed = z.object({
      status: z.enum(['pending', 'paid', 'failed', 'draft', 'sent', 'void']).optional(),
      businessId: z.string().optional(),
      page: z.coerce.number().int().min(1).default(1),
      pageSize: z.coerce.number().int().min(1).max(100).default(20),
    }).safeParse(req.query)
    if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() })

    const { status, businessId, page, pageSize } = parsed.data
    const where = {}
    if (status) where.status = status
    if (businessId) where.businessId = businessId

    const [items, total] = await Promise.all([
      prisma.invoice.findMany({
        where,
        include: { business: { select: { id: true, name: true } } },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.invoice.count({ where }),
    ])

    res.json({
      items,
      pagination: {
        page,
        pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
      },
    })
  } catch (error) { next(error) }
})

// ---------------------------------------------------------------------------
// 5c. Create manual invoice
// ---------------------------------------------------------------------------

router.post('/invoices', async (req, res, next) => {
  try {
    const parsed = z.object({
      businessId: z.string().min(1),
      amountKes: z.coerce.number().positive(),
      description: z.string().trim().min(2).max(500).optional(),
      dueAt: z.string().datetime().optional(),
    }).safeParse(req.body)
    if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() })

    // Include the owner's email so we can send the invoice
    const business = await prisma.business.findUnique({
      where: { id: parsed.data.businessId },
      include: { users: { where: { role: 'OWNER' }, take: 1 } }
    })
    if (!business) return res.status(404).json({ error: 'Business not found' })

    const invoice = await prisma.invoice.create({
      data: {
        businessId: parsed.data.businessId,
        amountKes: parsed.data.amountKes,
        description: parsed.data.description,
        dueAt: parsed.data.dueAt ? new Date(parsed.data.dueAt) : null,
        status: 'sent',
      },
    })

    // Send the email asynchronously (don't block the API response if email is slow)
    const ownerEmail = business.users[0]?.email
    if (ownerEmail) {
      sendInvoiceEmail(ownerEmail, business.name, invoice).then((result) => {
        if (!result.success) console.error(`Failed to email invoice to ${ownerEmail}`)
      })
    }

    await audit(req, 'INVOICE_CREATED', 'Invoice', invoice.id, {
      businessId: parsed.data.businessId,
      amountKes: parsed.data.amountKes,
      emailedTo: ownerEmail || 'NONE'
    })

    res.status(201).json(invoice)
  } catch (error) { next(error) }
})

// ---------------------------------------------------------------------------
// 5d. Email an existing invoice
// ---------------------------------------------------------------------------

router.post('/invoice/:id/email', async (req, res, next) => {
  try {
    const invoice = await prisma.invoice.findUnique({
      where: { id: req.params.id },
      include: {
        business: {
          include: { users: { where: { role: 'OWNER' }, take: 1 } }
        }
      }
    })
    if (!invoice) return res.status(404).json({ error: 'Invoice not found' })

    const ownerEmail = invoice.business.users[0]?.email
    if (!ownerEmail) return res.status(400).json({ error: 'Business owner has no email address' })

    const result = await sendInvoiceEmail(ownerEmail, invoice.business.name, invoice)
    if (!result.success) throw new Error('Email provider failed')

    await audit(req, 'INVOICE_EMAILED', 'Invoice', invoice.id, { sentTo: ownerEmail })
    res.json({ success: true, message: 'Email sent' })
  } catch (error) { next(error) }
})

// ---------------------------------------------------------------------------
// 5e. List all subscription payments (admin reconciliation view)
// ---------------------------------------------------------------------------
// Returns one row per invoice, joined with business + plan, plus summary
// totals (paid vs pending KES) for the dashboard header. This is the view
// you match against your M-Pesa statement to catch manual codes that were
// never verified.

router.get('/payments', async (req, res, next) => {
  try {
    const parsed = z.object({
      status: z.enum(['pending', 'paid', 'failed']).optional(),
      businessId: z.string().optional(),
      method: z.enum(['CASH', 'MPESA', 'CARD', 'BANK_TRANSFER', 'CREDIT']).optional(),
      from: z.string().datetime().optional(),
      to: z.string().datetime().optional(),
      q: z.string().trim().optional(),          // search invoice # / M-Pesa ref
      page: z.coerce.number().int().min(1).default(1),
      pageSize: z.coerce.number().int().min(1).max(100).default(20),
    }).safeParse(req.query)
    if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() })

    const { status, businessId, method, from, to, q, page, pageSize } = parsed.data

    const where = {}
    if (status) where.status = status
    if (businessId) where.businessId = businessId
    if (method) where.method = method
    if (from || to) {
      where.createdAt = {}
      if (from) where.createdAt.gte = new Date(from)
      if (to) where.createdAt.lte = new Date(to)
    }
    if (q) {
      where.OR = [
        { invoiceNumber: { contains: q } },
        { reference: { contains: q } },
        { externalId: { contains: q } },
      ]
    }

    const [items, total, paidAgg, pendingAgg] = await Promise.all([
      prisma.invoice.findMany({
        where,
        include: {
          business: {
            select: {
              id: true,
              name: true,
              email: true,
              status: true,
              subscription: { include: { plan: true } },
            },
          },
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.invoice.count({ where }),
      prisma.invoice.aggregate({
        where: { ...where, status: 'paid' },
        _sum: { amountKes: true },
        _count: true,
      }),
      prisma.invoice.aggregate({
        where: { ...where, status: 'pending' },
        _sum: { amountKes: true },
        _count: true,
      }),
    ])

    // Flatten so the frontend table doesn't have to dig into business.subscription.plan
    const rows = items.map((inv) => ({
      id: inv.id,
      invoiceNumber: inv.invoiceNumber,
      businessId: inv.businessId,
      businessName: inv.business?.name ?? '—',
      businessStatus: inv.business?.status ?? '—',
      planName: inv.business?.subscription?.plan?.name ?? '—',
      planCode: inv.business?.subscription?.plan?.code ?? '—',
      amountKes: inv.amountKes,
      status: inv.status,
      method: inv.method,
      reference: inv.reference,          // M-Pesa receipt code for manual pay
      externalId: inv.externalId,        // IntaSend invoice_id for automated
      createdAt: inv.createdAt,
      paidAt: inv.paidAt,
    }))

    res.json({
      items: rows,
      summary: {
        paidCount: paidAgg._count,
        paidTotal: paidAgg._sum.amountKes || 0,
        pendingCount: pendingAgg._count,
        pendingTotal: pendingAgg._sum.amountKes || 0,
      },
      pagination: {
        page,
        pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
      },
    })
  } catch (error) { next(error) }
})

// ---------------------------------------------------------------------------
// 5f. Mark a stale pending invoice as failed
// ---------------------------------------------------------------------------
// Used to clear out pending invoices whose STK push timed out, or manual
// codes the admin verified against the M-Pesa statement and found absent.
// Does NOT touch the subscription.

router.patch('/invoice/:id/fail', async (req, res, next) => {
  try {
    const parsed = z.object({
      reason: z.string().trim().min(2).max(200).optional(),
    }).safeParse(req.body)
    if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() })

    const invoice = await prisma.invoice.findUnique({ where: { id: req.params.id } })
    if (!invoice) return res.status(404).json({ error: 'Invoice not found' })
    if (invoice.status === 'paid') {
      return res.status(409).json({ error: 'Cannot fail an invoice that is already paid' })
    }
    if (invoice.status === 'failed') {
      return res.status(409).json({ error: 'Invoice is already marked failed' })
    }

    await prisma.invoice.update({
      where: { id: req.params.id },
      data: { status: 'failed' },
    })

    await audit(req, 'INVOICE_MARKED_FAILED', 'Invoice', req.params.id, {
      reason: parsed.data.reason || 'unspecified',
    })

    res.json({ success: true })
  } catch (error) { next(error) }
})

// ---------------------------------------------------------------------------
// 6. Force Activate Subscription (Grant Free Time)
// ---------------------------------------------------------------------------

router.post('/business/:id/activate', async (req, res, next) => {
  try {
    const parsed = z.object({
      planCode: z.string().min(1),
      days: z.coerce.number().int().min(1).max(365).default(30),
    }).safeParse(req.body)
    if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() })

    const { planCode, days } = parsed.data

    const plan = await prisma.plan.findUnique({ where: { code: planCode } })
    if (!plan) return res.status(404).json({ error: 'Plan not found' })

    const business = await prisma.business.findUnique({
      where: { id: req.params.id },
      select: { id: true },
    })
    if (!business) return res.status(404).json({ error: 'Business not found' })

    const newPeriodEnd = new Date()
    newPeriodEnd.setDate(newPeriodEnd.getDate() + days)

    await prisma.subscription.updateMany({
      where: { businessId: req.params.id },
      data: { planId: plan.id, status: 'ACTIVE', currentPeriodEnd: newPeriodEnd },
    })
    await prisma.business.update({
      where: { id: req.params.id },
      data: { status: 'ACTIVE' },
    })

    await audit(req, 'SUBSCRIPTION_ACTIVATED', 'Business', req.params.id,
      { planCode, days, newPeriodEnd })

    res.json({ success: true })
  } catch (error) { next(error) }
})

// ---------------------------------------------------------------------------
// 7. Get All Plans
// ---------------------------------------------------------------------------

router.get('/plans', async (req, res, next) => {
  try {
    const plans = await prisma.plan.findMany({ orderBy: { priceKes: 'asc' } })
    res.json(plans)
  } catch (error) { next(error) }
})

// ---------------------------------------------------------------------------
// 8. Create Plan
// ---------------------------------------------------------------------------

const planCreateSchema = z.object({
  code: z.string().trim().min(2).max(50),
  name: z.string().trim().min(2).max(100),
  priceKes: z.coerce.number().min(0),
  maxBranches: z.coerce.number().int().min(1),
  maxUsers: z.coerce.number().int().min(1),
  maxRepairs: z.coerce.number().int().min(1).nullable().optional(),
  isActive: z.boolean().optional().default(true),
})

router.post('/plans', async (req, res, next) => {
  try {
    const parsed = planCreateSchema.safeParse(req.body)
    if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() })

    const data = parsed.data
    const plan = await prisma.plan.create({
      data: {
        code: data.code.toLowerCase().replace(/\s+/g, '-'),
        name: data.name,
        priceKes: data.priceKes,
        maxBranches: data.maxBranches,
        maxUsers: data.maxUsers,
        maxRepairs: data.maxRepairs ?? null,
        isActive: data.isActive,
      },
    })

    await audit(req, 'PLAN_CREATED', 'Plan', plan.id, { code: plan.code })
    res.status(201).json(plan)
  } catch (error) { next(error) }
})

// ---------------------------------------------------------------------------
// 9. Update Plan  (partial-safe — only writes provided keys)
// ---------------------------------------------------------------------------

const planUpdateSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  priceKes: z.coerce.number().min(0).optional(),
  maxBranches: z.coerce.number().int().min(1).optional(),
  maxUsers: z.coerce.number().int().min(1).optional(),
  maxRepairs: z.coerce.number().int().min(1).nullable().optional(),
  isActive: z.boolean().optional(),
}).strict()

router.patch('/plans/:id', async (req, res, next) => {
  try {
    const parsed = planUpdateSchema.safeParse(req.body)
    if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() })

    const data = parsed.data
    if (Object.keys(data).length === 0) {
      return res.status(400).json({ error: { formErrors: ['No fields to update'] } })
    }

    const existing = await prisma.plan.findUnique({
      where: { id: req.params.id },
      select: { id: true },
    })
    if (!existing) return res.status(404).json({ error: 'Plan not found' })

    const plan = await prisma.plan.update({
      where: { id: req.params.id },
      data,
    })

    await audit(req, 'PLAN_UPDATED', 'Plan', plan.id, { changes: data })
    res.json(plan)
  } catch (error) { next(error) }
})

// ---------------------------------------------------------------------------
// 10. Delete Plan
// ---------------------------------------------------------------------------

router.delete('/plans/:id', async (req, res, next) => {
  try {
    const existing = await prisma.plan.findUnique({
      where: { id: req.params.id },
      select: { id: true },
    })
    if (!existing) return res.status(404).json({ error: 'Plan not found' })

    const activeSubs = await prisma.subscription.count({
      where: { planId: req.params.id, status: 'ACTIVE' },
    })
    if (activeSubs > 0) {
      return res.status(400).json({
        error: `Cannot delete: ${activeSubs} active businesses are using this plan.`,
      })
    }

    await prisma.plan.delete({ where: { id: req.params.id } })
    await audit(req, 'PLAN_DELETED', 'Plan', req.params.id)
    res.json({ success: true })
  } catch (error) { next(error) }
})

// ---------------------------------------------------------------------------
// 11. Audit log
// ---------------------------------------------------------------------------

router.get('/audit', async (req, res, next) => {
  try {
    const parsed = z.object({
      actor: z.string().optional(),
      action: z.string().optional(),
      targetType: z.string().optional(),
      targetId: z.string().optional(),
      from: z.string().datetime().optional(),
      to: z.string().datetime().optional(),
      page: z.coerce.number().int().min(1).default(1),
      pageSize: z.coerce.number().int().min(1).max(200).default(50),
    }).safeParse(req.query)
    if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() })

    const { actor, action, targetType, targetId, from, to, page, pageSize } = parsed.data
    const where = {}
    if (actor) where.actorId = actor
    if (action) where.action = action
    if (targetType) where.targetType = targetType
    if (targetId) where.targetId = targetId
    if (from || to) {
      where.createdAt = {}
      if (from) where.createdAt.gte = new Date(from)
      if (to) where.createdAt.lte = new Date(to)
    }

    const [items, total] = await Promise.all([
      prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.auditLog.count({ where }),
    ])

    res.json({
      items,
      pagination: {
        page,
        pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
      },
    })
  } catch (error) { next(error) }
})

export default router