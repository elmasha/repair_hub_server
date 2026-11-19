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
    
    const starterPlan = await prisma.plan.findUnique({ where: { code: 'starter' } })
    if (!starterPlan) {
      throw new Error('Starter plan not found. Did you run the database seed?')
    }

    let finalSlug = slug
    const existingSlug = await prisma.business.findUnique({ where: { slug: finalSlug } })
    if (existingSlug) {
      finalSlug = `${slug}-${Math.floor(1000 + Math.random() * 9000)}`
    }

    const { business, branch, user } = await prisma.$transaction(async (tx) => {
      const trialEndsAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000) // 7 days
      
      const business = await tx.business.create({ 
        data: { 
          name: businessName, 
          slug: finalSlug, 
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
        include: { subscription: true }
      })

      const branch = await tx.branch.create({ 
        data: { businessId: business.id, name: 'Main Branch', code: 'MAIN', isMain: true } 
      })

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

    const jti = crypto.randomBytes(32).toString('hex')
    const accessToken = signAccessToken({ 
      sub: user.id, businessId: business.id, branchId: branch.id, role: user.role 
    })
    const refreshToken = signRefreshToken({ sub: user.id, jti })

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
      business: { id: business.id, name: business.name, status: business.status, slug: business.slug },
      branch: { id: branch.id, name: branch.name },
      subscription: business.subscription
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

    if (['SUSPENDED', 'CANCELLED'].includes(user.business.status)) {
      return res.status(403).json({ 
        error: 'This account has been suspended. Please contact support.',
        code: 'ACCOUNT_SUSPENDED'
      })
    }

    const jti = crypto.randomBytes(32).toString('hex')
    const accessToken = signAccessToken({ 
      sub: user.id, businessId: user.businessId, branchId: user.branchId, role: user.role 
    })
    const refreshToken = signRefreshToken({ sub: user.id, jti })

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
      subscription: user.business.subscription
    })
  } catch (error) {
    next(error)
  }
}

// --- ME (For Nuxt Server Init) ---
export const me = async (req, res, next) => {
  try {
    const sub = req.business?.subscription
    
    res.json({
      user: {
        id: req.user.sub,
        name: req.user.name,
        email: req.user.email,
        role: req.user.role,
      },
      business: {
        id: req.business.id,
        name: req.business.name,
        status: req.business.status,
        slug: req.business.slug
      },
      subscription: sub ? {
        id: sub.id,
        status: sub.status,
        trialEndsAt: sub.trialEndsAt,
        currentPeriodEnd: sub.currentPeriodEnd
      } : null
    })
  } catch (error) {
    next(error)
  }
}

// --- CREATE STAFF (ENFORCED LIMIT) ---
export const createStaff = async (req, res, next) => {
  try {
    const { name, email, password, role } = req.body
    
    if (req.user.role !== 'OWNER' && req.user.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Only owners and admins can add staff.' })
    }

    // --- PLAN LIMIT ENFORCEMENT ---
    const maxUsers = req.plan?.maxUsers
    if (maxUsers !== null && maxUsers !== undefined) {
      const currentUsers = await prisma.user.count({
        where: { businessId: req.user.businessId }
      })
      
      if (currentUsers >= maxUsers) {
        return res.status(403).json({ 
          error: `Plan limit reached. Your current plan allows ${maxUsers} users. Please upgrade to add more staff.`,
          code: 'PLAN_LIMIT_REACHED'
        })
      }
    }
    // ------------------------------

    const existing = await prisma.user.findUnique({ where: { email } })
    if (existing) return res.status(400).json({ error: 'Email is already in use.' })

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