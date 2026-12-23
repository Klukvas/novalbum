import Link from 'next/link'
import { getTranslations } from 'next-intl/server'
import type { ReactNode } from 'react'
import { LOCALES } from '@app/shared/dist/constants'
import type { Doc } from '@/lib/content'
import { Prose } from '@/lib/prose'
import { runtimeConfig } from '@/lib/server'

const NAMES = { uk: 'Українська', pl: 'Polski', en: 'English' }
/** `path` keeps the reader on the same page when the language changes. */
export async function SiteHead({ locale, path = '', home }: { locale: string; path?: string; home?: boolean }) {
  const t = await getTranslations({ locale: locale as 'uk', namespace: 'landing' }), ta = await getTranslations({ locale: locale as 'uk', namespace: 'auth' }), { brand, demo } = runtimeConfig()
  return <header className="top">{home ? <span className="brand">{brand.name}</span> : <Link className="brand" href={`/${locale}`}>{brand.name}</Link>}<nav className="ld-nav">{demo && <a className="opt" href={`/a/${demo}`}>{t('demoNav')}</a>}<a className="opt" href={home ? '#prices' : `/${locale}#prices`}>{t('prices')}</a><Link className="opt" href={`/${locale}/blog`}>{t('blog')}</Link>{LOCALES.filter((l) => l !== locale).map((l) => <Link key={l} href={`/${l}${path}`} className="opt mute" hrefLang={l} lang={l}>{NAMES[l]}</Link>)}<Link className="btn quiet" href={`/${locale}/login`}>{ta('signIn')}</Link></nav></header>
}
export async function SiteFoot({ locale, path = '' }: { locale: string; path?: string }) {
  const t = await getTranslations({ locale: locale as 'uk', namespace: 'landing' }), tn = await getTranslations({ locale: locale as 'uk', namespace: 'guest' }), { brand, legal } = runtimeConfig(), a = (href: string, text: string) => <Link className="link" href={`/${locale}${href}`}>{text}</Link>
  return <footer className="foot"><span>{brand.legalEntity}</span>{a('/for/weddings', t('forWeddings'))}{a('/for/photographers', t('forPhotographers'))}{a('/blog', t('blog'))}<a className="link" href={`mailto:${brand.supportEmail}`}>{t('contact')}</a>{a('/notice', tn('legal'))}{legal && <>{a('/terms', t('terms'))}{a('/privacy', t('privacy'))}</>}{LOCALES.map((l) => <Link key={l} className="link" href={`/${l}${path}`} hrefLang={l} lang={l}>{NAMES[l]}</Link>)}</footer>
}
export const Cards = ({ locale, list, as: H = 'h2' }: { locale: string; list: Doc[]; as?: 'h2' | 'h3' }) => <ul className="posts">{list.map((p) => <li key={p.slug}><Link href={`/${locale}/blog/${p.slug}`}><div className="pic"><img src={`/demo/${p.image}-640.webp`} srcSet={`/demo/${p.image}-640.webp 640w, /demo/${p.image}-1200.webp 1200w`} sizes="(min-width:768px) 45vw, 100vw" alt="" width={1216} height={832} loading="lazy" /></div><H>{p.title}</H><p className="mute">{p.description}</p></Link></li>)}</ul>
/** An article or a page for one kind of visitor: heading, picture, text, one way forward. */
export async function Article({ locale, doc, path, meta, children }: { locale: string; doc: Doc; path: string; meta?: ReactNode; children?: ReactNode }) {
  const t = await getTranslations({ locale: locale as 'uk', namespace: 'landing' }), { demo } = runtimeConfig()
  return <div className="page post"><SiteHead locale={locale} path={path} /><main><article><header className="post-h"><h1>{doc.title}</h1>{meta && <p className="mute t-s">{meta}</p>}</header>
    <img className="post-pic" src={`/demo/${doc.image}-1200.webp`} srcSet={`/demo/${doc.image}-640.webp 640w, /demo/${doc.image}-1200.webp 1200w`} sizes="(min-width:1100px) calc(100vw - 112px), 100vw" alt="" width={1216} height={832} fetchPriority="high" />
    <div className="prose"><Prose text={doc.text} /></div></article>
    <aside className="end"><p className="d-m">{t('tryTitle')}</p><p className="t-l mute">{t('tryText')}</p><div className="row wrap" style={{ gap: 12 }}><Link className="btn" href={`/${locale}/register`}>{t('start')}</Link>{demo && <a className="btn quiet" href={`/a/${demo}`}>{t('demo')}</a>}</div></aside>{children}</main><SiteFoot locale={locale} path={path} /></div>
}
