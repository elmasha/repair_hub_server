import { prisma } from '../lib/prisma.js'
import { 
  hashPassword, 
  verifyPassword, 
  signAccessToken, 
  signRefreshToken,
  hashRefreshToken 
} from '../lib/auth.js'
import { registerSchema, loginSchema } from '../schemas/index.js'
import crypto from 'crypto'

// --- REGISTER ---
export const register = async (req, res, next) => {
  try {
    const { businessName, slug, email, ownerName, password } = registerSchema.parse(req.body)
    
    // We need to find the starter plan to attach it to the new business
    const starterPlan = await prisma.plan.findUnique({ where: { code: 'starter' } })
    if (!starterPlan) {
      throw new Error('Starter plan not found. Did you run the database seed?')
    }

    const { business, branch, user } = await prisma.$transaction(async (tx) => {
      const trialEndsAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000) // 14 days
      
      // 1. Create Business WITH the subscription
      const business = await tx.business.create({ 
        data: { 
          name: businessName, 
          slug, 
          email,
          status: 'TRIAL',
          subscription: {
            create: {
              planId: starterPlan.id,
              status: 'TRIAL',
              trialEndsAt: trialEndsAt,
              currentPeriodStart: new Date(),
              currentPeriodEnd: trialEndsAt,
            }
          }
        },
        include: { subscription: true } // return the sub
      })

      // 2. Create Main Branch
      const branch = await tx.branch.create({ 
        data: { businessId: business.id, name: 'Main Branch', code: 'MAIN', isMain: true } 
      })

      // 3. Create Owner User
      const user = await tx.user.create({
        data: { 
          businessId: business.id, 
          branchId: branch.id, 
          name: ownerName, 
          email, 
          passwordHash: await hashPassword(password), 
          role: 'OWNER'
        }
      })

      return { business, branch, user }
    })

    // Generate Tokens
    const jti = crypto.randomBytes(32).toString('hex')
    const accessToken = signAccessToken({ 
      sub: user.id, businessId: business.id, branchId: branch.id, role: user.role 
    })
    
    // FIX: Pass jti into the payload
    const refreshToken = signRefreshToken({ sub: user.id, jti, businessId: business.id })

    await prisma.refreshToken.create({
      data: { 
        userId: user.id, 
        tokenHash: hashRefreshToken(jti), 
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000) 
      }
    })

    res.status(201).json({ 
      accessToken, 
      refreshToken, 
      user: { id: user.id, name: user.name, email: user.email, role: user.role },
      business: { id: business.id, name: business.name, status: business.status },
      subscription: business.subscription // Send this to the frontend
    })

  } catch (error) {
    next(error)
  }
}

// --- LOGIN ---
export const login = async (req, res, next) => {
  try {
    const { email, password } = loginSchema.parse(req.body)
    
    const user = await prisma.user.findUnique({ 
      where: { email }, 
      include: { 
        business: { include: { subscription: true } }, 
        branch: true 
      } 
    })
    
    if (!user || !(await verifyPassword(password, user.passwordHash))) {
      return res.status(401).json({ error: 'Invalid email or password' })
    }

    // Check the Enum status for hard blocks
    if (user.business.status === 'SUSPENDED' || user.business.status === 'CANCELLED') {
      return res.status(403).json({ 
        error: 'This account has been suspended. Please contact support.',
        code: 'ACCOUNT_SUSPENDED'
      })
    }

    const jti = crypto.randomBytes(32).toString('hex')
    const accessToken = signAccessToken({ 
      sub: user.id, businessId: user.businessId, branchId: user.branchId, role: user.role 
    })
    
    // FIX: Pass jti into the payload
    const refreshToken = signRefreshToken({ sub: user.id, jti, businessId: user.businessId })

    await prisma.refreshToken.create({
      data: { 
        userId: user.id, 
        tokenHash: hashRefreshToken(jti), 
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000) 
      }
    })

    res.json({ 
      accessToken, 
      refreshToken, 
      user: { id: user.id, name: user.name, email: user.email, role: user.role },
      business: { 
        id: user.business.id, 
        name: user.business.name,
        status: user.business.status 
      },
      subscription: user.business.subscription // Send this to the frontend
    })
  } catch (error) {
    next(error)
  }
}

// --- CREATE STAFF ---
export const createStaff = async (req, res, next) => {
  try {
    const { name, email, password, role } = req.body
    
    if (req.user.role !== 'OWNER' && req.user.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Only owners and admins can add staff.' })
    }

    const existing = await prisma.user.findUnique({ where: { email } })
    if (existing) return res.status(400).json({ error: 'Email is already in use.' })

    // Make sure the role is uppercase to match the Enum
    const staffRole = (role || 'CASHIER').toUpperCase()

    const user = await prisma.user.create({
      data: {
        businessId: req.user.businessId,
        branchId: req.user.branchId,
        name,
        email,
        passwordHash: await hashPassword(password),
        role: staffRole 
      }
    })

    res.status(201).json({ 
      message: 'Staff added successfully', 
      user: { id: user.id, name: user.name, email: user.email, role: user.role } 
    })
  } catch (error) { 
    next(error) 
  }
}

// --- GET STAFF ---
export const getStaff = async (req, res, next) => {
  try {
    const staff = await prisma.user.findMany({
      where: { businessId: req.user.businessId },
      select: { id: true, name: true, email: true, role: true, createdAt: true },
      orderBy: { createdAt: 'desc' }
    })
    res.json(staff)
  } catch (error) { 
    next(error) 
  }
}