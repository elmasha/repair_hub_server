import { Router } from 'express'
import { prisma } from '../lib/prisma.js'
import { requireAuth } from '../middleware/auth.js'

const router = Router()
router.use(requireAuth)

// GET /api/catalog/brands
router.get('/brands', async (req, res, next) => {
  try {
    const brands = await prisma.brand.findMany({
      orderBy: { name: 'asc' },
      include: {
        _count: { select: { models: true } }
      }
    })
    res.json(brands)
  } catch (error) { next(error) }
})

// GET /api/catalog/brands/:id/models
router.get('/brands/:id/models', async (req, res, next) => {
  try {
    const models = await prisma.deviceModel.findMany({
      where: { brandId: req.params.id },
      orderBy: { name: 'asc' }
    })
    res.json(models)
  } catch (error) { next(error) }
})

export default router