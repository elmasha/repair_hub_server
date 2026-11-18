import { prisma } from '../lib/prisma.js'
import { z } from 'zod'

// ── Schemas ──────────────────────────────────────────
const emptyToNull = (v) => (v === '' || v === null || v === undefined ? null : v)

const customerCreateSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters'),
  phone: z.string().trim().min(7, 'Phone number must be valid'),
  email: z
    .union([z.string().trim().email('Invalid email'), z.literal('')])
    .optional()
    .nullable()
    .transform(emptyToNull),
  notes: z.string().trim().optional().nullable().transform(emptyToNull),
}).strict()

const customerUpdateSchema = customerCreateSchema.partial()

// ── GET /api/customers?q=&page=&pageSize=///
export const getCustomers = async (req, res, next) => {
  try {
    const { businessId } = req.user
    const q = (req.query.q || '').toString().trim()
    const page = Math.max(1, parseInt(req.query.page) || 1)
    const pageSize = Math.min(100, Math.max(1, parseInt(req.query.pageSize) || 20))

    const where = {
      businessId,
      deletedAt: null,
      ...(q
        ? {
            OR: [
              { name:  { contains: q } },
              { phone: { contains: q } },
              { email: { contains: q } },
            ],
          }
        : {}),
    }

    const [items, total] = await Promise.all([
      prisma.customer.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.customer.count({ where }),
    ])

    res.json({ items, total, page, pageSize })
  } catch (e) { next(e) }
}

// ── POST /api/customers
export const createCustomer = async (req, res, next) => {
  try {
    const parsed = customerCreateSchema.safeParse(req.body)
    if (!parsed.success)
      return res.status(400).json({ error: parsed.error.flatten() })

    const customer = await prisma.customer.create({
      data: { ...parsed.data, businessId: req.user.businessId },
    })
    res.status(201).json(customer)
  } catch (e) { next(e) }
}

// ── GET /api/customers/:id
export const getCustomer = async (req, res, next) => {
  try {
    const customer = await prisma.customer.findFirst({
      where: {
        id: req.params.id,
        businessId: req.user.businessId,
        deletedAt: null,
      },
      include: {
        repairs: {
          orderBy: { createdAt: 'desc' },
          take: 20,
          select: {
            id: true,
            ticketNumber: true,
            deviceBrand: true,
            deviceModel: true,
            status: true,
            createdAt: true,
          },
        },
      },
    })
    if (!customer) return res.status(404).json({ error: 'Customer not found' })
    res.json(customer)
  } catch (e) { next(e) }
}

// ── PATCH /api/customers/:id
export const updateCustomer = async (req, res, next) => {
  try {
    const parsed = customerUpdateSchema.safeParse(req.body)
    if (!parsed.success)
      return res.status(400).json({ error: parsed.error.flatten() })

    const existing = await prisma.customer.findFirst({
      where: {
        id: req.params.id,
        businessId: req.user.businessId,
        deletedAt: null,
      },
      select: { id: true },
    })
    if (!existing) return res.status(404).json({ error: 'Customer not found' })

    const updated = await prisma.customer.update({
      where: { id: existing.id },
      data: parsed.data,
    })
    res.json(updated)
  } catch (e) { next(e) }
}

// ── DELETE /api/customers/:id (soft)
export const deleteCustomer = async (req, res, next) => {
  try {
    const existing = await prisma.customer.findFirst({
      where: {
        id: req.params.id,
        businessId: req.user.businessId,
        deletedAt: null,
      },
      select: { id: true },
    })
    if (!existing) return res.status(404).json({ error: 'Customer not found' })

    await prisma.customer.update({
      where: { id: existing.id },
      data: { deletedAt: new Date() },
    })
    res.json({ ok: true })
  } catch (e) { next(e) }
}