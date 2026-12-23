import '../base.css'
import '@/studio/studio.css'
import { notFound } from 'next/navigation'
import type { ReactNode } from 'react'
import { isLocale } from '@/i18n'
import { site } from '@/lib/seo'
import { runtimeConfig } from '@/lib/server'
import { Shell } from '@/ui/shell'

/** Proof of ownership for Google Search Console and Bing Webmaster Tools. */
const google = () => process.env.GOOGLE_SITE_VERIFICATION, bing = () => process.env.BING_SITE_VERIFICATION
export const generateMetadata = () => ({ title: runtimeConfig().brand.name, metadataBase: new URL(site()), verification: { ...(google() ? { google: google() } : {}), ...(bing() ? { other: { 'msvalidate.01': bing()! } } : {}) } })
export default async function Layout({ children, params }: { children: ReactNode; params: Promise<{ locale: string }> }) {
  const { locale } = await params
  if (!isLocale(locale)) notFound()
  return <Shell locale={locale} ns={['auth', 'notice']}>{children}</Shell>
}
