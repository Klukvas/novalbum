import './base.css'
import '@/studio/studio.css'
import type { Metadata } from 'next'
import { headers } from 'next/headers'
import { BRAND_ACCENT } from '@app/shared/dist/color'
import { LOCALES } from '@app/shared/dist/constants'
import { detectLocale } from '@/i18n'
import { isAlbumPath, pathLocale } from '@/lib/path-locale'
import { runtimeConfig } from '@/lib/server'
import { Gone } from '@/ui/gone'
import { Shell } from '@/ui/shell'
import { SiteMissing } from './[locale]/(site)/missing'

export const generateMetadata = (): Metadata => ({ title: runtimeConfig().brand.name, robots: { index: false } })

/** Addresses no route matches. Album links keep the album wording; everything else gets the site's page. */
export default async function NotFound() {
  const path = (await headers()).get('x-path')
  if (isAlbumPath(path))
    return (
      <Shell locale={await detectLocale()} ns={[]}>
        <Gone />
      </Shell>
    )
  const locale = pathLocale(path, LOCALES) ?? (await detectLocale())
  return (
    <Shell locale={locale} ns={[]} accent={BRAND_ACCENT}>
      <SiteMissing locale={locale} />
    </Shell>
  )
}
