import { verifyAccessToken } from '../lib/auth.js'
import { prisma } from '../lib/prisma.js' // <-- Added Prisma import

export async function requireAuth(req, res, next) {
  const header = req.headers.authorization || ''
  const [scheme, token] = header.split(' ')

  if (scheme !== 'Bearer' || !token) {
    return res.status(401).json({ error: 'Missing bearer token' })
  }

  try {
    // Decodes the JWT and attaches it to req.user
    const decoded = verifyAccessToken(token) 
    
    // If a SUPER_ADMIN is accessing shop routes (or no businessId is present), skip tenant checks
    if (!decoded.businessId) {
      req.user = decoded
      return next()
    }

    // Fetch the business and its active subscription/plan
    const business = await prisma.business.findUnique({
      where: { id: decoded.businessId },
      include: { subscription: { include: { plan: true } } }
    })

    if (!business) {
      return res.status(401).json({ error: 'Business not found' })
    }

    // 1. THE KILL SWITCH: Enforce suspension
    if (business.status === 'SUSPENDED') {
      return res.status(403).json({ 
        error: 'Your account is suspended. Please contact support to settle your outstanding invoice.' 
      })
    }

    // 2. Attach everything to the request for controllers to use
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
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Forbidden: Insufficient permissions' })
    }
    next()
  }
}