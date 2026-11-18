import { prisma } from '../lib/prisma.js'

// 1. Get all active plans (Public - used by landing page & billing page)
export const getPublicPlans = async (req, res, next) => {
  try {
    const plans = await prisma.plan.findMany({
      where: { isActive: true },
      orderBy: { priceKes: 'asc' }
    })
    res.json(plans)
  } catch (error) {
    next(error)
  }
}

// 2. Get current subscription (Protected)
export const getSubscription = async (req, res, next) => {
  try {
    const sub = await prisma.subscription.findUnique({
      where: { businessId: req.user.businessId },
      include: { plan: true }
    })
    
    if (!sub) return res.status(404).json({ error: 'Subscription not found' })
    res.json(sub)
  } catch (error) {
    next(error)
  }
}

// 3. Submit Manual M-Pesa Payment (Protected)
export const submitManualPayment = async (req, res, next) => {
  try {
    const { planCode, mpesaCode } = req.body
    
    if (!mpesaCode || mpesaCode.length < 8) {
      return res.status(400).json({ error: 'Invalid M-Pesa code' })
    }

    const plan = await prisma.plan.findUnique({ where: { code: planCode } })
    if (!plan) return res.status(404).json({ error: 'Plan not found' })

    // Create a pending invoice with the M-Pesa code
    await prisma.invoice.create({
      data: {
        businessId: req.user.businessId,
        invoiceNumber: `INV-${Date.now()}`,
        amountKes: plan.priceKes,
        status: 'pending',
        method: 'MPESA',
        reference: mpesaCode.toUpperCase().trim()
      }
    })

    res.json({ success: true, message: 'Payment submitted for review' })
  } catch (error) {
    next(error)
  }
}