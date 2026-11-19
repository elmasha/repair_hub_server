import { prisma } from '../lib/prisma.js'
import { z } from 'zod'

// ── Schemas ──────────────────────────────────────────
const PART_CATEGORIES = ['SPARE_PART', 'ACCESSORY', 'DEVICE', 'SERVICE', 'OTHER']

const partCreateSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters'),
  sku: z.string().trim().optional().nullable().transform((v) => v || null),
  category: z.enum(PART_CATEGORIES).default('SPARE_PART'),
  brandId: z.string().optional().nullable(), // <-- ADDED
  modelId: z.string().optional().nullable(), // <-- ADDED
  quantity: z.number().int().nonnegative().default(0),
  costPrice: z.number().nonnegative().default(0),
  sellPrice: z.number().nonnegative().default(0),
}).strict()

const partUpdateSchema = partCreateSchema.partial()

const bulkPartsSchema = z.object({
  parts: z.array(partCreateSchema).min(1, 'No parts provided').max(500, 'Max 500 parts per import'),
}).strict()

// ── GET /api/parts?q=&category=&lowStock=&page=&pageSize=
export const getParts = async (req, res, next) => {
  try {
    const { businessId } = req.user
    const q = (req.query.q || '').toString().trim()
    const { category, lowStock } = req.query
    const page = Math.max(1, parseInt(req.query.page) || 1)
    const pageSize = Math.min(100, Math.max(1, parseInt(req.query.pageSize) || 20))

    const where = {
      businessId,
      ...(category ? { category } : {}),
      ...(lowStock === 'true' ? { quantity: { lte: 5 } } : {}),
      ...(q
        ? { OR: [{ name: { contains: q } }, { sku: { contains: q } }] }
        : {}),
    }

    const [items, total] = await Promise.all([
      prisma.part.findMany({
        where,
        include: {
          brand: true,
          deviceModel: true,
        },
        orderBy: { name: 'asc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.part.count({ where }),
    ])

    res.json({ items, total, page, pageSize })
  } catch (e) { next(e) }
}

// ── GET /api/parts/:id
export const getPart = async (req, res, next) => {
  try {
    const part = await prisma.part.findFirst({
      where: { id: req.params.id, businessId: req.user.businessId },
      include: {
        brand: true,
        deviceModel: true,
      },
    })
    if (!part) return res.status(404).json({ error: 'Part not found' })
    res.json(part)
  } catch (e) { next(e) }
}

// ── POST /api/parts
export const createPart = async (req, res, next) => {
  try {
    const parsed = partCreateSchema.safeParse(req.body)
    if (!parsed.success)
      return res.status(400).json({ error: parsed.error.flatten() })

    const part = await prisma.part.create({
      data: { ...parsed.data, businessId: req.user.businessId },
      include: { brand: true, deviceModel: true },
    })
    res.status(201).json(part)
  } catch (e) {
    if (e.code === 'P2002')
      return res.status(409).json({ error: 'A part with that SKU already exists' })
    next(e)
  }
}

// ── PATCH /api/parts/:id
export const updatePart = async (req, res, next) => {
  try {
    const parsed = partUpdateSchema.safeParse(req.body)
    if (!parsed.success)
      return res.status(400).json({ error: parsed.error.flatten() })

    // tenant-scoped existence check — never update({ where: { id } }) directly
    const existing = await prisma.part.findFirst({
      where: { id: req.params.id, businessId: req.user.businessId },
      select: { id: true },
    })
    if (!existing) return res.status(404).json({ error: 'Part not found' })

    const updated = await prisma.part.update({
      where: { id: existing.id },
      data: parsed.data,
      include: { brand: true, deviceModel: true },
    })
    res.json(updated)
  } catch (e) {
    if (e.code === 'P2002')
      return res.status(409).json({ error: 'A part with that SKU already exists' })
    next(e)
  }
}

// ── DELETE /api/parts/:id
export const deletePart = async (req, res, next) => {
  try {
    const existing = await prisma.part.findFirst({
      where: { id: req.params.id, businessId: req.user.businessId },
      select: { id: true },
    })
    if (!existing) return res.status(404).json({ error: 'Part not found' })

    // Block delete if the part is referenced by a repair or a sale
    const refs = await prisma.part.findFirst({
      where: { id: existing.id },
      select: {
        _count: { select: { repairs: true, saleItems: true } },
      },
    })
    if (refs._count.repairs > 0 || refs._count.saleItems > 0) {
      return res.status(409).json({
        error: 'Cannot delete — this part is used in repairs or sales. Adjust stock to 0 instead.',
      })
    }

    await prisma.part.delete({ where: { id: existing.id } })
    res.json({ ok: true })
  } catch (e) { next(e) }
}

// ── POST /api/parts/bulk  (CSV/Excel import)
export const bulkCreateParts = async (req, res, next) => {
  try {
    const parsed = bulkPartsSchema.safeParse(req.body)
    if (!parsed.success)
      return res.status(400).json({ error: parsed.error.flatten() })

    const { businessId } = req.user
    const data = parsed.data.parts.map((p) => ({ ...p, businessId }))

    // createMany with skipDuplicates silently drops SKU collisions.
    // Better UX: detect which SKUs already exist and report them.
    const skus = data.map((p) => p.sku).filter(Boolean)
    const existing = skus.length
      ? await prisma.part.findMany({
          where: { businessId, sku: { in: skus } },
          select: { sku: true },
        })
      : []
    const existingSkus = new Set(existing.map((p) => p.sku))

    const fresh = data.filter((p) => !p.sku || !existingSkus.has(p.sku))
    const skipped = data.length - fresh.length

    const result = fresh.length
      ? await prisma.part.createMany({ data: fresh })
      : { count: 0 }

    res.status(201).json({
      created: result.count,
      skipped,
      skippedSkus: skipped ? Array.from(existingSkus) : [],
    })
  } catch (e) { next(e) }
}

// ── POST /api/parts/:id/stock  (adjust stock with audit)
export const adjustStock = async (req, res, next) => {
  try {
    const { delta, reason } = req.body
    if (typeof delta !== 'number' || delta === 0)
      return res.status(400).json({ error: 'delta must be a non-zero number' })

    const existing = await prisma.part.findFirst({
      where: { id: req.params.id, businessId: req.user.businessId },
      select: { id: true, quantity: true, name: true },
    })
    if (!existing) return res.status(404).json({ error: 'Part not found' })

    const newQty = existing.quantity + delta
    if (newQty < 0)
      return res.status(400).json({
        error: `Insufficient stock: current ${existing.quantity}, requested ${delta}`,
      })

    const updated = await prisma.part.update({
      where: { id: existing.id },
      data: { quantity: newQty },
    })
    // v1.1: insert a StockMovement row here for the audit trail
    res.json(updated)
  } catch (e) { next(e) }
}