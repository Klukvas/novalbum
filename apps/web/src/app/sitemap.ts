import type { MetadataRoute } from 'next'
import { LOCALES } from '@app/shared/dist/constants'
import { docs } from '@/lib/content'
import { languages, site } from '@/lib/seo'

export const dynamic = 'force-dynamic'
/** Public pages only. Albums are secret and never appear here. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const all = await docs('en'), newest = all.map((d) => d.updated).sort().at(-1)
  const paths: [path: string, updated?: string][] = [['', newest], ['/blog', newest], ...all.map((d): [string, string] => [`/${d.kind === 'page' ? 'for' : 'blog'}/${d.slug}`, d.updated]), ...(process.env.LEGAL_PUBLISHED === 'true' ? (['/terms', '/privacy', '/dpa'] as const).map((p): [string] => [p]) : [])]
  return paths.flatMap(([path, lastModified]) => LOCALES.map((l) => ({ url: `${site()}/${l}${path}`, ...(lastModified ? { lastModified } : {}), alternates: { languages: languages(path) } })))
}
