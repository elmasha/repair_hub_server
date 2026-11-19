import { prisma } from '../lib/prisma.js'

// 1. Get all active plans (Public - used by landing page & billing page)
export const getPublicPlans = async (req, res, next) => {
  try {
    const plans = await prisma.plan.findMany({
      where: { isActive: true },
      orderBy: { priceKes: 'asc' }
    })
    res.json(plans)
  } catch (error) {
    next(error)
  }
}

// 2. Get current subscription (Protected)
export const getSubscription = async (req, res, next) => {
  try {
    const sub = await prisma.subscription.findUnique({
      where: { businessId: req.user.businessId },
      include: { plan: true }
    })
    
    if (!sub) return res.status(404).json({ error: 'Subscription not found' })
    res.json(sub)
  } catch (error) {
    next(error)
  }
}

// 3. Submit Manual M-Pesa Payment (Protected - Fallback method)
export const submitManualPayment = async (req, res, next) => {
  try {
    const { planCode, mpesaCode } = req.body
    
    if (!mpesaCode || mpesaCode.length < 8) {
      return res.status(400).json({ error: 'Invalid M-Pesa code' })
    }

    const plan = await prisma.plan.findUnique({ where: { code: planCode } })
    if (!plan) return res.status(404).json({ error: 'Plan not found' })

    // Create a pending invoice with the M-Pesa code
    await prisma.invoice.create({
      data: {
        businessId: req.user.businessId,
        invoiceNumber: `INV-${Date.now()}`,
        amountKes: plan.priceKes,
        status: 'pending',
        method: 'MPESA',
        reference: mpesaCode.toUpperCase().trim()
      }
    })

    res.json({ success: true, message: 'Payment submitted for review' })
  } catch (error) {
    next(error)
  }
}

// 4. Initiate Automated IntaSend Checkout (Protected)
export const initiateIntaSendPayment = async (req, res, next) => {
  try {
    const { planCode } = req.body
    const { businessId } = req.user 

    const plan = await prisma.plan.findUnique({ where: { code: planCode } })
    if (!plan) return res.status(404).json({ error: 'Plan not found' })

    // Create a pending invoice in your DB first
    const invoiceNumber = `INV-${Date.now()}`
    const invoice = await prisma.invoice.create({
      data: {
        businessId,
        invoiceNumber,
        amountKes: plan.priceKes,
        status: 'pending',
        method: 'MPESA' 
      }
    })

    // IntaSend requires api_ref to be alphanumeric. Remove dashes and underscores.
    const cleanInvoice = invoiceNumber.replace(/[^a-zA-Z0-9]/g, '')
    const apiRef = `${cleanInvoice}_${plan.code}` // e.g., INV17123456789_starter

    // Call IntaSend API to create a checkout session
    const response = await fetch('https://api.intasend.com/api/v1/checkout/', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${process.env.INTASEND_SECRET_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        amount: plan.priceKes,
        email: req.user.email || 'billing@repairhub.com',
        currency: 'KES',
        api_ref: apiRef, // Pass plan code so webhook knows what they bought
        comment: `Upgrade to ${plan.name}`,
        redirect_url: `${process.env.FRONTEND_URL || 'https://repairhubweb.netlify.app'}/dashboard/billing?success=true`
      })
    })

    const data = await response.json()

    if (!response.ok || data.errors) {
      console.error("INTASEND API ERROR:", data) // Logs to Railway so you can see the issue
      return res.status(400).json({ 
        error: data.detail || data.errors?.[0]?.message || 'Failed to create IntaSend session',
        details: data 
      })
    }

    // Save the IntaSend invoice ID to your DB
    await prisma.invoice.update({
      where: { id: invoice.id },
      data: { externalId: data.invoice.invoice_id }
    })

    // Send the checkout URL back to the frontend to redirect
    res.json({ checkoutUrl: data.url })
  } catch (error) {
    next(error)
  }
}

// 5. IntaSend Webhook Handler (Public - No Auth)
export const intasendWebhook = async (req, res, next) => {
  try {
    const event = req.body

    // 1. Verify challenge to ensure it's actually IntaSend calling
    if (event.challenge !== process.env.INTASEND_WEBHOOK_CHALLENGE) {
      return res.status(401).send('Invalid challenge')
    }

    // 2. Check if it's a successful collection event
    if (event.topic === 'collection_event' && event.state === 'COMPLETE') {
      const apiRef = event.api_ref // e.g. "INV17123456789_starter"
      const intasendInvoiceId = event.invoice_id
      
      // Extract planCode from api_ref. 
      // Because cleanInvoice has no dashes, we can safely split by underscore
      let planCode = ''
      if (apiRef && apiRef.includes('_')) {
         planCode = apiRef.split('_')[1]
      }

      // Find the invoice in your DB using the IntaSend ID (most reliable)
      const invoice = await prisma.invoice.findFirst({
        where: { 
          externalId: intasendInvoiceId
        }
      })

      if (!invoice) {
        console.error('Webhook: Invoice not found for IntaSend ID', intasendInvoiceId)
        return res.status(200).send('OK') // Return 200 so IntaSend stops retrying
      }

      if (invoice.status === 'paid') {
        return res.status(200).send('OK') // Already processed
      }

      // 3. Update Invoice to Paid
      await prisma.invoice.update({
        where: { id: invoice.id },
        data: { 
          status: 'paid', 
          paidAt: new Date(), 
          reference: event.provider_ref || event.invoice_id 
        }
      })

      // 4. Find the plan they bought
      const plan = await prisma.plan.findUnique({
        where: { code: planCode }
      })

      if (plan) {
        // 5. Upgrade their Subscription! (1 month period)
        const periodEnd = new Date()
        periodEnd.setMonth(periodEnd.getMonth() + 1) 

        await prisma.subscription.upsert({
          where: { businessId: invoice.businessId },
          create: {
            businessId: invoice.businessId,
            planId: plan.id,
            status: 'ACTIVE',
            currentPeriodStart: new Date(),
            currentPeriodEnd: periodEnd
          },
          update: {
            planId: plan.id,
            status: 'ACTIVE',
            currentPeriodStart: new Date(),
            currentPeriodEnd: periodEnd
          }
        })

        // 6. Update the Business status to ACTIVE
        await prisma.business.update({
          where: { id: invoice.businessId },
          data: { status: 'ACTIVE' }
        })
      }
    }

    // Always return 200 to acknowledge receipt
    res.status(200).send('OK')
  } catch (error) {
    console.error('Webhook Error:', error)
    res.status(200).send('OK') // Always 200 so they don't retry
  }
}