import { prisma } from '../lib/prisma.js'

// ── GET /api/payments?type=repair|sale
export const getPayments = async (req, res, next) => {
  try {
    const { businessId } = req.user
    const { method, from, to, repairTicketId, saleId, type } = req.query // <-- Add 'type' here
    const page = Math.max(1, parseInt(req.query.page) || 1)
    const pageSize = Math.min(100, Math.max(1, parseInt(req.query.pageSize) || 50)) // Bumped to 50 for better view

    const where = {
      businessId,
      ...(method ? { method } : {}),
      ...(repairTicketId ? { repairTicketId } : {}),
      ...(saleId ? { saleId } : {}),
      ...(from || to
        ? {
            createdAt: {
              ...(from ? { gte: new Date(from) } : {}),
              ...(to ? { lte: new Date(to) } : {}),
            },
          }
        : {}),
    }

    // ADD THIS: Filter by type
    if (type === 'repair') {
      where.repairTicketId = { not: null }
    } else if (type === 'sale') {
      where.saleId = { not: null }
    }

    const [items, total, sum] = await Promise.all([
      prisma.payment.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          sale: { select: { id: true, saleNumber: true, totalAmount: true } },
          repairTicket: {
            select: {
              id: true,
              ticketNumber: true,
              deviceBrand: true,
              deviceModel: true,
              customer: { select: { id: true, name: true, phone: true } },
            },
          },
        },
      }),
      prisma.payment.count({ where }),
      prisma.payment.aggregate({ where, _sum: { amount: true } }),
    ])

    res.json({
      items,
      total,
      page,
      pageSize,
      totalAmount: sum._sum.amount || 0,
    })
  } catch (e) {
    next(e)
  }
}



// ── GET /api/payments/:id  (full detail with line items)
export const getPayment = async (req, res, next) => {
  try {
    const payment = await prisma.payment.findFirst({
      where: {
        id: req.params.id,
        businessId: req.user.businessId,
      },
      include: {
        sale: {
          include: {
            items: {
              include: { part: { select: { id: true, name: true, sku: true } } },
            },
          },
        },
        repairTicket: {
          include: {
            customer: true,
            parts: { include: { part: true } },
          },
        },
      },
    })
    if (!payment) return res.status(404).json({ error: 'Payment not found' })
    res.json(payment)
  } catch (e) {
    next(e)
  }
}

// ── POST /api/payments
export const createPayment = async (req, res, next) => {
  try {
    const { amount, method, reference, repairTicketId, saleId } = req.body
    const { businessId } = req.user

    // validation
    if (!amount || Number(amount) <= 0)
      return res.status(400).json({ error: 'Amount must be greater than 0' })
    if (!['CASH', 'MPESA', 'CARD', 'BANK_TRANSFER', 'CREDIT'].includes(method))
      return res.status(400).json({ error: 'Invalid payment method' })
    if (!!repairTicketId === !!saleId)
      return res.status(400).json({
        error: 'Payment must reference either a repair or a sale, not both',
      })

    // verify the target belongs to this tenant
    if (repairTicketId) {
      const t = await prisma.repairTicket.findFirst({
        where: { id: repairTicketId, businessId },
        select: { id: true },
      })
      if (!t) return res.status(400).json({ error: 'Invalid repair ticket' })
    }
    if (saleId) {
      const s = await prisma.sale.findFirst({
        where: { id: saleId, businessId },
        select: { id: true },
      })
      if (!s) return res.status(400).json({ error: 'Invalid sale' })
    }

    const paymentNumber = await nextPaymentNumber(prisma, businessId)

    const payment = await prisma.payment.create({
      data: {
        businessId,
        paymentNumber,
        amount: Number(amount),
        method,
        reference: reference || null,
        repairTicketId: repairTicketId || null,
        saleId: saleId || null,
      },
      include: {
        sale: { select: { id: true, saleNumber: true } },
        repairTicket: { select: { id: true, ticketNumber: true } },
      },
    })

    res.status(201).json(payment)
  } catch (e) {
    if (e.code === 'P2002') {
      return res.status(409).json({ error: 'Payment number collision — please retry' })
    }
    next(e)
  }
}

// ── shared helper (reuse for repairs and sales later)
async function nextPaymentNumber(prisma, businessId) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const count = await prisma.payment.count({ where: { businessId } })
    const candidate = `PAY-${String(count + 1 + attempt).padStart(4, '0')}`
    const exists = await prisma.payment.findFirst({
      where: { businessId, paymentNumber: candidate },
      select: { id: true },
    })
    if (!exists) return candidate
  }
  throw new Error('Could not generate unique payment number')
}