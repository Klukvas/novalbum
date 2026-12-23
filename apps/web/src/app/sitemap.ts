import type { MetadataRoute } from 'next'
import { LOCALES } from '@app/shared/dist/constants'
import { docs } from '@/lib/content'
import { languages, site } from '@/lib/seo'

export const dynamic = 'force-dynamic'
/** Studios that opened their page. The rest of the map stands even when the API does not answer. */
async function profiles() {
  const list: { slug: string; updatedAt: string }[] = []
  try { for (let page: number | null = 1; page && page <= 40;) { const r: { items: typeof list; next: number | null } = await (await fetch(`${process.env.API_URL ?? 'http://127.0.0.1:4000'}/api/profiles?page=${page}`, { cache: 'no-store', signal: AbortSignal.timeout(5000) })).json(); list.push(...r.items); page = r.next } } catch { /* asked again on the next visit */ }
  return list
}
/** Public pages only. Albums are secret and never appear here. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const all = await docs('en'), newest = all.map((d) => d.updated).sort().at(-1)
  const paths: [path: string, updated?: string][] = [['', newest], ['/blog', newest], ...all.map((d): [string, string] => [`/${d.kind === 'page' ? 'for' : 'blog'}/${d.slug}`, d.updated]), ...(process.env.LEGAL_PUBLISHED === 'true' ? (['/terms', '/privacy', '/dpa'] as const).map((p): [string] => [p]) : [])]
  return [...paths.flatMap(([path, lastModified]) => LOCALES.map((l) => ({ url: `${site()}/${l}${path}`, ...(lastModified ? { lastModified } : {}), alternates: { languages: languages(path) } }))), ...(await profiles()).map((p) => ({ url: `${site()}/s/${p.slug}`, lastModified: p.updatedAt }))]
}
