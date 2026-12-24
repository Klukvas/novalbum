import 'server-only'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { cache } from 'react'
import { LOCALES } from '@app/shared/dist/constants'

/** `start: event` in a page's frontmatter sends its closing button to the event sign-up (`/register?for=event`). */
export interface Doc { slug: string; kind: 'page' | 'post'; title: string; description: string; date: string; updated: string; image: string; minutes: number; text: string; start: 'event' | null }
// Both `next start` and the image run from apps/web, two levels below `content`.
const root = () => join(process.cwd(), '../../content')
const read = async (slug: string, locale: string): Promise<Doc> => {
  const [, head, text] = /^---\n([\s\S]+?)\n---\n([\s\S]+)$/.exec(await readFile(join(root(), slug, `${locale}.md`), 'utf8'))!, f = Object.fromEntries(head!.split('\n').map((l) => [l.slice(0, l.indexOf(':')), l.slice(l.indexOf(':') + 1).trim()]))
  return { slug, kind: f.kind as Doc['kind'], title: f.title!, description: f.description!, date: f.date!, updated: f.updated ?? f.date!, image: f.image!, minutes: Math.max(1, Math.round(text!.split(/\s+/).length / 180)), text: text!, start: f.start === 'event' ? 'event' : null }
}
/** Pages first come from disk once, then from memory: the texts change only with a release. */
const kept = new Map<string, Promise<Doc[]>>()
export const docs = cache((locale: string) => {
  if (!LOCALES.includes(locale as 'uk')) return Promise.resolve([])
  if (!kept.has(locale) || process.env.NODE_ENV === 'development') { const all = readdir(root()).then((d) => Promise.all(d.sort().map((s) => read(s, locale)))); all.catch(() => kept.delete(locale)); kept.set(locale, all) }
  return kept.get(locale)!
})
export const posts = async (locale: string) => (await docs(locale)).filter((d) => d.kind === 'post').sort((a, b) => b.date.localeCompare(a.date) || a.slug.localeCompare(b.slug))
export const doc = async (locale: string, kind: Doc['kind'], slug: string) => (await docs(locale)).find((d) => d.kind === kind && d.slug === slug)
