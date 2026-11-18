import { Router } from 'express'
import {
  getPayments,
  getPayment,
  createPayment,
} from '../controllers/payment.controller.js'
import { requireAuth, requireRole } from '../middleware/auth.js'

const router = Router()
router.use(requireAuth)

router.get('/', getPayments)
router.get('/:id', getPayment)

// cashier and above can record payments
router.post('/', requireRole('OWNER', 'ADMIN', 'MANAGER', 'CASHIER'), createPayment)

export default router