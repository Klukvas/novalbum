import 'server-only'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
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
