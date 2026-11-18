import { Router } from 'express'
import { getSales, getSale, createSale, refundSale } from '../controllers/sale.controller.js'
import { requireAuth, requireRole } from '../middleware/auth.js'

const router = Router()
router.use(requireAuth)

router.get('/', getSales)
router.get('/:id', getSale)

router.post('/', requireRole('OWNER', 'ADMIN', 'MANAGER', 'CASHIER'), createSale)
router.post('/:id/refund', requireRole('OWNER', 'ADMIN', 'MANAGER'), refundSale)

export default router