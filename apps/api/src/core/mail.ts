import { Injectable } from '@nestjs/common'
import { createTransport, type Transporter } from 'nodemailer'
import { env } from './env'

export interface Mail { to: string; subject: string; html: string; text: string; replyTo?: string; fromName: string; unsubscribe?: string; idempotencyKey: string }

/** SMTP (Mailpit) locally, Resend in production. */
@Injectable()
export class MailTransport {
  private smtp?: Transporter
  async send(m: Mail) {
    const from = `"${m.fromName.replace(/["\r\n\\]/g, '')}" <${env.MAIL_FROM}>`
    const headers: Record<string, string> = m.unsubscribe ? { 'List-Unsubscribe': `<${m.unsubscribe}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } : {}
    if (env.MAIL_DRIVER === 'resend') {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST', headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json', 'idempotency-key': m.idempotencyKey },
        body: JSON.stringify({ from, to: [m.to], subject: m.subject, html: m.html, text: m.text, reply_to: m.replyTo, headers }), signal: AbortSignal.timeout(15_000),
      })
      if (!res.ok) throw new Error(`resend ${res.status}: ${(await res.text()).slice(0, 200)}`)
      return
    }
    this.smtp ??= createTransport(env.SMTP_URL)
    await this.smtp.sendMail({ from, to: m.to, subject: m.subject, html: m.html, text: m.text, replyTo: m.replyTo, headers })
  }
}
