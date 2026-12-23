import 'server-only'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ReactNode } from 'react'
import { brand } from '@app/config'

export type LegalDoc = 'terms' | 'privacy-policy' | 'dpa'
/** The text ready to show, or null while it is not published or a fact is missing. */
export async function legalText(locale: string, doc: LegalDoc): Promise<string | null> {
  if (process.env.LEGAL_PUBLISHED !== 'true') return null
  const facts: Record<string, string | undefined> = { entity: brand.legalEntity, address: process.env.LEGAL_ADDRESS, contact: brand.supportEmail, date: process.env.LEGAL_DATE }
  // Both `next start` and the image run from apps/web, two levels below `legal`.
  const raw = await readFile(join(process.cwd(), '../../legal', locale, `${doc}.md`), 'utf8')
  const text = raw.replace(/^# DRAFT: /, '# ').replace(/^>.*\n/gm, '').replace(/\{(\w+)\}/g, (all, k: string) => facts[k] || all)
  if (!/\{.*?\}/.test(text)) return text
  console.error(`legal: ${locale}/${doc} is not shown, facts are missing: ${[...new Set(text.match(/\{.*?\}/g))].join(', ')}`)
  return null
}
const inline = (s: string): ReactNode[] => s.split(/(\*\*.+?\*\*|\[.+?\]\(\/.+?\))/).map((p, i) => {
  const link = /^\[(.+?)\]\((\/.+?)\)$/.exec(p)
  return link ? <a key={i} className="link in-text" href={link[2]}>{link[1]}</a> : p.startsWith('**') ? <strong key={i}>{p.slice(2, -2)}</strong> : p
})
const cells = (row: string) => row.replace(/^\||\|$/g, '').split('|').map((c) => c.trim())
/** Only what the texts use: headings, paragraphs, numbered lists, one kind of table. */
export function LegalBody({ text }: { text: string }) {
  return text.trim().split(/\n\s*\n/).map((b, i) => {
    const rows = b.trim().split('\n')
    if (b.startsWith('# ')) return <h1 key={i} className="d-l">{b.slice(2)}</h1>
    if (b.startsWith('## ')) return <h2 key={i} className="d-m">{b.slice(3)}</h2>
    if (/^\d+\. /.test(b)) return <ol key={i}>{rows.map((r) => <li key={r}>{inline(r.replace(/^\d+\. /, ''))}</li>)}</ol>
    if (b.startsWith('|')) { const [head, , ...body] = rows.map(cells); return <table key={i}><thead><tr>{head!.map((c) => <th key={c}>{c}</th>)}</tr></thead><tbody>{body.map((r) => <tr key={r[0]}>{r.map((c, n) => <td key={n} data-label={head![n]}>{inline(c)}</td>)}</tr>)}</tbody></table> }
    return <p key={i}>{inline(b)}</p>
  })
}
