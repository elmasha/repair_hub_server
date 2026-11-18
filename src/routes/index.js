import { Router } from 'express'
import authRouter from './auth.js'
import customerRouter from './customers.js'
import partRouter from './parts.js'
import repairRouter from './repairs.js'
import saleRouter from './sales.js'
import paymentRouter from './payments.js'
import dashboardRouter from './dashboard.js'   // ← add

const router = Router()

router.use('/auth', authRouter)
router.use('/customers', customerRouter)
router.use('/parts', partRouter)
router.use('/repairs', repairRouter)
router.use('/sales', saleRouter)
router.use('/payments', paymentRouter)
router.use('/dashboard', dashboardRouter)     // ← add

export default router