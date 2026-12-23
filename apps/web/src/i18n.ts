import { cookies, headers } from 'next/headers'
import { getRequestConfig } from 'next-intl/server'
import { LOCALES, type Locale } from '@app/shared/dist/constants'

export const isLocale = (v: unknown): v is Locale => LOCALES.includes(v as Locale)
/** Saved choice first, then the browser's list. Ukrainian readers with a Russian browser get Ukrainian. */
export async function detectLocale(fallback: Locale = 'en'): Promise<Locale> {
  const saved = (await cookies()).get('locale')?.value
  if (isLocale(saved)) return saved
  for (const part of ((await headers()).get('accept-language') ?? '').split(',')) {
    const code = part.trim().slice(0, 2).toLowerCase()
    if (isLocale(code)) return code
    if (code === 'ru' || code === 'be') return 'uk'
  }
  return fallback
}
export default getRequestConfig(async ({ locale, requestLocale }) => {
  const segment = locale ?? (await requestLocale)
  const l = isLocale(segment) ? segment : await detectLocale()
  return { locale: l, messages: (await import(`../messages/${l}.json`)).default, timeZone: 'UTC' }
})
