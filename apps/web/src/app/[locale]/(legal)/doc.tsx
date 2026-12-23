import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { LOCALES } from '@app/shared/dist/constants'
import { isLocale } from '@/i18n'
import { LegalBody, type LegalDoc, legalText } from '@/lib/legal'
import { runtimeConfig } from '@/lib/server'

type Params = Promise<{ locale: string }>
const path: Record<LegalDoc, string> = { terms: 'terms', 'privacy-policy': 'privacy', dpa: 'dpa' }
const read = async (params: Params, doc: LegalDoc) => { const { locale } = await params; return { locale, text: isLocale(locale) ? await legalText(locale, doc) : null } }
export async function legalMeta(params: Params, doc: LegalDoc): Promise<Metadata> {
  const { text } = await read(params, doc)
  return text ? { title: `${text.slice(2, text.indexOf('\n'))} · ${runtimeConfig().brand.name}`, alternates: { languages: Object.fromEntries(LOCALES.map((l) => [l, `/${l}/${path[doc]}`])) } } : {}
}
export async function LegalPage({ params, doc }: { params: Params; doc: LegalDoc }) {
  const { locale, text } = await read(params, doc)
  if (!text) notFound()
  return <><header className="page top"><Link href={`/${locale}`} className="brand">{runtimeConfig().brand.name}</Link></header><main className="page"><article className="legal"><LegalBody text={text} /></article></main></>
}
