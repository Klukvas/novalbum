import { headers } from 'next/headers'
import { LOCALES } from '@app/shared/dist/constants'
import { detectLocale } from '@/i18n'
import { pathLocale } from '@/lib/path-locale'
import { SiteMissing } from './(site)/missing'

/** notFound() from a page under a valid locale: blog, pages for visitors, legal texts, the studio. */
export default async function NotFound() {
  const locale = pathLocale((await headers()).get('x-path'), LOCALES) ?? (await detectLocale())
  return <SiteMissing locale={locale} />
}
