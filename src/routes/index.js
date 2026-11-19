import { Router } from 'express'
import authRouter from './auth.js'
import customerRouter from './customers.js'
import partRouter from './parts.js'
import repairRouter from './repairs.js'
import saleRouter from './sales.js'
import paymentRouter from './payments.js'
import dashboardRouter from './dashboard.js'
import systemRouter from './system.js'
import billingRouter from './billing.js' 
import { requireAuth, requireActiveSubscription } from '../middleware/auth.js'

const router = Router()

// Public routes (Login, Register)
router.use('/auth', authRouter)

// Admin routes (Has its own auth logic inside system.js)
router.use('/system', systemRouter)

// BILLING: Requires login, but NOT an active subscription 
// (So they can view invoices and pay while suspended)
router.use('/billing', requireAuth, billingRouter)

// OPERATIONAL ROUTES: Require BOTH a valid token AND an active subscription
router.use('/customers', requireAuth, requireActiveSubscription, customerRouter)
router.use('/parts', requireAuth, requireActiveSubscription, partRouter)
router.use('/repairs', requireAuth, requireActiveSubscription, repairRouter)
router.use('/sales', requireAuth, requireActiveSubscription, saleRouter)
router.use('/payments', requireAuth, requireActiveSubscription, paymentRouter)
router.use('/dashboard', requireAuth, requireActiveSubscription, dashboardRouter)

export default router