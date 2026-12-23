import 'server-only'
import type { Metadata } from 'next'
import { LOCALES } from '@app/shared/dist/constants'
import { runtimeConfig } from './server'

/** Search engines get the main address even when a page is opened on a studio's own domain. */
export const site = () => (process.env.APP_URL ?? 'http://localhost:3000').replace(/\/$/, '')
export const languages = (path: string) => ({ ...Object.fromEntries(LOCALES.map((l) => [l, `${site()}/${l}${path}`])), 'x-default': `${site()}/en${path}` })
const OG = { uk: 'uk_UA', pl: 'pl_PL', en: 'en_US' } as Record<string, string>
export function pageMeta({ locale, path, title, description, image = 'table', article }: { locale: string; path: string; title: string; description?: string; image?: string; article?: { date: string; updated: string } }): Metadata {
  const { brand } = runtimeConfig(), url = `${site()}/${locale}${path}`, images = [{ url: `${site()}/demo/${image}.jpg`, width: 1216, height: 832 }]
  return {
    title: `${title} · ${brand.name}`, description, alternates: { canonical: url, languages: languages(path) }, twitter: { card: 'summary_large_image' },
    openGraph: { title, description, url, siteName: brand.name, locale: OG[locale], images, ...(article ? { type: 'article', publishedTime: article.date, modifiedTime: article.updated } : { type: 'website' }) },
  }
}
/** Facts for search engines. `<` is escaped so a text can never close the tag. */
export const JsonLd = ({ data }: { data: object | object[] }) => <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify({ '@context': 'https://schema.org', '@graph': [data].flat() }).replace(/</g, '\\u003c') }} />
export const organization = () => { const { brand } = runtimeConfig(); return { '@type': 'Organization', '@id': `${site()}/#org`, name: brand.name, url: site(), logo: `${site()}/icon.svg`, email: brand.supportEmail } }
export const crumbs = (locale: string, list: [name: string, path: string][]) => ({ '@type': 'BreadcrumbList', itemListElement: list.map(([name, path], i) => ({ '@type': 'ListItem', position: i + 1, name, item: `${site()}/${locale}${path}` })) })
