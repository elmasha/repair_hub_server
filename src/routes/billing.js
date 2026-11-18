import { Router } from 'express'
import { 
  getPublicPlans, 
  getSubscription, 
  submitManualPayment 
} from '../controllers/billing.controller.js'
import { requireAuth } from '../middleware/auth.js'

const router = Router()

// Public Routes (No Auth Required)
router.get('/plans', getPublicPlans)

// Protected Routes (Auth Required)
router.get('/subscription', requireAuth, getSubscription)
router.post('/manual-subscribe', requireAuth, submitManualPayment)

export default router