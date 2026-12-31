import '../base.css'
import '@/studio/studio.css'
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import type { ReactNode } from 'react'
import { detectLocale, isLocale } from '@/i18n'
import { localeRedirect } from '@/lib/path-locale'
import { site } from '@/lib/seo'
import { runtimeConfig } from '@/lib/server'
import { Visits } from '@/lib/visits'
import { BRAND_ACCENT } from '@app/shared/dist/color'
import { Shell } from '@/ui/shell'

/** Proof of ownership for Google Search Console and Bing Webmaster Tools. */
const google = () => process.env.GOOGLE_SITE_VERIFICATION, bing = () => process.env.BING_SITE_VERIFICATION
export const generateMetadata = () => ({ title: runtimeConfig().brand.name, metadataBase: new URL(site()), verification: { ...(google() ? { google: google() } : {}), ...(bing() ? { other: { 'msvalidate.01': bing()! } } : {}) } })
export default async function Layout({ children, params }: { children: ReactNode; params: Promise<{ locale: string }> }) {
  const { locale } = await params
  const h = await headers()
  // A locale-less address (/no-such-page) lands here; under a real locale it reaches the localized 404 with its status.
  // notFound() here would show Next's bare page: the root layout has no boundary above it.
  if (!isLocale(locale)) redirect(localeRedirect(h.get('x-path'), locale, await detectLocale()))
  // Set by proxy.ts only while visit counting is switched on; without it the page is exactly as before.
  const visits = h.get('x-visits')
  return <Shell locale={locale} ns={['auth', 'notice']} accent={BRAND_ACCENT}>{visits ? <>{children}<Visits project={visits} nonce={h.get('x-nonce') ?? undefined} /></> : children}</Shell>
}
