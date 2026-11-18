import { prisma } from '../lib/prisma.js'

export async function requireActiveSubscription(req, res, next) {
  try {
    // req.user was set by requireAuth
    const sub = await prisma.subscription.findUnique({
      where: { businessId: req.user.businessId },
    })

    if (!sub) {
      return res.status(403).json({ error: 'No subscription on file' })
    }

    const now = new Date()
    
    // Check if Trial is valid
    const trialValid = sub.status === 'TRIAL' && sub.trialEndsAt && sub.trialEndsAt > now
    
    // Check if Paid subscription is valid
    const paidValid = sub.status === 'ACTIVE' && (!sub.currentPeriodEnd || sub.currentPeriodEnd > now)

    if (!trialValid && !paidValid) {
      // If the trial just ran out, update the DB status to PAST_DUE so the UI reflects reality
      if (sub.status === 'TRIAL' && sub.trialEndsAt <= now) {
        await prisma.subscription.update({
          where: { id: sub.id },
          data: { status: 'PAST_DUE' },
        })
        await prisma.business.update({
          where: { id: req.user.businessId },
          data: { status: 'PAST_DUE' },
        })
      }
      
      // 402 Payment Required is the correct HTTP status code here
      return res.status(402).json({
        error: 'Subscription inactive. Please update your billing.',
        code: 'SUBSCRIPTION_INACTIVE',
        status: sub.status,
      })
    }

    // Attach the subscription to the request in case a controller needs it
    req.subscription = sub
    next()
  } catch (e) {
    next(e)
  }
}