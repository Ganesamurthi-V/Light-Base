import { config } from '../config.js'

export interface EmailMessage {
  to: string
  subject: string
  html: string
}

/**
 * Sends an email through Resend when RESEND_API_KEY is configured.
 * Otherwise the message is printed to the console so local development works
 * without an email provider.
 */
export async function sendEmail(msg: EmailMessage): Promise<void> {
  if (!config.resendApiKey) {
    if (!config.isTest()) {
      console.log(`[email] (no RESEND_API_KEY — printing instead)\n  to: ${msg.to}\n  subject: ${msg.subject}\n  body: ${msg.html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()}`)
    }
    return
  }

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.resendApiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ from: config.emailFrom, to: [msg.to], subject: msg.subject, html: msg.html }),
  })
  if (!res.ok) {
    console.error('[email] Resend error', res.status, await res.text().catch(() => ''))
  }
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))
}
