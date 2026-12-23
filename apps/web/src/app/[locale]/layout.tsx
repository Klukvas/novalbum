import '../base.css'
import '@/studio/studio.css'
import { notFound } from 'next/navigation'
import type { ReactNode } from 'react'
import { isLocale } from '@/i18n'
import { runtimeConfig } from '@/lib/server'
import { Shell } from '@/ui/shell'

export const generateMetadata = () => ({ title: runtimeConfig().brand.name })
export default async function Layout({ children, params }: { children: ReactNode; params: Promise<{ locale: string }> }) {
  const { locale } = await params
  if (!isLocale(locale)) notFound()
  return <Shell locale={locale} ns={['auth', 'notice']}>{children}</Shell>
}
