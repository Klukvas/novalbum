import { headers } from 'next/headers'
import Link from 'next/link'
import { getTranslations } from 'next-intl/server'
import type { ReactNode } from 'react'
import { LOCALES, type Locale } from '@app/shared/dist/constants'
import { cookieNote } from '@app/shared/dist/visits'
import type { Doc } from '@/lib/content'
import { Pic } from '@/lib/pic'
import { Prose } from '@/lib/prose'
import { runtimeConfig } from '@/lib/server'
import { AuthWindow } from './auth-window'
import { CookieNote } from './cookie-note'
import { LangLink, LanguageMenu } from './lang'
import { SiteMenu, type SiteLink } from './menu'

/** The way around the public site. Section links carry the locale, so they work from every page. */
export async function SiteHead({ locale, path = '', home }: { locale: string; path?: string; home?: boolean }) {
  const l = locale as Locale,
    t = await getTranslations({ locale: l, namespace: 'landing' }),
    ta = await getTranslations({ locale: l, namespace: 'auth' }),
    tc = await getTranslations({ locale: l, namespace: 'common' }),
    { brand } = runtimeConfig()
  const links: SiteLink[] = [
    { href: `/${l}#how`, text: t('nav.how') },
    { href: `/${l}#photographers`, text: t('nav.photographers') },
    { href: `/${l}#events`, text: t('nav.events') },
    { href: `/${l}#prices`, text: t('prices') },
    { href: `/${l}/blog`, text: t('blog') },
  ]
  const signIn = { href: `/${l}/login`, text: ta('signIn') },
    start = { href: `/${l}/register`, text: t('start') }
  return (
    <>
      <a className="skip" href="#main">
        {tc('skip')}
      </a>
      <header className="site-head">
        {home ? (
          <span className="brand">{brand.name}</span>
        ) : (
          <Link className="brand" href={`/${l}`}>
            {brand.name}
          </Link>
        )}
        <nav className="site-nav">
          {links.map((x) => (
            <a key={x.href} href={x.href}>
              {x.text}
            </a>
          ))}
        </nav>
        <LanguageMenu locale={l} path={path} label={tc('language')} />
        <Link className="site-signin" href={signIn.href}>
          {signIn.text}
        </Link>
        <Link className="btn site-start" href={start.href}>
          {start.text}
        </Link>
        <SiteMenu label={t('nav.menu')} links={links} signIn={signIn} start={start} />
      </header>
      <AuthWindow locale={l} />
      {/* Skip target for every public page, whatever its own markup; the page content starts right after it. */}
      <div id="main" className="site-skip-to" tabIndex={-1} />
    </>
  )
}
export async function SiteFoot({ locale, path = '' }: { locale: string; path?: string }) {
  const l = locale as Locale,
    t = await getTranslations({ locale: l, namespace: 'landing' }),
    tn = await getTranslations({ locale: l, namespace: 'guest' }),
    { brand, legal } = runtimeConfig(),
    // proxy.ts sets x-visits only while counting is on for this visitor, so the bar never mentions a counter that does not run.
    note = cookieNote((await headers()).get('x-visits') !== null),
    a = (href: string, text: string) => (
      <Link className="link" href={`/${l}${href}`}>
        {text}
      </Link>
    )
  return (
    <footer className="foot" id="site-menu">
      <span>{brand.legalEntity}</span>
      {a('/for/photographers', t('forPhotographers'))}
      {a('/for/events', t('forEvents'))}
      {a('/for/corporate', t('forCorporate'))}
      {a('/for/weddings', t('forWeddings'))}
      {a('/blog', t('blog'))}
      <a className="link" href={`mailto:${brand.supportEmail}`}>
        {t('contact')}
      </a>
      {a('/notice', tn('legal'))}
      {legal && (
        <>
          {a('/terms', t('terms'))}
          {a('/privacy', t('privacy'))}
          {a('/dpa', t('dpa'))}
        </>
      )}
      <span className="site-foot-langs">
        {LOCALES.map((x) => (
          <LangLink key={x} className="link" locale={x} path={path} />
        ))}
      </span>
      <CookieNote
        store={note.key}
        label={t('cookies.label')}
        text={t(note.text)}
        ok={t('cookies.ok')}
        privacy={legal ? { href: `/${l}/privacy`, text: t('privacy') } : undefined}
      />
    </footer>
  )
}
export const Cards = ({ locale, list, as: H = 'h2' }: { locale: string; list: Doc[]; as?: 'h2' | 'h3' }) => (
  <ul className="posts">
    {list.map((p, i) => (
      <li key={p.slug}>
        <Link href={`/${locale}/blog/${p.slug}`}>
          <div className="pic">
            <Pic n={p.image} sizes="(min-width:768px) 45vw, 100vw" eager={i === 0 && H === 'h2'} />
          </div>
          <H>{p.title}</H>
          <p className="mute">{p.description}</p>
        </Link>
      </li>
    ))}
  </ul>
)
/** An article or a page for one kind of visitor: heading, picture, text, one way forward. */
export async function Article({
  locale,
  doc,
  path,
  meta,
  children,
}: {
  locale: string
  doc: Doc
  path: string
  meta?: ReactNode
  children?: ReactNode
}) {
  const t = await getTranslations({ locale: locale as 'uk', namespace: 'landing' }),
    { demo } = runtimeConfig()
  return (
    <div className="page post">
      <SiteHead locale={locale} path={path} />
      <main>
        <article>
          <header className="post-h">
            <h1>{doc.title}</h1>
            {meta && <p className="mute t-s">{meta}</p>}
          </header>
          <Pic n={doc.image} className="post-pic" sizes="(min-width:1100px) calc(100vw - 112px), 100vw" eager />
          <div className="prose">
            <Prose text={doc.text} />
          </div>
        </article>
        <aside className="end">
          <p className="d-m">{t('tryTitle')}</p>
          <p className="t-l mute">{t('tryText')}</p>
          <div className="row wrap" style={{ gap: 12 }}>
            <Link className="btn" href={`/${locale}/register${doc.start === 'event' ? '?for=event' : ''}`}>
              {t('start')}
            </Link>
            {demo && (
              <a className="btn quiet" href={`/a/${demo}`}>
                {t('demo')}
              </a>
            )}
          </div>
        </aside>
        {children}
      </main>
      <SiteFoot locale={locale} path={path} />
    </div>
  )
}
