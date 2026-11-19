import { prisma } from '../lib/prisma.js'

// 1. Get all active plans (Public)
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

// 3. Submit Manual M-Pesa Payment (Protected)
export const submitManualPayment = async (req, res, next) => {
  try {
    const { planCode, mpesaCode } = req.body
    
    if (!mpesaCode || mpesaCode.length < 8) {
      return res.status(400).json({ error: 'Invalid M-Pesa code' })
    }

    const plan = await prisma.plan.findUnique({ where: { code: planCode } })
    if (!plan) return res.status(404).json({ error: 'Plan not found' })

    const invoice = await prisma.invoice.create({
      data: {
        businessId: req.user.businessId,
        invoiceNumber: `INV-${Date.now()}`,
        amountKes: plan.priceKes,
        status: 'pending',
        method: 'MPESA',
        reference: mpesaCode.toUpperCase().trim()
      }
    })

    await prisma.subscriptionPayment.create({
      data: {
        businessId: req.user.businessId,
        invoiceId: invoice.id,
        amount: plan.priceKes,
        method: 'MPESA',
        reference: mpesaCode.toUpperCase().trim(),
        provider: 'MANUAL'
      }
    })

    res.json({ success: true, message: 'Payment submitted for review' })
  } catch (error) {
    next(error)
  }
}

// 4. Initiate Automated IntaSend STK Push (Protected)
export const initiateIntaSendPayment = async (req, res, next) => {
  try {
    const { planCode, phoneNumber } = req.body
    const { businessId } = req.user 

    if (!phoneNumber) {
      return res.status(400).json({ error: 'Phone number is required for M-Pesa prompt.' })
    }

    const plan = await prisma.plan.findUnique({ where: { code: planCode } })
    if (!plan) return res.status(404).json({ error: 'Plan not found' })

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

    // Keep the hyphen so it matches the DB exactly
    const apiRef = `${invoiceNumber}_${plan.code}`

    const response = await fetch('https://api.intasend.com/api/v1/payment/mpesa-stk-push/', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${process.env.INTASEND_SECRET_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        amount: plan.priceKes,
        phone_number: phoneNumber,
        api_ref: apiRef,
      })
    })

    const data = await response.json()

    if (!response.ok || data.errors) {
      console.error("INTASEND STK ERROR:", data)
      return res.status(400).json({ 
        error: data.detail || data.errors?.[0]?.message || 'Failed to send M-Pesa prompt',
        details: data 
      })
    }

    await prisma.invoice.update({
      where: { id: invoice.id },
      data: { externalId: data.invoice.invoice_id }
    })

    res.json({ success: true, message: 'M-Pesa prompt sent to your phone', invoiceId: data.invoice.invoice_id })
  } catch (error) {
    next(error)
  }
}

// 5. IntaSend Webhook Handler (Public)
export const intasendWebhook = async (req, res, next) => {
  try {
    const event = req.body

    if (event.challenge !== process.env.INTASEND_WEBHOOK_CHALLENGE) {
      return res.status(401).send('Invalid challenge')
    }

    if (event.topic === 'collection_event' && event.state === 'COMPLETE') {
      const apiRef = event.api_ref 
      const intasendInvoiceId = event.invoice_id
      
      let planCode = ''
      let invoiceNumber = ''

      if (apiRef && apiRef.includes('_')) {
         const parts = apiRef.split('_')
         invoiceNumber = parts[0]
         planCode = parts[1]
      }

      console.log(`[WEBHOOK] Processing: ${invoiceNumber}, Plan: ${planCode}`)

      const invoice = await prisma.invoice.findFirst({
        where: { 
          OR: [
            { invoiceNumber: invoiceNumber },
            { externalId: intasendInvoiceId }
          ]
        }
      })

      if (!invoice) {
        console.error(`[WEBHOOK] Invoice NOT FOUND in DB for:`, invoiceNumber)
        return res.status(200).send('OK') 
      }

      if (invoice.status === 'paid') {
        console.log(`[WEBHOOK] Invoice ${invoice.invoiceNumber} is already paid.`)
        return res.status(200).send('OK') 
      }

      const plan = await prisma.plan.findUnique({ where: { code: planCode } })
      if (!plan) {
        console.error(`[WEBHOOK] Plan NOT FOUND for code:`, planCode)
        return res.status(200).send('OK')
      }

      try {
        await prisma.$transaction(async (tx) => {
          
          console.log(`[WEBHOOK] Updating Invoice to PAID...`)
          await tx.invoice.update({
            where: { id: invoice.id },
            data: { 
              status: 'paid', 
              paidAt: new Date(), 
              reference: event.provider_ref || event.invoice_id 
            }
          })

          console.log(`[WEBHOOK] Creating SubscriptionPayment...`)
          await tx.subscriptionPayment.create({
            data: {
              businessId: invoice.businessId,
              invoiceId: invoice.id,
              amount: invoice.amountKes,
              method: 'MPESA',
              reference: event.provider_ref || event.invoice_id,
              provider: 'INTASEND',
              rawPayload: event 
            }
          })

          console.log(`[WEBHOOK] Updating Subscription...`)
          const periodEnd = new Date()
          periodEnd.setMonth(periodEnd.getMonth() + 1)

          await tx.subscription.upsert({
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

          console.log(`[WEBHOOK] Updating Business Status...`)
          await tx.business.update({
            where: { id: invoice.businessId },
            data: { status: 'ACTIVE' }
          })

          console.log(`[WEBHOOK] ✅ Transaction Complete!`)
        })
      } catch (txError) {
        console.error(`[WEBHOOK TRANSACTION FAILED] ❌`, txError)
      }
    }

    res.status(200).send('OK')
  } catch (error) {
    console.error('Webhook Error:', error)
    res.status(200).send('OK') 
  }
}

// 6. Get Subscription Payment History (Protected)
export const getPaymentHistory = async (req, res, next) => {
  try {
    const payments = await prisma.subscriptionPayment.findMany({
      where: { businessId: req.user.businessId },
      include: { 
        invoice: {
          select: { invoiceNumber: true, status: true }
        } 
      },
      orderBy: { createdAt: 'desc' }
    })
    res.json(payments)
  } catch (error) {
    next(error)
  }
}