import { verifyAccessToken } from '../lib/auth.js'
import { prisma } from '../lib/prisma.js'

export async function requireAuth(req, res, next) {
  const header = req.headers.authorization || ''
  const [scheme, token] = header.split(' ')

  if (scheme !== 'Bearer' || !token) {
    return res.status(401).json({ error: 'Missing bearer token' })
  }

  try {
    const decoded = verifyAccessToken(token)

    if (!decoded.businessId) {
      req.user = decoded
      return next()
    }

    const business = await prisma.business.findUnique({
      where: { id: decoded.businessId },
      include: { subscription: { include: { plan: true } } },
    })

    if (!business) {
      return res.status(401).json({ error: 'Business not found' })
    }

    // Case-insensitive suspension check
    if (business.status?.toUpperCase() === 'SUSPENDED') {
      return res.status(403).json({
        error: 'Your account is suspended. Please contact support to settle your outstanding invoice.',
      })
    }

    req.user = decoded
    req.business = business
    req.plan = business.subscription?.plan || null

    return next()
  } catch (error) {
    console.error('[auth] Error verifying token:', error.message)
    return res.status(401).json({ error: 'Invalid or expired token' })
  }
}

export function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Unauthenticated' })
    const allowed = roles.map((r) => r.toUpperCase())
    const current = (req.user.role || '').toUpperCase()
    if (!allowed.includes(current)) {
      return res.status(403).json({ error: 'Forbidden: Insufficient permissions' })
    }
    next()
  }
}

export function requireActiveSubscription(req, res, next) {
  // Super Admins bypass all subscription checks
  if ((req.user?.role || '').toUpperCase() === 'SUPER_ADMIN') {
    return next()
  }

  const sub = req.business?.subscription
  const bizStatus = (req.business?.status || '').toUpperCase()

  // 1. If there is no subscription row at all, block them entirely (unless explicitly active)
  if (!sub) {
    if (bizStatus === 'ACTIVE') return next()
    return res.status(403).json({
      error: 'No active subscription. Please complete billing to continue.',
      code: 'NO_SUBSCRIPTION'
    })
  }

  const subStatus = sub.status.toUpperCase()

  // 2. Explicitly block Suspended, Cancelled, or Past Due
  if (['SUSPENDED', 'CANCELLED', 'PAST_DUE'].includes(subStatus)) {
    return res.status(403).json({
      error: `Your subscription is ${subStatus.toLowerCase()}. Please settle your billing to restore access.`,
      code: 'SUBSCRIPTION_INACTIVE'
    })
  }

  // 3. The Trial Lockout Logic
  if (subStatus === 'TRIAL') {
    // If they are on trial but the trial end date has passed (or is missing), BLOCK THEM.
    if (!sub.trialEndsAt || new Date(sub.trialEndsAt) < new Date()) {
      return res.status(403).json({
        error: 'Your free trial has expired. Please upgrade to continue.',
        code: 'TRIAL_EXPIRED'
      })
    }
    // If they are within the trial period, let them through
    return next()
  }

  // 4. Active Subscription Check
  if (subStatus === 'ACTIVE') {
    if (sub.currentPeriodEnd && new Date(sub.currentPeriodEnd) < new Date()) {
      return res.status(403).json({
        error: 'Your subscription has expired. Please renew to continue.',
        code: 'SUBSCRIPTION_EXPIRED'
      })
    }
    return next()
  }

  // Fallback block for any unknown status
  return res.status(403).json({
    error: 'Your account is currently restricted. Please check your billing.',
    code: 'SUBSCRIPTION_INACTIVE'
  })
}