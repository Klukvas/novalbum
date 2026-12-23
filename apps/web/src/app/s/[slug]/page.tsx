import type { Metadata } from 'next'
import { headers } from 'next/headers'
import { notFound } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { preload } from 'react-dom'
import type { ProfilePublic } from '@app/shared'
import { imageUrl, srcSet } from '@/lib/images'
import { runtimeConfig } from '@/lib/server'
import { readProfile } from '@/profile/data'
import { Profile } from '@/profile/view'
import { Names } from '@/ui/names'

type P = { params: Promise<{ slug: string }> }
const OG = { uk: 'uk_UA', pl: 'pl_PL', en: 'en_GB' }
const words = async (p: ProfilePublic) => { const t = await getTranslations({ locale: p.locale, namespace: 'profile' }), name = p.studio.name, city = p.city ?? ''; return { title: t(city ? 'metaCity' : 'meta', { name, city }), description: p.studio.about ?? t(city ? 'aboutCity' : 'about', { name, city }) } }

export async function generateMetadata({ params }: P): Promise<Metadata> {
  const { data: p } = await readProfile((await params).slug)
  if (!p) return { title: runtimeConfig().brand.name, robots: { index: false, follow: false } }
  const { title, description } = await words(p), c = p.photos[0], big = c && { url: imageUrl(runtimeConfig().media, c.k, 'g', 'jpg'), width: Math.round(c.r >= 1 ? 1080 : 1080 * c.r), height: Math.round(c.r >= 1 ? 1080 / c.r : 1080), alt: title }
  return {
    title, description, alternates: p.url && !p.preview ? { canonical: p.url } : undefined, robots: p.index ? { index: true, follow: true, 'max-image-preview': 'large' } : { index: false, follow: !p.preview },
    openGraph: { type: 'website', title, description, siteName: p.studio.name, locale: OG[p.locale], url: p.url ?? undefined, images: big ? [big] : [] }, twitter: { card: big ? 'summary_large_image' : 'summary' },
  }
}
/** Only what the photographer filled in. No ratings, prices or hours that nobody gave us. */
function facts(p: ProfilePublic, description: string, media: string) {
  const image = p.photos.slice(0, 6).map((x) => imageUrl(media, x.k, 'l', 'jpg'))
  return { '@context': 'https://schema.org', '@type': 'ProfessionalService', '@id': p.url, url: p.url, name: p.studio.name, description, ...(image.length && { image }), ...(p.studio.logo && { logo: p.studio.logo }), ...(p.city && { address: { '@type': 'PostalAddress', addressLocality: p.city } }), ...(p.studio.link && { sameAs: [p.studio.link] }) }
}

export default async function Page({ params }: P) {
  const { data: p, status } = await readProfile((await params).slug)
  if (!p) { if (status === 404 || status === 401) notFound(); throw new Error(`profile ${status}`) }
  const { media } = runtimeConfig(), t = await getTranslations({ locale: p.locale, namespace: 'profile' }), c = p.photos[0], sizes = '(min-width:1100px) 58vw, 85vw', nonce = (await headers()).get('x-nonce') ?? undefined
  if (c) preload(imageUrl(media, c.k, 'g', 'jpg'), { as: 'image', imageSrcSet: srcSet(media, c.k, c.r, ['g', 'l']), imageSizes: sizes, fetchPriority: 'high' })
  return <>
    {!p.preview && <script type="application/ld+json" nonce={nonce} dangerouslySetInnerHTML={{ __html: JSON.stringify(facts(p, (await words(p)).description, media)).replace(/</g, '\\u003c') }} />}
    <Profile p={p} title={<><p className="mute">{p.city ? t('roleCity', { city: p.city }) : t('role')}</p><Names a={p.studio.name} b={null} locale={p.locale} /></>} />
  </>
}
