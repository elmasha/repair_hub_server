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
router.post('/',  createRepair)
router.patch('/:id/status',  updateRepairStatus)

router.post('/:id/parts', addPartToRepair)
router.delete('/:id/parts/:partRowId',  removePartFromRepair)

router.post('/:id/payments', addRepairPayment)

export default router