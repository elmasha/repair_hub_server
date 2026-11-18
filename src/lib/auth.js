import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import crypto from 'crypto'

const ACCESS_SECRET  = process.env.JWT_ACCESS_SECRET || 'dev-access-secret'
const REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || 'dev-refresh-secret'
const ACCESS_TTL     = process.env.JWT_ACCESS_TTL  || '15m'
const REFRESH_TTL    = process.env.JWT_REFRESH_TTL || '7d'

// Passwords
export const hashPassword   = (pw) => bcrypt.hash(pw, 10)
export const verifyPassword = (pw, hash) => bcrypt.compare(pw, hash)

// Access Token
export const signAccessToken  = (payload) =>
  jwt.sign(payload, ACCESS_SECRET, { expiresIn: ACCESS_TTL })

export const verifyAccessToken = (token) =>
  jwt.verify(token, ACCESS_SECRET)

// Refresh Token
export const signRefreshToken = (payload) =>
  jwt.sign(payload, REFRESH_SECRET, { expiresIn: REFRESH_TTL })

export const verifyRefreshToken = (token) =>
  jwt.verify(token, REFRESH_SECRET)

// Hashing (for storing refresh token JTIs in the database)
export const hashRefreshToken = (raw) =>
  crypto.createHash('sha256').update(raw).digest('hex')