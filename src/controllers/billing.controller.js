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
      console.log('❌ Challenge Mismatch. Received:', event.challenge)
      return res.status(401).send('Invalid challenge')
    }

    if (event.topic === 'collection_event' && event.state === 'COMPLETE') {
      const apiRef = event.api_ref 
      const intasendInvoiceId = event.invoice_id
      const mpesaReceipt = event.provider_ref || event.mpesa_reference || event.invoice_id

      let planCode = ''
      let invoiceNumber = ''

      if (apiRef) {
        if (apiRef.includes('_')) {
          const parts = apiRef.split('_')
          invoiceNumber = parts[0]
          planCode = parts[1]
        } else {
          invoiceNumber = apiRef
        }
      }

      console.log(`[WEBHOOK] Processing COMPLETE payment for: ${invoiceNumber || intasendInvoiceId}`)

      const invoice = await prisma.invoice.findFirst({
        where: { 
          OR: [
            ...(invoiceNumber ? [{ invoiceNumber }] : []),
            { externalId: intasendInvoiceId }
          ]
        }
      })

      if (!invoice) {
        console.error(`[WEBHOOK] ❌ Invoice NOT FOUND in DB: ${invoiceNumber || intasendInvoiceId}`)
        return res.status(200).send('OK') 
      }

      if (invoice.status === 'paid') {
        console.log(`[WEBHOOK] Invoice ${invoice.invoiceNumber} is already marked PAID. Skipping.`)
        return res.status(200).send('OK') 
      }

      const plan = planCode 
        ? await prisma.plan.findUnique({ where: { code: planCode } })
        : await prisma.subscription.findUnique({ where: { businessId: invoice.businessId }, include: { plan: true } }).then(s => s?.plan)

      if (!plan) {
        console.error(`[WEBHOOK] ❌ Plan NOT FOUND`)
        return res.status(200).send('OK')
      }

      try {
        await prisma.$transaction(async (tx) => {
          
          await tx.invoice.update({
            where: { id: invoice.id },
            data: { 
              status: 'paid', 
              paidAt: new Date(), 
              reference: mpesaReceipt
            }
          })

          await tx.subscriptionPayment.create({
            data: {
              businessId: invoice.businessId,
              invoiceId: invoice.id,
              amount: invoice.amountKes,
              method: 'MPESA',
              reference: mpesaReceipt,
              provider: 'INTASEND',
              rawPayload: event
            }
          })

          const sub = await tx.subscription.findUnique({
            where: { businessId: invoice.businessId }
          })

          const baseDate = sub && sub.currentPeriodEnd && sub.currentPeriodEnd > new Date() 
            ? new Date(sub.currentPeriodEnd) 
            : new Date()
            
          const newPeriodEnd = new Date(baseDate)
          newPeriodEnd.setDate(newPeriodEnd.getDate() + 30)

          await tx.subscription.upsert({
            where: { businessId: invoice.businessId },
            create: {
              businessId: invoice.businessId,
              planId: plan.id,
              status: 'ACTIVE',
              currentPeriodStart: new Date(),
              currentPeriodEnd: newPeriodEnd
            },
            update: {
              planId: plan.id,
              status: 'ACTIVE',
              currentPeriodEnd: newPeriodEnd
            }
          })

          await tx.business.update({
            where: { id: invoice.businessId },
            data: { status: 'ACTIVE' }
          })

          console.log(`[WEBHOOK] ✅ Transaction Complete! Receipt ${mpesaReceipt} saved.`)
        })
        
        try {
          const statusResponse = await fetch('https://api.intasend.com/api/v1/payment/status/', {
            method: 'POST',
            headers: {
              'Authorization': `Bearer ${process.env.INTASEND_SECRET_KEY}`,
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({ invoice_id: intasendInvoiceId })
          })

          const statusData = await statusResponse.json()
          
          if (statusResponse.ok && statusData.invoice) {
            console.log(`[WEBHOOK VERIFIED] IntaSend confirms state: ${statusData.invoice.state}, Ref: ${statusData.invoice.provider_ref}`)
          } else {
            console.warn(`[WEBHOOK WARNING] DB updated, but IntaSend status query failed:`, statusData)
          }
        } catch (err) {
          console.warn(`[WEBHOOK WARNING] DB updated, but could not reach IntaSend API:`, err.message)
        }

        const io = req.app.get('io')
        if (io) {
          io.to(`business_${invoice.businessId}`).emit('payment_success', {
            message: 'Payment successful! Your account has been upgraded.',
            invoiceNumber: invoice.invoiceNumber,
            receipt: mpesaReceipt
          })
          console.log(`[WEBHOOK] 📡 Socket emitted to business_${invoice.businessId}`)
        }

      } catch (txError) {
        console.error(`[WEBHOOK] ❌ TRANSACTION FAILED:`, txError)
      }
    }

    res.status(200).send('OK')
  } catch (error) {
    console.error('Webhook Error:', error)
    res.status(200).send('OK') 
  }
}

// 6. Get Payment History from Invoices (Protected)
export const getPaymentHistory = async (req, res, next) => {
  try {
    // Query Invoices instead of SubscriptionPayment
    const invoices = await prisma.invoice.findMany({
      where: { businessId: req.user.businessId },
      orderBy: { createdAt: 'desc' }
    })
    
    // Map the Invoice data to match what the frontend expects
    const formatted = invoices.map(inv => ({
      id: inv.id,
      amount: inv.amountKes,
      reference: inv.reference,
      createdAt: inv.createdAt,
      invoice: {
        invoiceNumber: inv.invoiceNumber,
        status: inv.status,
        externalId: inv.externalId
      }
    }))
    
    res.json(formatted)
  } catch (error) {
    next(error)
  }
}
// 7. Query IntaSend Payment Status & Update DB if Paid (Protected)
export const checkPaymentStatus = async (req, res, next) => {
  try {
    const { invoiceId } = req.params

    if (!invoiceId) {
      return res.status(400).json({ error: 'Invoice ID is required' })
    }

    // 1. Query IntaSend
    const response = await fetch('https://api.intasend.com/api/v1/payment/status/', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${process.env.INTASEND_SECRET_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ invoice_id: invoiceId })
    })

    const data = await response.json()

    if (!response.ok || data.errors) {
      return res.status(400).json({ 
        error: data.detail || 'Failed to query IntaSend status',
        details: data 
      })
    }

    // 2. If IntaSend says COMPLETE, force the database update (acts like a manual webhook)
    if (data.invoice && data.invoice.state === 'COMPLETE') {
      const invoice = await prisma.invoice.findFirst({
        where: { 
          OR: [
            { externalId: invoiceId },
            { invoiceNumber: data.invoice.api_ref ? data.invoice.api_ref.split('_')[0] : '' }
          ]
        }
      })

      if (invoice && invoice.status !== 'paid') {
        console.log(`[MANUAL CHECK] Payment verified via API. Updating DB for Invoice: ${invoice.invoiceNumber}`)
        
        let planCode = data.invoice.api_ref ? data.invoice.api_ref.split('_')[1] : null;
        const plan = planCode 
          ? await prisma.plan.findUnique({ where: { code: planCode } })
          : await prisma.subscription.findUnique({ where: { businessId: invoice.businessId }, include: { plan: true } }).then(s => s?.plan)

        if (plan) {
          const mpesaReceipt = data.invoice.provider_ref || data.invoice.invoice_id

          await prisma.$transaction(async (tx) => {
            await tx.invoice.update({
              where: { id: invoice.id },
              data: { status: 'paid', paidAt: new Date(), reference: mpesaReceipt }
            })

            await tx.subscriptionPayment.upsert({
              where: { invoiceId: invoice.id },
              create: {
                businessId: invoice.businessId,
                invoiceId: invoice.id,
                amount: invoice.amountKes,
                method: 'MPESA',
                reference: mpesaReceipt,
                provider: 'INTASEND',
                rawPayload: data
              },
              update: {} // Do nothing if it already exists
            })

            const sub = await tx.subscription.findUnique({
              where: { businessId: invoice.businessId }
            })

            const baseDate = sub && sub.currentPeriodEnd && sub.currentPeriodEnd > new Date() 
              ? new Date(sub.currentPeriodEnd) : new Date()
            const newPeriodEnd = new Date(baseDate)
            newPeriodEnd.setDate(newPeriodEnd.getDate() + 30)

            await tx.subscription.upsert({
              where: { businessId: invoice.businessId },
              create: {
                businessId: invoice.businessId,
                planId: plan.id,
                status: 'ACTIVE',
                currentPeriodStart: new Date(),
                currentPeriodEnd: newPeriodEnd
              },
              update: {
                planId: plan.id,
                status: 'ACTIVE',
                currentPeriodEnd: newPeriodEnd
              }
            })

            await tx.business.update({
              where: { id: invoice.businessId },
              data: { status: 'ACTIVE' }
            })
          })
          
          // Notify browser if connected
          const io = req.app.get('io')
          if (io) {
            io.to(`business_${invoice.businessId}`).emit('payment_success', {
              message: 'Payment successful! Your account has been upgraded.',
              invoiceNumber: invoice.invoiceNumber,
              receipt: mpesaReceipt
            })
          }
        }
      }
    }

    res.json(data)
  } catch (error) {
    next(error)
  }
}