import { NextIntlClientProvider } from 'next-intl'
import { headers } from 'next/headers'
import { preload } from 'react-dom'
import type { ReactNode } from 'react'
import { NIGHT, PAPER, safeAccent } from '@app/shared/dist/color'
import type { FontPair, Locale } from '@app/shared/dist/constants'
import type messages from '../../messages/en.json'
import { runtimeConfig } from '@/lib/server'
import { ConfigProvider } from '@/lib/config'
import { ToastProvider } from './controls'

type Ns = keyof typeof messages
const DISPLAY: Record<FontPair, string> = { journal: 'Spectral-200', classic: 'EBGaramond-400', modern: 'NotoSerifDisplay-300', soft: 'Lora-400' }
const UI: Record<FontPair, string> = { journal: 'Commissioner-400', classic: 'GolosText-400', modern: 'Onest-400', soft: 'Onest-400' }

export function accentCss(hex: string | null) {
  if (!hex) return ''
  const a = safeAccent(hex, PAPER), b = safeAccent(hex, NIGHT)
  return `:root{--accent:${a.accent};--on-accent:${a.onAccent}}[data-theme=dark]{--accent:${b.accent};--on-accent:${b.onAccent}}`
}
/** The html document. Only the dictionaries a page needs travel to the browser. */
export async function Shell({ locale, ns, theme = 'light', font = 'journal', accent = null, children }: { locale: Locale; ns: Ns[]; theme?: 'light' | 'dark'; font?: FontPair; accent?: string | null; children: ReactNode }) {
  const all = (await import(`../../messages/${locale}.json`)).default as typeof messages
  const script = locale === 'uk' ? 'cyrillic' : 'latin', nonce = (await headers()).get('x-nonce') ?? undefined
  for (const f of [DISPLAY[font], UI[font]]) preload(`/fonts/${f}-${script}.woff2`, { as: 'font', type: 'font/woff2', crossOrigin: 'anonymous' })
  const css = accentCss(accent), config = runtimeConfig()
  return (
    <html lang={locale} data-theme={theme} data-font={font} suppressHydrationWarning>
      <head>
        <link rel="preconnect" href={new URL(config.media).origin} />
        <meta name="theme-color" content={theme === 'dark' ? NIGHT : PAPER} />
        {css && <style nonce={nonce} dangerouslySetInnerHTML={{ __html: css }} />}
      </head>
      <body>
        <NextIntlClientProvider locale={locale} messages={Object.fromEntries((['common', 'errors', ...ns] as Ns[]).map((n) => [n, all[n]])) as never} timeZone="UTC">
          <ConfigProvider value={config}><ToastProvider>{children}</ToastProvider></ConfigProvider>
        </NextIntlClientProvider>
      </body>
    </html>
  )
}
