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
  if ((req.user?.role || '').toUpperCase() === 'SUPER_ADMIN') return next()

  const sub = req.business?.subscription
  const bizStatus = (req.business?.status || '').toLowerCase()

  // No subscription row yet → trust the business status
  if (!sub) {
    if (['trial', 'active'].includes(bizStatus)) return next()
    return res.status(403).json({
      error: 'No active subscription. Please complete billing to continue.',
    })
  }

  if (!['ACTIVE', 'TRIAL'].includes(sub.status)) {
    return res.status(403).json({
      error: `Your subscription is ${sub.status.toLowerCase()}. Please settle your billing to restore access.`,
    })
  }

  if (sub.currentPeriodEnd && new Date(sub.currentPeriodEnd) < new Date()) {
    return res.status(403).json({
      error: 'Your subscription has expired. Please renew to continue.',
    })
  }

  next()
}