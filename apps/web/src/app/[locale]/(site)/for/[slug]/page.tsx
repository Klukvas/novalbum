import { notFound } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { doc } from '@/lib/content'
import { crumbs, JsonLd, pageMeta } from '@/lib/seo'
import { Article } from '../../frame'

type P = { params: Promise<{ locale: string; slug: string }> }
export async function generateMetadata({ params }: P) { const { locale, slug } = await params, d = await doc(locale, 'page', slug); return d ? pageMeta({ locale, path: `/for/${slug}`, title: d.title, description: d.description, image: d.image }) : {} }
export default async function For({ params }: P) {
  const { locale, slug } = await params, d = await doc(locale, 'page', slug)
  if (!d) notFound()
  const t = await getTranslations({ locale: locale as 'uk', namespace: 'landing' }), path = `/for/${slug}`
  return <><JsonLd data={crumbs(locale, [[t('home'), ''], [d.title, path]])} /><Article locale={locale} doc={d} path={path} /></>
}
