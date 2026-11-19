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

  const bizStatus = (req.business?.status || '').toUpperCase()
  const sub = req.business?.subscription

  // 1. Hard lock: If the Business itself is suspended/cancelled, block them.
  if (['SUSPENDED', 'CANCELLED'].includes(bizStatus)) {
    return res.status(403).json({
      error: `Your business account is ${bizStatus.toLowerCase()}. Please contact support.`,
      code: 'BUSINESS_SUSPENDED'
    })
  }

  // 2. No subscription row? Trust the Business status.
  if (!sub) {
    if (['TRIAL', 'ACTIVE'].includes(bizStatus)) {
      return next()
    }
    return res.status(403).json({
      error: 'No active subscription. Please complete billing to continue.',
      code: 'NO_SUBSCRIPTION'
    })
  }

  const subStatus = (sub.status || '').toUpperCase()
  const now = new Date()

  // 3. Subscription Status Checks
  if (['SUSPENDED', 'CANCELLED', 'PAST_DUE'].includes(subStatus)) {
    return res.status(403).json({
      error: `Your subscription is ${subStatus.toLowerCase()}. Please settle your billing to restore access.`,
      code: 'SUBSCRIPTION_INACTIVE'
    })
  }

  // 4. Trial Expiry Check
  if (subStatus === 'TRIAL' && (!sub.trialEndsAt || new Date(sub.trialEndsAt) < now)) {
    return res.status(403).json({
      error: 'Your free trial has expired. Please upgrade to continue.',
      code: 'TRIAL_EXPIRED'
    })
  }

  // 5. Active Period Expiry Check
  if (subStatus === 'ACTIVE' && sub.currentPeriodEnd && new Date(sub.currentPeriodEnd) < now) {
    return res.status(403).json({
      error: 'Your subscription has expired. Please renew to continue.',
      code: 'SUBSCRIPTION_EXPIRED'
    })
  }

  // All clear
  next()
}