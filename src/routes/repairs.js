import { Router } from 'express'
import {
  getRepairs, getRepair, createRepair, updateRepairStatus,
  addPartToRepair, removePartFromRepair, addRepairPayment,
} from '../controllers/repair.controller.js'
import { requireAuth, requireRole } from '../middleware/auth.js'

const router = Router()
router.use(requireAuth)

router.get('/', getRepairs)
router.get('/:id', getRepair)
//-----
router.post('/', requireRole('OWNER', 'ADMIN', 'MANAGER', 'CASHIER'), createRepair)
router.patch('/:id/status', requireRole('OWNER', 'ADMIN', 'MANAGER', 'TECHNICIAN'), updateRepairStatus)

router.post('/:id/parts', requireRole('OWNER', 'ADMIN', 'MANAGER', 'TECHNICIAN'), addPartToRepair)
router.delete('/:id/parts/:partRowId', requireRole('OWNER', 'ADMIN', 'MANAGER'), removePartFromRepair)

router.post('/:id/payments', requireRole('OWNER', 'ADMIN', 'MANAGER', 'CASHIER'), addRepairPayment)

export default router