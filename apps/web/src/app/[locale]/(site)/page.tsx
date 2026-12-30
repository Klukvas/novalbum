import { getTranslations } from 'next-intl/server'
import type { Metadata } from 'next'
import type { Locale } from '@app/shared/dist/constants'
import { isLocale } from '@/i18n'
import { runtimeConfig } from '@/lib/server'
import { JsonLd, organization, pageMeta, site } from '@/lib/seo'
import type { PlanRow } from '@/studio/types'
import { End } from './_landing/end'
import { Faces } from './_landing/faces'
import { facts, type Facts, type T } from './_landing/facts'
import { Faq } from './_landing/faq'
import { Hero } from './_landing/hero'
import { Hosts } from './_landing/hosts'
import { How } from './_landing/how'
import { Inside } from './_landing/inside'
import { Motion } from './_landing/motion'
import { Photographers } from './_landing/photographers'
import { Pricing } from './_landing/pricing'
import { Trust } from './_landing/trust'
import { SiteFoot, SiteHead } from './frame'

type P = { params: Promise<{ locale: string }> }
export async function generateMetadata({ params }: P): Promise<Metadata> {
  const { locale } = await params, t = await getTranslations({ locale: locale as Locale, namespace: 'landing' })
  return pageMeta({ locale, path: '', title: t('metaTitle'), description: t('description') })
}

function structuredData(t: T, f: Facts, trialName: string) {
  const { brand } = runtimeConfig(), offer = (name: string, cents: number, currency: string) => ({ '@type': 'Offer', name, price: cents / 100, priceCurrency: currency })
  const planName = (p: PlanRow) => (p.id === 'trial' ? trialName : p.name)
  // While the API is away there is nothing to offer, and an empty `offers` list is invalid structured data.
  const offers = [...f.plans.map((p) => offer(planName(p), p.priceMonth, p.currency)), ...(f.pass ? [offer(t('plans.once'), f.pass.cents, f.pass.currency)] : [])]
  return [organization(), { '@type': 'WebSite', url: site(), name: brand.name, publisher: { '@id': `${site()}/#org` } }, {
    '@type': 'WebApplication', name: brand.name, url: `${site()}/${f.locale}`, description: t('description'), inLanguage: f.locale, applicationCategory: 'MultimediaApplication', operatingSystem: 'Any',
    ...(offers.length ? { offers } : {}),
  }]
}

export default async function Landing({ params }: P) {
  const segment = (await params).locale
  // The layout redirects a locale-less address; rendering the landing for it meanwhile would only log a missing card.
  if (!isLocale(segment)) return null
  const locale: Locale = segment, t = await getTranslations({ locale, namespace: 'landing' }), tc = await getTranslations({ locale, namespace: 'common' }), f = await facts(locale)
  const sections = { t, f }
  return <div className="ld page">
    <JsonLd data={structuredData(t, f, tc('trial'))} />
    <SiteHead locale={locale} home />
    <main>
      <Hero {...sections} />
      <How {...sections} />
      <Inside {...sections} />
      <Faces {...sections} />
      <Photographers {...sections} />
      <Hosts {...sections} />
      <Trust {...sections} />
      <Pricing {...sections} />
      <Faq {...sections} />
      <End {...sections} />
    </main>
    <SiteFoot locale={locale} />
    <Motion />
  </div>
}
