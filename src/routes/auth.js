import { Router } from 'express'
import crypto from 'crypto'
import { register, login, createStaff, getStaff } from '../controllers/auth.controller.js'
import { prisma } from '../lib/prisma.js'
import {
  verifyRefreshToken,
  hashRefreshToken,
  verifyAccessToken,
  signAccessToken,
  signRefreshToken,
} from '../lib/auth.js'
import { requireAuth, requireRole } from '../middleware/auth.js'
import { loginRateLimit } from '../middleware/rateLimit.js'

const router = Router()

// ── Public ──────────────────────────────────────────
router.post('/register', loginRateLimit, register)
router.post('/login',    loginRateLimit, login)

// ── Staff management (owner / admin only) ───────────
router.post('/staff', requireAuth, requireRole('OWNER', 'ADMIN'), createStaff)
router.get('/staff',  requireAuth, requireRole('OWNER', 'ADMIN'), getStaff)

// ── Refresh (public — token IS the credential) ──────
router.post('/refresh', async (req, res, next) => {
  try {
    const { refreshToken } = req.body
    if (!refreshToken) return res.status(400).json({ error: 'Missing refresh token' })

    let payload
    try {
      payload = verifyRefreshToken(refreshToken)
    } catch {
      return res.status(401).json({ error: 'Invalid refresh token' })
    }

    const stored = await prisma.refreshToken.findUnique({
      where: { tokenHash: hashRefreshToken(payload.jti) },
    })

    if (!stored || stored.revokedAt || stored.expiresAt < new Date())
      return res.status(401).json({ error: 'Refresh token revoked or expired' })

    await prisma.refreshToken.update({
      where: { id: stored.id },
      data: { revokedAt: new Date() },
    })

    const user = await prisma.user.findUnique({
      where: { id: payload.sub },
      include: { business: true, branch: true },
    })

    if (!user || user.status !== 'active')
      return res.status(401).json({ error: 'User inactive' })
    if (user.business.status === 'SUSPENDED')
      return res.status(403).json({ error: 'Business is suspended' })

    const jti = crypto.randomBytes(32).toString('hex')

    const accessToken = signAccessToken({
      sub: user.id,
      businessId: user.business.id,
      branchId: user.branch?.id ?? null,
      role: user.role,
    })
    const newRefreshToken = signRefreshToken({
      sub: user.id,
      jti,
      businessId: user.business.id,
    })

    await prisma.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash: hashRefreshToken(jti),
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      },
    })

    res.json({ accessToken, refreshToken: newRefreshToken })
  } catch (e) {
    next(e)
  }
})

// ── Logout (revoke refresh token) ───────────────────
router.post('/logout', async (req, res, next) => {
  try {
    const { refreshToken } = req.body || {}
    if (refreshToken) {
      try {
        const { jti } = verifyRefreshToken(refreshToken)
        await prisma.refreshToken.updateMany({
          where: { tokenHash: hashRefreshToken(jti), revokedAt: null },
          data: { revokedAt: new Date() },
        })
      } catch { /* token already invalid — treat as logged out */ }
    }
    res.json({ ok: true })
  } catch (e) {
    next(e)
  }
})

// ── Current user (bypasses hard block so frontend can see suspension) ─────
router.get('/me', async (req, res, next) => {
  try {
    const header = req.headers.authorization || ''
    const [scheme, token] = header.split(' ')
    
    if (scheme !== 'Bearer' || !token) {
      return res.status(401).json({ error: 'Missing token' })
    }

    let decoded
    try {
      decoded = verifyAccessToken(token)
    } catch {
      return res.status(401).json({ error: 'Invalid token' })
    }

    const user = await prisma.user.findUnique({
      where: { id: decoded.sub },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        businessId: true,
        branchId: true,
        business: { 
          select: { 
            id: true, 
            name: true, 
            status: true,
            subscription: { include: { plan: true } } 
          } 
        },
      },
    })

    if (!user) return res.status(404).json({ error: 'User not found' })
    
    res.json({
      user: { id: user.id, name: user.name, email: user.email, role: user.role },
      business: user.business,
      subscription: user.business.subscription
    })
  } catch (e) {
    next(e)
  }
})

export default router