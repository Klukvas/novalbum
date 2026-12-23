import '../../base.css'
import '@/guest/guest.css'
import { cookies } from 'next/headers'
import type { ReactNode } from 'react'
import type { AlbumPublic } from '@app/shared'
import { detectLocale } from '@/i18n'
import { load } from '@/lib/server'
import { Shell } from '@/ui/shell'

export default async function Layout({ children, params }: { children: ReactNode; params: Promise<{ token: string }> }) {
  const { token } = await params, { data } = await load<AlbumPublic>(`/g/${encodeURIComponent(token)}`), locale = await detectLocale(data?.locale), saved = (await cookies()).get('theme')?.value
  return <Shell locale={locale} ns={['guest']} theme={saved === 'dark' || saved === 'light' ? saved : data?.studio.theme} font={data?.studio.fontPair} accent={data?.studio.accent}>{children}</Shell>
}
