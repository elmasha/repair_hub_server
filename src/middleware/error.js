import { ZodError } from 'zod'

export function notFound(_req, res) {
  res.status(404).json({ error: 'Route not found' })
}

// Map Prisma unique-constraint targets to user-facing messages.
// Keep this in sync with @@unique(...) in schema.prisma.
const UNIQUE_MESSAGES = {
  'Business_slug_key':              'That business slug is already taken.',
  'Business_email_key':             'That business email is already registered.',
  'User_email_key':                 'That email is already registered.',
  'Branch_businessId_code_key':     'That branch code already exists in this business.',
  'Customer_businessId_phone_key':  'A customer with that phone already exists.', // only if you add this unique
  'RepairTicket_businessId_ticketNumber_key': 'Ticket number collision — please retry.',
  'Sale_businessId_saleNumber_key':           'Sale number collision — please retry.',
  'Payment_businessId_paymentNumber_key':     'Payment number collision — please retry.',
  'Part_businessId_sku_key':        'A part with that SKU already exists.',
}

export function errorHandler(err, _req, res, _next) {
  // ── Validation ─────────────────────────────────────
  if (err instanceof ZodError) {
    const flat = err.flatten()
    const fieldMessages = Object.entries(flat.fieldErrors)
      .map(([field, msgs]) => `${field}: ${msgs.join(', ')}`)
    const all = [...flat.formErrors, ...fieldMessages]
    return res.status(400).json({
      error: all.length ? all.join(' | ') : 'Validation failed',
      fieldErrors: flat.fieldErrors, // structured, frontend can map to inputs
    })
  }

  // ── Prisma: unique constraint ──────────────────────
  if (err.code === 'P2002') {
    const target = Array.isArray(err.meta?.target) ? err.meta.target.join('_') : err.meta?.target
    // try exact "<model>_<fields>_key" match, then fall back to field-name match
    const exact = UNIQUE_MESSAGES[target]
    const fallback = Array.isArray(err.meta?.target)
      ? `That ${err.meta.target.join(' / ')} is already in use.`
      : 'That value is already in use.'
    return res.status(409).json({ error: exact || fallback })
  }

  // ── Prisma: foreign key violation ──────────────────
  if (err.code === 'P2003') {
    return res.status(409).json({
      error: 'Cannot delete — this record is referenced by other records.',
    })
  }

  // ── Prisma: record not found ───────────────────────
  if (err.code === 'P2025') {
    return res.status(404).json({ error: 'Record not found.' })
  }

  // ── Prisma: value too long for column ──────────────
  if (err.code === 'P2000') {
    return res.status(400).json({ error: 'One of the values is too long.' })
  }

  // ── Prisma: null constraint violation ──────────────
  if (err.code === 'P2011') {
    return res.status(400).json({ error: 'A required field was missing.' })
  }

  // ── Custom errors from controllers (err.status set) ─
  if (err.status) {
    return res.status(err.status).json({ error: err.message })
  }

  // ── Fallback ───────────────────────────────────────
  console.error(err)
  res.status(500).json({ error: 'Internal server error' })
}