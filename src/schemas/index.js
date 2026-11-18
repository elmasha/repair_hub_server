import { z } from 'zod'

// ── Helpers ──────────────────────────────────────────
const emptyToNull = (v) => (v === '' || v === null || v === undefined ? null : v)
const phoneRegex = /^(?:\+254|0)(?:7|1)\d{8}$/

// ── Auth ─────────────────────────────────────────────
export const registerSchema = z.object({
  businessName: z.string().trim().min(2, 'Business name must be at least 2 characters'),
  slug: z
    .string()
    .trim()
    .min(2, 'Slug must be at least 2 characters')
    .regex(/^[a-z0-9-]+$/, 'Slug can only contain lowercase letters, numbers, and hyphens'),
  email: z.string().trim().email('Invalid email address'),
  ownerName: z.string().trim().min(2, 'Owner name must be at least 2 characters'),
  password: z.string().min(8, 'Password must be at least 8 characters'),
}).strict()

export const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
}).strict()

export const staffCreateSchema = z.object({
  name: z.string().trim().min(2),
  email: z.string().trim().email(),
  password: z.string().min(8),
  role: z.enum(['ADMIN', 'MANAGER', 'TECHNICIAN', 'CASHIER']),
}).strict()

// ── Customers ────────────────────────────────────────
export const customerSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters'),
  phone: z
    .string()
    .trim()
    .regex(phoneRegex, 'Enter a valid Kenyan phone (07XX XXX XXX or +2547XX XXX XXX)'),
  email: z
    .union([z.string().trim().email('Invalid email'), z.literal('')])
    .optional()
    .nullable()
    .transform(emptyToNull),
  notes: z.string().trim().optional().nullable().transform(emptyToNull),
}).strict()

export const customerUpdateSchema = customerSchema.partial()

// ── Parts ────────────────────────────────────────────
const PART_CATEGORIES = ['SPARE_PART', 'ACCESSORY', 'DEVICE', 'SERVICE', 'OTHER']

export const partSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters'),
  sku: z.string().trim().optional().nullable().transform((v) => v || null),
  category: z.enum(PART_CATEGORIES).default('SPARE_PART'),
  quantity: z.number().int().nonnegative(),
  costPrice: z.number().nonnegative(),
  sellPrice: z.number().nonnegative(),
}).strict()

export const partUpdateSchema = partSchema.partial()

export const partBulkSchema = z.object({
  parts: z.array(partSchema).min(1, 'No parts provided').max(500, 'Max 500 parts per import'),
}).strict()

// ── Repairs ──────────────────────────────────────────
export const repairSchema = z.object({
  customerId: z.string().min(1, 'Customer is required'),
  deviceBrand: z.string().trim().min(2, 'Device brand is required'),
  deviceModel: z.string().trim().min(2, 'Device model is required'),
  imei: z.string().trim().optional().nullable().transform(emptyToNull),
  devicePasscode: z.string().trim().optional().nullable().transform(emptyToNull),
  condition: z.string().trim().optional().nullable().transform(emptyToNull),
  issue: z.string().trim().min(5, 'Describe the issue (min 5 characters)'),
  estimateCost: z.number().nonnegative().default(0),
  // Make priority optional with a default so if the frontend doesn't send it, it won't fail
  priority: z.enum(['LOW', 'NORMAL', 'HIGH', 'URGENT']).optional().default('NORMAL'),
}).strict()

export const repairStatusUpdateSchema = z.object({
  status: z.enum([
    'PENDING', 'DIAGNOSING', 'AWAITING_PARTS',
    'IN_PROGRESS', 'COMPLETED', 'DELIVERED', 'CANCELLED',
  ]),
  diagnosis: z.string().trim().optional().nullable().transform(emptyToNull),
  finalCost: z.number().nonnegative().optional(),
}).strict()

export const addRepairPartSchema = z.object({
  partId: z.string().min(1),
  quantity: z.number().int().min(1),
  sellPrice: z.number().nonnegative().optional(),
}).strict()

// ── Sales ────────────────────────────────────────────
export const saleSchema = z.object({
  customerId: z.string().min(1).optional().nullable().transform(emptyToNull),
  items: z
    .array(
      z.object({
        partId: z.string().min(1),
        quantity: z.number().int().min(1),
        unitPrice: z.number().nonnegative(),
      })
    )
    .min(1, 'Sale must have at least one item'),
  paymentMethod: z.enum(['CASH', 'MPESA', 'CARD', 'BANK_TRANSFER', 'CREDIT']),
  paymentReference: z.string().trim().optional().nullable().transform(emptyToNull),
}).strict()

// ── Payments ─────────────────────────────────────────
export const paymentSchema = z
  .object({
    amount: z.number().positive(),
    method: z.enum(['CASH', 'MPESA', 'CARD', 'BANK_TRANSFER', 'CREDIT']),
    reference: z.string().trim().optional().nullable().transform(emptyToNull),
    repairTicketId: z.string().min(1).optional().nullable().transform(emptyToNull),
    saleId: z.string().min(1).optional().nullable().transform(emptyToNull),
  })
  .strict()
  .refine(
    (data) => !!data.repairTicketId !== !!data.saleId,
    { message: 'Payment must reference either a repair or a sale, not both' }
  )