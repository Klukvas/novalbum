import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { preload } from 'react-dom'
import type { AlbumPublic, GalleryItem } from '@app/shared'
import { Album } from '@/guest/album'
import { Pin } from '@/guest/gate'
import { detectLocale } from '@/i18n'
import { imageUrl, srcSet } from '@/lib/images'
import { dayText, num, title } from '@/lib/format'
import { load, runtimeConfig } from '@/lib/server'
import { Names } from '@/ui/names'

type P = { params: Promise<{ token: string }>; searchParams: Promise<{ tab?: string; p?: string }> }
const read = async (p: P['params']) => load<AlbumPublic>(`/g/${encodeURIComponent((await p).token)}`)

export async function generateMetadata({ params }: P): Promise<Metadata> {
  const { data: a } = await read(params), robots = { index: false, follow: false }
  if (!a) return { title: runtimeConfig().brand.name, robots }
  const name = title(a, a.locale)
  return { title: name, description: a.studio.name, robots, openGraph: { title: name, description: a.studio.name, siteName: a.studio.name, images: a.cover ? [imageUrl(runtimeConfig().media, a.cover.k, 'g', 'jpg')] : [] } }
}
const Brand = ({ a }: { a: AlbumPublic }) => { const inner = a.studio.logo ? <img className="logo" src={a.studio.logo} alt={a.studio.name} height={28} /> : <span className="t-b">{a.studio.name}</span>; return a.studio.link ? <a href={a.studio.link} target="_blank" rel="noopener noreferrer" className="row" style={{ minHeight: 44, textDecoration: 'none' }}>{inner}</a> : inner }

export default async function Page({ params, searchParams }: P) {
  const { data: a, status } = await read(params), q = await searchParams, locale = await detectLocale(a?.locale), t = await getTranslations({ locale, namespace: 'guest' })
  if (!a) { if (status === 404) notFound(); throw new Error(`album ${status}`) }
  if (a.pinRequired) return <><header className="page top" style={{ alignItems: 'center' }}><Brand a={a} /></header><main className="page" style={{ paddingBlock: '40px 72px' }}><Names a={a.nameA} b={a.nameB} locale={locale} /><p className="mute num" style={{ margin: '14px 0 36px' }}>{dayText(a.eventDate, locale)}</p><Pin token={a.token} /></main></>
  const section = a.counts.photographer || !a.counts.guests ? 'photographer' as const : 'guests' as const, count = a.counts[section === 'photographer' ? 'photographer' : 'guests'], media = runtimeConfig().media
  const { data } = await load<{ items: GalleryItem[] }>(`/g/${encodeURIComponent(a.token)}/items?section=${section}&limit=48`), items = data?.items ?? []
  const sizes = '(min-width:1100px) 58vw, 85vw', c = a.cover
  if (c) preload(imageUrl(media, c.k, 'g', 'jpg'), { as: 'image', imageSrcSet: srcSet(media, c.k, c.r, ['g', 'l']), imageSizes: sizes, fetchPriority: 'high' })
  const hero = (
    <div className={`hero${c ? '' : ' bare'}`}>
      <div className="hero-names"><Names a={a.nameA} b={a.nameB} locale={locale} /><p className="mute num" style={{ marginTop: 14 }}>{dayText(a.eventDate, locale)}{count > 0 && <><br />{t('counts', { p: num(a.counts.photographer, locale), g: num(a.counts.guests, locale) })}</>}</p></div>
      {c && <div className="hero-photo" style={{ aspectRatio: String(c.r) }}><img src={imageUrl(media, c.k, 'g', 'jpg')} srcSet={srcSet(media, c.k, c.r, ['g', 'l'])} sizes={sizes} alt={t('altCover')} fetchPriority="high" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /></div>}
    </div>
  )
  return <Album album={a} first={{ section, items, full: items.length >= count }} hero={hero} brand={<Brand a={a} />} tab={q.tab} photo={q.p && /^[0-9a-f-]{36}$/i.test(q.p) ? q.p : undefined} />
}
