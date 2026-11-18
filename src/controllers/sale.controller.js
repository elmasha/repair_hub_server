import { prisma } from '../lib/prisma.js'
import { saleSchema } from '../schemas/index.js'

// ── Shared number generator (matches repairs/payments) ──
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

// ── GET /api/sales?from=&to=&customerId=&page=&pageSize=
export const getSales = async (req, res, next) => {
  try {
    const { businessId } = req.user
    const { from, to, customerId } = req.query
    const page = Math.max(1, parseInt(req.query.page) || 1)
    const pageSize = Math.min(100, Math.max(1, parseInt(req.query.pageSize) || 20))

    const where = {
      businessId,
      ...(customerId ? { customerId } : {}),
      ...(from || to
        ? {
            createdAt: {
              ...(from ? { gte: new Date(from) } : {}),
              ...(to ? { lte: new Date(to) } : {}),
            },
          }
        : {}),
    }

    const [items, total, sum] = await Promise.all([
      prisma.sale.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          customer: { select: { id: true, name: true, phone: true } },
          _count: { select: { items: true, payments: true } },
        },
      }),
      prisma.sale.count({ where }),
      prisma.sale.aggregate({ where, _sum: { totalAmount: true } }),
    ])

    res.json({
      items,
      total,
      page,
      pageSize,
      totalRevenue: sum._sum.totalAmount || 0,
    })
  } catch (e) { next(e) }
}

// ── GET /api/sales/:id
export const getSale = async (req, res, next) => {
  try {
    const sale = await prisma.sale.findFirst({
      where: { id: req.params.id, businessId: req.user.businessId },
      include: {
        customer: true,
        items: {
          include: {
            part: { select: { id: true, name: true, sku: true } },
          },
        },
        payments: { orderBy: { createdAt: 'desc' } },
      },
    })
    if (!sale) return res.status(404).json({ error: 'Sale not found' })
    const paid = sale.payments.reduce((s, p) => s + p.amount, 0)
    res.json({ ...sale, totalPaid: paid, balance: sale.totalAmount - paid })
  } catch (e) { next(e) }
}

// ── POST /api/sales
export const createSale = async (req, res, next) => {
  try {
    const parsed = saleSchema.safeParse(req.body)
    if (!parsed.success)
      return res.status(400).json({ error: parsed.error.flatten() })

    const data = parsed.data
    const { businessId, branchId, sub: userId } = req.user

    // resolve branch
    const branch = branchId
      ? { id: branchId }
      : await prisma.branch.findFirst({
          where: { businessId, isMain: true },
          select: { id: true },
        })
    if (!branch)
      return res.status(400).json({ error: 'No branch available for this business' })

    // verify customer (if given) belongs to this tenant
    if (data.customerId) {
      const c = await prisma.customer.findFirst({
        where: { id: data.customerId, businessId, deletedAt: null },
        select: { id: true },
      })
      if (!c) return res.status(400).json({ error: 'Invalid customerId for this business' })
    }

    // pre-fetch parts, validate all belong to tenant, and build line items
    // using server-side sellPrice — client can't override pricing
    const partIds = data.items.map((i) => i.partId)
    const parts = await prisma.part.findMany({
      where: { id: { in: partIds }, businessId },
      select: { id: true, name: true, sellPrice: true, quantity: true },
    })
    const partMap = new Map(parts.map((p) => [p.id, p]))

    for (const item of data.items) {
      const p = partMap.get(item.partId)
      if (!p) return res.status(400).json({ error: `Part ${item.partId} not found` })
      if (p.quantity < item.quantity)
        return res.status(400).json({
          error: `Insufficient stock for "${p.name}" (have ${p.quantity}, need ${item.quantity})`,
        })
    }

    const lineItems = data.items.map((item) => {
      const p = partMap.get(item.partId)
      return {
        businessId,
        partId: item.partId,
        quantity: item.quantity,
        unitPrice: p.sellPrice,       // ← server-side price, not client's
      }
    })
    const totalAmount = lineItems.reduce((s, i) => s + i.unitPrice * i.quantity, 0)
    if (totalAmount <= 0)
      return res.status(400).json({ error: 'Sale total must be greater than 0' })

    const saleNumber = await nextNumber(prisma.sale, businessId, 'saleNumber', 'SL')
    const paymentNumber = await nextNumber(prisma.payment, businessId, 'paymentNumber', 'PAY')

    // transaction: decrement stock atomically, create sale + items + payment
    const result = await prisma.$transaction(async (tx) => {
      for (const item of data.items) {
        const dec = await tx.part.updateMany({
          where: {
            id: item.partId,
            businessId,
            quantity: { gte: item.quantity },   // ← atomic guard against overselling
          },
          data: { quantity: { decrement: item.quantity } },
        })
        if (dec.count === 0) {
          throw Object.assign(
            new Error(`Insufficient stock for part ${item.partId}`),
            { status: 400 }
          )
        }
      }

      const sale = await tx.sale.create({
        data: {
          businessId,
          branchId: branch.id,
          customerId: data.customerId ?? null,
          saleNumber,
          totalAmount,
          status: 'COMPLETED',
          items: { create: lineItems },
        },
        include: {
          items: { include: { part: { select: { id: true, name: true, sku: true } } } },
          customer: { select: { id: true, name: true, phone: true } },
        },
      })

      const payment = await tx.payment.create({
        data: {
          businessId,
          paymentNumber,
          amount: totalAmount,
          method: data.paymentMethod,
          reference: data.paymentReference ?? null,
          saleId: sale.id,
        },
      })

      return { ...sale, payment }
    })

    res.status(201).json(result)
  } catch (e) {
    if (e.code === 'P2002')
      return res.status(409).json({ error: 'Number collision — please retry' })
    next(e)
  }
}

// ── POST /api/sales/:id/refund  (v1.1: full refund only)
export const refundSale = async (req, res, next) => {
  try {
    const { businessId } = req.user
    const sale = await prisma.sale.findFirst({
      where: { id: req.params.id, businessId },
      include: { items: true },
    })
    if (!sale) return res.status(404).json({ error: 'Sale not found' })
    if (sale.status !== 'COMPLETED')
      return res.status(400).json({ error: 'Only completed sales can be refunded' })

    const paymentNumber = await nextNumber(prisma.payment, businessId, 'paymentNumber', 'PAY')

    await prisma.$transaction(async (tx) => {
      // restore stock
      for (const item of sale.items) {
        await tx.part.update({
          where: { id: item.partId },
          data: { quantity: { increment: item.quantity } },
        })
      }
      // mark sale refunded + record refund payment (negative amount convention)
      await tx.sale.update({
        where: { id: sale.id },
        data: { status: 'REFUNDED' },
      })
      await tx.payment.create({
        data: {
          businessId,
          paymentNumber,
          amount: -sale.totalAmount,
          method: 'CASH',
          reference: `REFUND for ${sale.saleNumber}`,
          saleId: sale.id,
        },
      })
    })

    res.json({ ok: true })
  } catch (e) { next(e) }
}