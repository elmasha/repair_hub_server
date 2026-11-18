import crypto from 'crypto'
import { prisma } from '../lib/prisma.js'
import {
  signAccessToken,
  signRefreshToken,
  hashRefreshToken,
  expiryFromTTL
} from '../lib/auth.js'

export async function issueSession(user, business, branch) {
  const jti = crypto.randomBytes(32).toString('hex')

  const accessToken = signAccessToken({
    sub: user.id,
    businessId: business.id,
    branchId: branch?.id ?? null,
    role: user.role
  })

  const refreshToken = signRefreshToken({
    sub: user.id,
    jti,
    businessId: business.id
  })

  await prisma.refreshToken.create({
    data: {
      userId: user.id,
      tokenHash: hashRefreshToken(jti),
      expiresAt: expiryFromTTL(process.env.JWT_REFRESH_TTL || '7d')
    }
  })

  return { accessToken, refreshToken }
}

export async function revokeRefreshByJti(jti) {
  await prisma.refreshToken.updateMany({
    where: { tokenHash: hashRefreshToken(jti), revokedAt: null },
    data: { revokedAt: new Date() }
  })
}