import { z } from 'zod'

export const registerBusinessSchema = z.object({
  businessName: z.string().min(2),
  slug: z.string().min(2).regex(/^[a-z0-9-]+$/),
  email: z.string().email(),
  phone: z.string().optional(),
  ownerName: z.string().min(2),
  password: z.string().min(8)
})

export const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1)
})

export const refreshSchema = z.object({
  refreshToken: z.string().min(10)
})

export const logoutSchema = z.object({
  refreshToken: z.string().optional()
})