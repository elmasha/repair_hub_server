import { prisma } from '../lib/prisma.js'

export const requireActiveBilling = async (req, res, next) => {
  try {
    // The user is already authenticated, so req.user exists
    const business = await prisma.business.findUnique({
      where: { id: req.user.businessId },
      select: { status: true }
    })

    if (!business) {
      return res.status(404).json({ error: 'Business not found' })
    }

    // Allow trial and active accounts
    if (business.status === 'trial' || business.status === 'active') {
      return next()
    }

    // Block suspended or cancelled accounts
    return res.status(402).json({ 
      error: 'Your subscription is inactive. Please update your billing to access this feature.',
      code: 'BILLING_INACTIVE'
    })
  } catch (error) {
    next(error)
  }
}