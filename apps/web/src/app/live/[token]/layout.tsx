import '../../base.css'
import type { ReactNode } from 'react'
import { detectLocale } from '@/i18n'
import { Shell } from '@/ui/shell'
export const metadata = { robots: { index: false } }
export default async function Layout({ children }: { children: ReactNode }) { return <Shell locale={await detectLocale()} ns={['live']} theme="dark">{children}</Shell> }
