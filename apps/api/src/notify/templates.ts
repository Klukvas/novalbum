import { brand as product } from '@app/config'
import { PAPER, safeAccent, type Locale } from '@app/shared'
import { deletionSubscription, mailCopy } from './copy'

export type MailKind = keyof (typeof mailCopy)['en']
export type MailData = Record<string, string | number | null | undefined>
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
const fill = (s: string, d: MailData, html: boolean) => s.replace(/\{(\w+)\}/g, (_, k: string) => { const v = String(d[k] ?? ''); return html ? esc(v) : v })

/** One quiet layout: studio name, a sentence, one button. Photographer's accent, tables for old clients. */
export function renderMail(kind: MailKind, locale: Locale, d: MailData, look: { name: string; accent?: string | null }, footer?: { unsubscribe?: string }) {
  if (kind === 'deletion' && d.subscribed) d = { ...d, subscription: deletionSubscription[locale] }
  // The same verify job, worded for a host: they get no enquiries.
  const c = mailCopy[locale][kind === 'verify' && d.host ? 'verifyHost' : kind], common = mailCopy[locale]
  const { accent, onAccent } = safeAccent(look.accent ?? '#161616', PAPER)
  const lines = c.body.map((l) => fill(l, d, true)).filter((l) => l.trim())
  const url = d.url ? String(d.url) : null
  const button = url && 'button' in c ? `<tr><td style="padding:28px 0 4px"><a href="${esc(url)}" style="display:inline-block;background:${accent};color:${onAccent};text-decoration:none;font:500 15px/1 Arial,sans-serif;padding:17px 24px;border-radius:2px">${esc(c.button!)}</a></td></tr>` : ''
  const unsub = footer?.unsubscribe ? `<a href="${esc(footer.unsubscribe)}" style="color:#636363">${esc(common.unsubscribe.button!)}</a>` : ''
  const subject = fill(c.subject, d, false)
  return {
    subject,
    html: `<!doctype html><html lang="${locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(subject)}</title></head><body style="margin:0;background:${PAPER}"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 20px"><table role="presentation" width="100%" style="max-width:520px" cellpadding="0" cellspacing="0"><tr><td style="font:400 14px/1.4 Arial,sans-serif;color:#161616;padding-bottom:36px">${esc(look.name)}</td></tr><tr><td><h1 style="margin:0 0 16px;font:300 34px/1.1 Georgia,serif;letter-spacing:-.02em;color:#161616">${fill(c.title, d, true)}</h1></td></tr>${lines.map((l) => `<tr><td style="font:400 16px/1.5 Arial,sans-serif;color:#161616;padding-bottom:10px">${l}</td></tr>`).join('')}${button}<tr><td style="padding-top:44px;font:400 12px/1.5 Arial,sans-serif;color:#636363">${esc(product.name)}${unsub ? ' &nbsp; ' + unsub : ''}</td></tr></table></td></tr></table></body></html>`,
    text: [fill(c.title, d, false), '', ...c.body.map((l) => fill(l, d, false)).filter((l) => l.trim()), ...(url ? ['', url] : []), ...(footer?.unsubscribe ? ['', `${common.unsubscribe.button}: ${footer.unsubscribe}`] : [])].join('\n'),
  }
}
