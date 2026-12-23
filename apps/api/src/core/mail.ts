import { createHash } from 'node:crypto'
import { Injectable } from '@nestjs/common'
import { createTransport, type Transporter } from 'nodemailer'
import { env } from './env'

export interface Mail { to: string; subject: string; html: string; text: string; replyTo?: string; fromName: string; unsubscribe?: string; idempotencyKey: string }

/** Brevo takes only UUIDs. The same letter always gets the same one. */
const uuid = (key: string) => createHash('sha256').update(key).digest('hex').replace(/^(.{8})(.{4}).(.{3}).(.{3})(.{12}).*$/, '$1-$2-4$3-8$4-$5')

/** SMTP (Mailpit) locally, Brevo in production. */
@Injectable()
export class MailTransport {
  private smtp?: Transporter
  async send(m: Mail) {
    const from = `"${m.fromName.replace(/["\r\n\\]/g, '')}" <${env.MAIL_FROM}>`
    const headers: Record<string, string> = m.unsubscribe ? { 'List-Unsubscribe': `<${m.unsubscribe}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } : {}
    if (env.MAIL_DRIVER === 'brevo') {
      const res = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST', headers: { 'api-key': env.BREVO_API_KEY!, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          // Nobody agreed to be tracked by letters about an album.
          sender: { email: env.MAIL_FROM, name: m.fromName.replace(/["\r\n\\]/g, '').slice(0, 70) }, to: [{ email: m.to, contactPixelTrackingConsent: false }],
          subject: m.subject, htmlContent: m.html, textContent: m.text, ...(m.replyTo && { replyTo: { email: m.replyTo } }), headers: { ...headers, idempotencyKey: uuid(m.idempotencyKey) },
        }), signal: AbortSignal.timeout(15_000),
      })
      if (res.ok) return
      const why = await res.text()
      // The first try went through and only its answer was lost.
      if (/"code"\s*:\s*"duplicate_(parameter|request)"/.test(why)) return
      throw new Error(`brevo ${res.status}: ${why.slice(0, 200)}`)
    }
    this.smtp ??= createTransport(env.SMTP_URL)
    await this.smtp.sendMail({ from, to: m.to, subject: m.subject, html: m.html, text: m.text, replyTo: m.replyTo, headers })
  }
}
