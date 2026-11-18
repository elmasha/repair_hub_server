import { Router } from 'express'
import {
  getCustomers,
  getCustomer,
  createCustomer,
  updateCustomer,
  deleteCustomer,
} from '../controllers/customer.controller.js'
import { requireAuth } from '../middleware/auth.js'
import { requireActiveSubscription } from '../middleware/subscription.js' // <-- Added

const router = Router()

// 1. Verify they are logged in
router.use(requireAuth)

// 2. Verify their business has an active trial or paid plan
router.use(requireActiveSubscription) // <-- Added

router.get('/',       getCustomers)
router.post('/',      createCustomer)
router.get('/:id',    getCustomer)
router.patch('/:id',  updateCustomer)
router.delete('/:id', deleteCustomer)

export default router