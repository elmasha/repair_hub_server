import { Router } from 'express'
import {
  getParts, getPart, createPart, updatePart, deletePart,
  bulkCreateParts, adjustStock,
} from '../controllers/part.controller.js'
import { requireAuth, requireRole } from '../middleware/auth.js'

const router = Router()
router.use(requireAuth)

router.get('/', getParts)
router.get('/:id', getPart)

// manager and above can modify inventory
const canManage = requireRole('OWNER', 'ADMIN', 'MANAGER')

router.post('/', canManage, createPart)
router.post('/bulk', canManage, bulkCreateParts)
router.post('/:id/stock', canManage, adjustStock)
router.patch('/:id', canManage, updatePart)
router.delete('/:id', canManage, deletePart)

export default router