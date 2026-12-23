import '../../base.css'
import type { ReactNode } from 'react'
import { detectLocale } from '@/i18n'
import { runtimeConfig } from '@/lib/server'
import { Shell } from '@/ui/shell'
export const generateMetadata = () => ({ title: runtimeConfig().brand.name, robots: { index: false } })
export default async function Layout({ children }: { children: ReactNode }) { return <Shell locale={await detectLocale()} ns={['live']} theme="dark">{children}</Shell> }
