import { NextIntlClientProvider } from 'next-intl'
import { redirect } from 'next/navigation'
import type { ReactNode } from 'react'
import type { Locale } from '@app/shared/dist/constants'
import type messages from '../../../../messages/en.json'
import { load } from '@/lib/server'
import { StudioShell } from '@/studio/shell'
import type { Me } from '@/studio/types'
export const metadata = { robots: { index: false } }
export default async function Layout({ children, params }: { children: ReactNode; params: Promise<{ locale: string }> }) {
  const { locale } = await params, { data: me, status } = await load<Me>('/auth/me')
  if (!me) { if (status === 401) redirect(`/${locale}/login`); throw new Error(`me ${status}`) }
  const all = (await import(`../../../../messages/${locale}.json`)).default as typeof messages, { common, errors, studio, auth, guest } = all
  return <NextIntlClientProvider locale={locale as Locale} messages={{ common, errors, studio, auth, guest } as never}><StudioShell me={me}>{children}</StudioShell></NextIntlClientProvider>
}
