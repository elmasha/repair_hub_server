import { Router } from 'express'
import { 
  getPublicPlans, 
  getSubscription, 
  submitManualPayment,
  initiateIntaSendPayment,
  intasendWebhook,
  getPaymentHistory
} from '../controllers/billing.controller.js'
import { requireAuth } from '../middleware/auth.js'

const router = Router()

// ─── Public Routes (No Auth Required) ────────────────
router.get('/plans', getPublicPlans)

// IntaSend Webhook (Must be public so IntaSend can reach it)
router.post('/webhooks/intasend', intasendWebhook)

// ─── Protected Routes (Auth Required) ────────────────
router.use(requireAuth)

router.get('/subscription', getSubscription)
router.get('/history', getPaymentHistory) // <-- Added Payment History Route
router.post('/manual-subscribe', submitManualPayment)

// IntaSend Checkout initiation
router.post('/intasend-checkout', initiateIntaSendPayment)

export default router