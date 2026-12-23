import '../../base.css'
import '@/guest/guest.css'
import '@/profile/profile.css'
import type { ReactNode } from 'react'
import { detectLocale } from '@/i18n'
import { readProfile } from '@/profile/data'
import { Shell } from '@/ui/shell'

/** One language and one look for everybody: the studio's own. */
export default async function Layout({ children, params }: { children: ReactNode; params: Promise<{ slug: string }> }) {
  const { data: p } = await readProfile((await params).slug)
  return <Shell locale={p?.locale ?? (await detectLocale())} ns={['guest', 'profile']} theme={p?.studio.theme} font={p?.studio.fontPair} accent={p?.studio.accent}>{children}</Shell>
}
