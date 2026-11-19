import { Router } from 'express'
import { 
  getPublicPlans, 
  getSubscription, 
  submitManualPayment,
  initiateIntaSendPayment,
  intasendWebhook,
  getPaymentHistory,
  checkPaymentStatus // <-- Import the new controller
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
router.get('/history', getPaymentHistory) 
router.post('/manual-subscribe', submitManualPayment)
router.post('/intasend-checkout', initiateIntaSendPayment)

// 👇 New route for querying IntaSend directly from the backend
router.get('/check-status/:invoiceId', checkPaymentStatus)

export default router