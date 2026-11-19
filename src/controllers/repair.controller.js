import { prisma } from '../lib/prisma.js'
import {
  repairSchema,
  repairStatusUpdateSchema,
  addRepairPartSchema,
} from '../schemas/index.js'

// ── Shared number generators ─────────────────────────
async function nextNumber(model, businessId, field, prefix) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const count = await model.count({ where: { businessId } })
    const candidate = `${prefix}-${String(count + 1 + attempt).padStart(4, '0')}`
    const exists = await model.findFirst({
      where: { businessId, [field]: candidate },
      select: { id: true },
    })
    if (!exists) return candidate
  }
  throw new Error(`Could not generate unique ${field}`)
}

// ── GET /api/repairs?status=&customerId=&page=&pageSize=
export const getRepairs = async (req, res, next) => {
  try {
    const { businessId } = req.user
    const { status, customerId } = req.query
    const page = Math.max(1, parseInt(req.query.page) || 1)
    const pageSize = Math.min(100, Math.max(1, parseInt(req.query.pageSize) || 20))

    const where = {
      businessId,
      ...(status ? { status } : {}),
      ...(customerId ? { customerId } : {}),
    }

    const [items, total] = await Promise.all([
      prisma.repairTicket.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          customer: { select: { id: true, name: true, phone: true } },
          _count: { select: { parts: true, payments: true } },
        },
      }),
      prisma.repairTicket.count({ where }),
    ])

    res.json({ items, total, page, pageSize })
  } catch (e) { next(e) }
}

// ── GET /api/repairs/:id
export const getRepair = async (req, res, next) => {
  try {
    const repair = await prisma.repairTicket.findFirst({
      where: { id: req.params.id, businessId: req.user.businessId },
      include: {
        customer: true,
        parts: { include: { part: { select: { id: true, name: true, sku: true } } } },
        payments: { orderBy: { createdAt: 'desc' } },
      },
    })
    if (!repair) return res.status(404).json({ error: 'Repair ticket not found' })

    const paid = repair.payments.reduce((s, p) => s + p.amount, 0)
    res.json({ ...repair, totalPaid: paid, balance: repair.finalCost - paid })
  } catch (e) { next(e) }
}

// ── POST /api/repairs (ENFORCED LIMIT) ────────────────
export const createRepair = async (req, res, next) => {
  try {
    const parsed = repairSchema.safeParse(req.body)
    if (!parsed.success)
      return res.status(400).json({ error: parsed.error.flatten() })

    const { businessId, branchId, sub: userId } = req.user
    const data = parsed.data

    // --- PLAN LIMIT ENFORCEMENT ---
    const maxRepairs = req.plan?.maxRepairs
    if (maxRepairs !== null && maxRepairs !== undefined) {
      const startOfMonth = new Date()
      startOfMonth.setDate(1)
      startOfMonth.setHours(0, 0, 0, 0)

      const currentRepairs = await prisma.repairTicket.count({
        where: { 
          businessId,
          createdAt: { gte: startOfMonth } 
        }
      })

      if (currentRepairs >= maxRepairs) {
        return res.status(403).json({ 
          error: `Plan limit reached. Your current plan allows ${maxRepairs} repairs per month. Please upgrade to continue.`,
          code: 'PLAN_LIMIT_REACHED'
        })
      }
    }
    // ------------------------------

    // verify customer belongs to this tenant
    const customer = await prisma.customer.findFirst({
      where: { id: data.customerId, businessId, deletedAt: null },
      select: { id: true },
    })
    if (!customer)
      return res.status(400).json({ error: 'Invalid customerId for this business' })

    // pick the user's branch, or the main branch as fallback
    const branch = branchId
      ? { id: branchId }
      : await prisma.branch.findFirst({
          where: { businessId, isMain: true },
          select: { id: true },
        })
    if (!branch)
      return res.status(400).json({ error: 'No branch available for this business' })

    const ticketNumber = await nextNumber(
      prisma.repairTicket, businessId, 'ticketNumber', 'RH'
    )

    const repair = await prisma.repairTicket.create({
      data: {
        businessId,
        branchId: branch.id,
        customerId: data.customerId,
        ticketNumber,
        deviceBrand: data.deviceBrand,
        deviceModel: data.deviceModel,
        imei: data.imei ?? null,
        devicePasscode: data.devicePasscode ?? null,
        condition: data.condition ?? null,
        issue: data.issue,
        estimateCost: data.estimateCost ?? 0,
        priority: data.priority ?? 'NORMAL',
        status: 'PENDING',
      },
      include: {
        customer: { select: { id: true, name: true, phone: true } },
      },
    })
    res.status(201).json(repair)
  } catch (e) {
    if (e.code === 'P2002')
      return res.status(409).json({ error: 'Ticket number collision — please retry' })
    next(e)
  }
}

// ── PATCH /api/repairs/:id/status
export const updateRepairStatus = async (req, res, next) => {
  try {
    const parsed = repairStatusUpdateSchema.safeParse(req.body)
    if (!parsed.success)
      return res.status(400).json({ error: parsed.error.flatten() })

    const existing = await prisma.repairTicket.findFirst({
      where: { id: req.params.id, businessId: req.user.businessId },
      select: { id: true, status: true },
    })
    if (!existing) return res.status(404).json({ error: 'Repair ticket not found' })

    const allowed = {
      PENDING:        ['DIAGNOSING', 'CANCELLED'],
      DIAGNOSING:     ['AWAITING_PARTS', 'IN_PROGRESS', 'CANCELLED'],
      AWAITING_PARTS: ['DIAGNOSING', 'IN_PROGRESS', 'CANCELLED'],
      IN_PROGRESS:    ['COMPLETED', 'AWAITING_PARTS', 'CANCELLED'],
      COMPLETED:      ['DELIVERED'],
      DELIVERED:      [],
      CANCELLED:      [],
    }
    const next = parsed.data.status
    if (!allowed[existing.status]?.includes(next)) {
      return res.status(400).json({
        error: `Cannot transition ${existing.status} → ${next}`,
      })
    }

    const updated = await prisma.repairTicket.update({
      where: { id: existing.id },
      data: {
        status: next,
        ...(parsed.data.diagnosis !== undefined ? { diagnosis: parsed.data.diagnosis } : {}),
        ...(parsed.data.finalCost !== undefined ? { finalCost: parsed.data.finalCost } : {}),
      },
    })
    res.json(updated)
  } catch (e) { next(e) }
}

// ── POST /api/repairs/:id/parts
export const addPartToRepair = async (req, res, next) => {
  try {
    const parsed = addRepairPartSchema.safeParse(req.body)
    if (!parsed.success)
      return res.status(400).json({ error: parsed.error.flatten() })

    const { partId, quantity, sellPrice } = parsed.data
    const { businessId } = req.user
    const repairTicketId = req.params.id

    const repair = await prisma.repairTicket.findFirst({
      where: { id: repairTicketId, businessId },
      select: { id: true, status: true },
    })
    if (!repair) return res.status(404).json({ error: 'Repair ticket not found' })
    if (['DELIVERED', 'CANCELLED'].includes(repair.status)) {
      return res.status(400).json({ error: 'Cannot add parts to a closed ticket' })
    }

    const result = await prisma.$transaction(async (tx) => {
      const dec = await tx.part.updateMany({
        where: { id: partId, businessId, quantity: { gte: quantity } },
        data: { quantity: { decrement: quantity } },
      })
      if (dec.count === 0) {
        const p = await tx.part.findFirst({ where: { id: partId, businessId } })
        throw Object.assign(
          new Error(p ? 'Insufficient stock' : 'Part not found'),
          { status: 400 }
        )
      }
      const part = await tx.part.findFirst({
        where: { id: partId, businessId },
        select: { sellPrice: true },
      })
      return tx.repairPart.create({
        data: {
          businessId,
          repairTicketId,
          partId,
          quantity,
          sellPrice: sellPrice ?? part.sellPrice,
        },
        include: { part: { select: { id: true, name: true, sku: true } } },
      })
    })

    res.status(201).json(result)
  } catch (e) { next(e) }
}

// ── DELETE /api/repairs/:id/parts/:partRowId
export const removePartFromRepair = async (req, res, next) => {
  try {
    const { businessId } = req.user
    const { id: repairTicketId, partRowId } = req.params

    const row = await prisma.repairPart.findFirst({
      where: { id: partRowId, repairTicketId, businessId },
      select: { id: true, partId: true, quantity: true },
    })
    if (!row) return res.status(404).json({ error: 'Repair part not found' })

    await prisma.$transaction([
      prisma.part.update({
        where: { id: row.partId },
        data: { quantity: { increment: row.quantity } },
      }),
      prisma.repairPart.delete({ where: { id: row.id } }),
    ])

    res.json({ ok: true })
  } catch (e) { next(e) }
}

// ── POST /api/repairs/:id/payments
export const addRepairPayment = async (req, res, next) => {
  try {
    const { amount, method, reference } = req.body
    const { businessId } = req.user
    const repairTicketId = req.params.id

    const numericAmount = Number(amount)
    if (!Number.isFinite(numericAmount) || numericAmount <= 0)
      return res.status(400).json({ error: 'Amount must be greater than 0' })
    if (!['CASH', 'MPESA', 'CARD', 'BANK_TRANSFER', 'CREDIT'].includes(method))
      return res.status(400).json({ error: 'Invalid payment method' })

    const repair = await prisma.repairTicket.findFirst({
      where: { id: repairTicketId, businessId },
      select: { id: true },
    })
    if (!repair) return res.status(404).json({ error: 'Repair ticket not found' })

    const paymentNumber = await nextNumber(prisma.payment, businessId, 'paymentNumber', 'PAY')

    const payment = await prisma.payment.create({
      data: {
        businessId,
        paymentNumber,
        amount: numericAmount,
        method,
        reference: reference || null,
        repairTicketId,
      },
    })
    res.status(201).json(payment)
  } catch (e) {
    if (e.code === 'P2002')
      return res.status(409).json({ error: 'Payment number collision — please retry' })
    next(e)
  }
}