import { getTranslations } from 'next-intl/server'
import { posts } from '@/lib/content'
import { crumbs, JsonLd, pageMeta } from '@/lib/seo'
import { Cards, SiteFoot, SiteHead } from '../frame'

type P = { params: Promise<{ locale: string }> }
export async function generateMetadata({ params }: P) { const { locale } = await params, t = await getTranslations({ locale: locale as 'uk', namespace: 'landing' }); return pageMeta({ locale, path: '/blog', title: t('blogTitle'), description: t('blogText') }) }
export default async function Blog({ params }: P) {
  const { locale } = await params, t = await getTranslations({ locale: locale as 'uk', namespace: 'landing' })
  return <div className="page post"><JsonLd data={crumbs(locale, [[t('home'), ''], [t('blog'), '/blog']])} /><SiteHead locale={locale} path="/blog" /><main><header className="post-h"><h1>{t('blogTitle')}</h1><p className="t-l mute measure">{t('blogText')}</p></header><Cards locale={locale} list={await posts(locale)} /></main><SiteFoot locale={locale} path="/blog" /></div>
}
