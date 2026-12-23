import { notFound } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { doc, posts } from '@/lib/content'
import { crumbs, JsonLd, organization, pageMeta, site } from '@/lib/seo'
import { Article, Cards } from '../../frame'

type P = { params: Promise<{ locale: string; slug: string }> }
export async function generateMetadata({ params }: P) { const { locale, slug } = await params, d = await doc(locale, 'post', slug); return d ? pageMeta({ locale, path: `/blog/${slug}`, title: d.title, description: d.description, image: d.image, article: d }) : {} }
export default async function Post({ params }: P) {
  const { locale, slug } = await params, d = await doc(locale, 'post', slug)
  if (!d) notFound()
  const t = await getTranslations({ locale: locale as 'uk', namespace: 'landing' }), path = `/blog/${slug}`, url = `${site()}/${locale}${path}`, more = (await posts(locale)).filter((p) => p.slug !== slug).slice(0, 2)
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(d.updated))
  return <><JsonLd data={[{ '@type': 'BlogPosting', headline: d.title, description: d.description, inLanguage: locale, datePublished: d.date, dateModified: d.updated, image: `${site()}/demo/${d.image}.jpg`, mainEntityOfPage: url, author: { '@id': `${site()}/#org` }, publisher: { '@id': `${site()}/#org` } }, organization(), crumbs(locale, [[t('home'), ''], [t('blog'), '/blog'], [d.title, path]])]} />
    <Article locale={locale} doc={d} path={path} meta={<><time dateTime={d.updated}>{date}</time>, {t('minutes', { n: d.minutes })}</>}><section style={{ paddingBlockStart: 40 }}><h2 className="d-m" style={{ marginBottom: 16 }}>{t('more')}</h2><Cards locale={locale} list={more} as="h3" /></section></Article></>
}
