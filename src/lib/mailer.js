import { Resend } from 'resend'

const resend = new Resend(process.env.RESEND_API_KEY)

export async function sendInvoiceEmail(businessEmail, businessName, invoice) {
  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #0f172a;">
      <h2 style="color: #D32F2F;">New Invoice from RepairHub</h2>
      <p>Hello <strong>${businessName}</strong>,</p>
      <p>A new invoice has been generated for your platform subscription.</p>
      
      <div style="background: #f8fafc; padding: 20px; border-radius: 8px; margin: 20px 0; border: 1px solid #e2e8f0;">
        <p style="margin: 0 0 10px 0;"><strong>Invoice Number:</strong> ${invoice.invoiceNumber || invoice.id.slice(0, 8)}</p>
        <p style="margin: 0 0 10px 0;"><strong>Amount Due:</strong> KES ${new Intl.NumberFormat('en-KE').format(invoice.amountKes)}</p>
        <p style="margin: 0;"><strong>Due Date:</strong> ${invoice.dueAt ? new Date(invoice.dueAt).toLocaleDateString('en-GB') : 'Immediate'}</p>
      </div>

      <p>Please pay via M-Pesa using the Paybill details below:</p>
      <ul style="list-style: none; padding: 0;">
        <li><strong>Paybill:</strong> 123456</li>
        <li><strong>Account Number:</strong> ${invoice.id.slice(0, 8)}</li>
      </ul>

      <p>If you have already paid, please reply to this email with your M-Pesa confirmation code so we can update your account.</p>
      
      <hr style="border: none; border-top: 1px solid #e2e8f0; margin: 30px 0;" />
      <p style="font-size: 12px; color: #64748b;">RepairHub Team</p>
    </div>
  `;

  try {
    const data = await resend.emails.send({
      from: process.env.RESEND_FROM || 'RepairHub Billing <billing@yourdomain.com>',
      to: businessEmail,
      subject: `Invoice ${invoice.invoiceNumber || invoice.id.slice(0, 8)} from RepairHub`,
      html: html,
    })
    return { success: true, data }
  } catch (error) {
    console.error('[mailer] Failed to send email:', error)
    return { success: false, error }
  }
}