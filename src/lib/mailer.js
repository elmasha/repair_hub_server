import { Resend } from 'resend'

const resend = new Resend(process.env.RESEND_API_KEY)

export async function sendInvoiceEmail(toEmail, businessName, invoice) {
  try {
    const { data, error } = await resend.emails.send({
      from: process.env.RESEND_FROM_EMAIL || 'onboarding@resend.dev',
      to: toEmail,
      subject: `Invoice #${invoice.invoiceNumber} from RepairHub`,
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
          <div style="background: #121212; color: white; padding: 20px; border-radius: 8px 8px 0 0;">
            <h1 style="margin: 0;"><span style="color: #D32F2F;">Repair</span>Hub</h1>
          </div>
          
          <div style="background: #f8fafc; padding: 30px; border: 1px solid #e2e8f0;">
            <h2 style="color: #121212;">Hello ${businessName},</h2>
            <p style="color: #475569;">Please find your invoice details below.</p>
            
            <div style="background: white; padding: 20px; border-radius: 8px; margin: 20px 0;">
              <table style="width: 100%; border-collapse: collapse;">
                <tr>
                  <td style="padding: 8px 0; color: #64748b;">Invoice Number:</td>
                  <td style="padding: 8px 0; text-align: right; font-weight: bold;">${invoice.invoiceNumber}</td>
                </tr>
                <tr>
                  <td style="padding: 8px 0; color: #64748b;">Amount:</td>
                  <td style="padding: 8px 0; text-align: right; font-weight: bold; color: #D32F2F;">KES ${invoice.amountKes.toLocaleString()}</td>
                </tr>
                <tr>
                  <td style="padding: 8px 0; color: #64748b;">Due Date:</td>
                  <td style="padding: 8px 0; text-align: right;">${invoice.dueAt ? new Date(invoice.dueAt).toLocaleDateString() : 'On receipt'}</td>
                </tr>
              </table>
            </div>
            
            <p style="color: #475569;">
              To settle this invoice, log in to your dashboard at 
              <a href="https://repairhubweb.netlify.app/billing" style="color: #D32F2F;">Billing</a>.
            </p>
          </div>
          
          <div style="background: #121212; color: #94a3b8; padding: 15px; text-align: center; border-radius: 0 0 8px 8px; font-size: 12px;">
            © RepairHub POS · All rights reserved
          </div>
        </div>
      `,
    })

    if (error) {
      console.error('[mailer] Resend error:', error)
      return { success: false, error }
    }

    console.log(`✅ Email sent to ${toEmail} (ID: ${data.id})`)
    return { success: true, id: data.id }
  } catch (err) {
    console.error('[mailer] Exception:', err)
    return { success: false, error: err.message }
  }
}