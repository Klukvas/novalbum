import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { isLocale } from '@/i18n'
import { type LegalDoc, legalText } from '@/lib/legal'
import { Prose } from '@/lib/prose'
import { pageMeta } from '@/lib/seo'
import { runtimeConfig } from '@/lib/server'

type Params = Promise<{ locale: string }>
const path: Record<LegalDoc, string> = { terms: 'terms', 'privacy-policy': 'privacy', dpa: 'dpa' }
const read = async (params: Params, doc: LegalDoc) => { const { locale } = await params; return { locale, text: isLocale(locale) ? await legalText(locale, doc) : null } }
export async function legalMeta(params: Params, doc: LegalDoc): Promise<Metadata> {
  const { locale, text } = await read(params, doc)
  return text ? pageMeta({ locale, path: `/${path[doc]}`, title: text.slice(2, text.indexOf('\n')) }) : {}
}
export async function LegalPage({ params, doc }: { params: Params; doc: LegalDoc }) {
  const { locale, text } = await read(params, doc)
  if (!text) notFound()
  return <><header className="page top"><Link href={`/${locale}`} className="brand">{runtimeConfig().brand.name}</Link></header><main className="page"><article className="prose"><Prose text={text} /></article></main></>
}
