import Link from 'next/link'
import { getTranslations } from 'next-intl/server'
import type { Metadata } from 'next'
import { NextIntlClientProvider } from 'next-intl'
import { preload } from 'react-dom'
import type { ReactNode } from 'react'
import { LOCALES } from '@app/shared/dist/constants'
import { load, runtimeConfig } from '@/lib/server'
import { PlanText } from '@/studio/billing'
import { bytes, money } from '@/lib/format'
import type { Me, PlanRow } from '@/studio/types'
import type messages from '../../../../messages/en.json'

type P = { params: Promise<{ locale: string }> }
const i = { i: (c: ReactNode) => <i>{c}</i> }
export async function generateMetadata({ params }: P): Promise<Metadata> {
  const { locale } = await params, t = await getTranslations({ locale: locale as 'uk', namespace: 'landing' }), { brand } = runtimeConfig()
  return { title: brand.name, description: t('description'), alternates: { languages: Object.fromEntries(LOCALES.map((l) => [l, `/${l}`])) }, openGraph: { title: brand.name, description: t('description') } }
}
const Pic = ({ n, sizes, eager }: { n: string; sizes: string; eager?: boolean }) => <img src={`/demo/${n}.jpg`} srcSet={`/demo/${n}-640.webp 640w, /demo/${n}-1200.webp 1200w`} sizes={sizes} alt="" width={1216} height={832} loading={eager ? undefined : 'lazy'} fetchPriority={eager ? 'high' : undefined} />
export default async function Landing({ params }: P) {
  const locale = (await params).locale as 'uk', t = await getTranslations({ locale, namespace: 'landing' }), ta = await getTranslations({ locale, namespace: 'auth' }), tn = await getTranslations({ locale, namespace: 'guest' })
  const { brand, demo, legal } = runtimeConfig(), plans = (await load<PlanRow[]>('/plans')).data ?? [], once = (await load<{ offer: Me['pass'] }>('/plans/event')).data?.offer, start = `/${locale}/register`, all = (await import(`../../../../messages/${locale}.json`)).default as typeof messages
  const sizes = '(min-width:900px) 70vw, 85vw'
  preload('/demo/table.jpg', { as: 'image', imageSrcSet: '/demo/table-640.webp 640w, /demo/table-1200.webp 1200w', imageSizes: sizes, fetchPriority: 'high' })
  return <div className="ld page">
    <header className="top"><span className="brand">{brand.name}</span><nav className="ld-nav">{demo && <a className="opt" href={`/a/${demo}`}>{t('demoNav')}</a>}<a className="opt" href="#prices">{t('prices')}</a>{LOCALES.filter((l) => l !== locale).map((l) => <Link key={l} href={`/${l}`} className="opt mute" hrefLang={l} lang={l}>{{ uk: 'Українська', pl: 'Polski', en: 'English' }[l]}</Link>)}<Link className="btn quiet" href={`/${locale}/login`}>{ta('signIn')}</Link></nav></header>
    <main><div className="ld-hero"><h1>{t.rich('title', i)}</h1><div className="in"><div className="stack"><p className="t-l">{t('lead')}</p><div className="stack-s"><Link className="btn" href={start}>{t('start')}</Link>{demo && <a className="btn quiet" href={`/a/${demo}`}>{t('demo')}</a>}</div></div><div className="pic"><Pic n="table" sizes={sizes} eager /></div></div></div>
      <section style={{ paddingBlockStart: 'clamp(72px,14vh,168px)' }}><h2 style={{ marginBottom: 56 }}>{t.rich('dayTitle', i)}</h2>{([1, 2, 3, 4] as const).map((n) => <div className="day" key={n}><h3>{t(`day${n}`)}</h3><p className="t-l measure">{t(`day${n}Text`)}</p><Pic n={`day${n}`} sizes="(min-width:900px) 36vw, 100vw" /></div>)}</section>
      {demo && <section className="demo" style={{ paddingBlockStart: 'clamp(72px,14vh,168px)' }}><div className="stack-l"><h2>{t.rich('demoTitle', i)}</h2><p className="t-l measure">{t('demoText')}</p><div><a className="btn" href={`/a/${demo}`}>{t('demo')}</a></div></div><iframe src={`/a/${demo}`} title={t('demoNav')} loading="lazy" /></section>}
      <section style={{ paddingBlockStart: 'clamp(72px,14vh,168px)' }}><h2>{t.rich('clientsTitle', i)}</h2><p className="t-l measure" style={{ marginTop: 28 }}>{t('clientsText')}</p></section>
      <section id="prices" style={{ paddingBlockStart: 'clamp(72px,14vh,168px)' }}><h2>{t('pricesTitle')}</h2><p className="t-l measure" style={{ margin: '20px 0 40px' }}>{t('pricesText')}</p><NextIntlClientProvider messages={{ studio: all.studio, common: all.common } as never}><div className="plans">{plans.map((p) => <div className={`plan${p.id === 'pro' ? ' best' : ''}`} key={p.id}>{p.id === 'pro' && <span className="tip">{all.studio.planTip}</span>}<PlanText p={p} /><Link className={`btn${p.id === 'pro' ? '' : ' quiet'}`} href={start}>{t(p.priceMonth ? 'startPlan' : 'start')}</Link></div>)}</div></NextIntlClientProvider>{once && <div className="once"><div className="stack-s"><h3 className="t-b t-l">{t('once')}</h3><p className="mute measure num">{t('onceText', { size: bytes(once.bytes, locale) })}</p></div><div className="row wrap" style={{ gap: '12px 28px' }}><span className="price">{money(once.price / 100, once.currency, locale)}</span><Link className="btn quiet" href={`${start}?for=event`}>{t('onceStart')}</Link></div></div>}</section>
      <section style={{ paddingBlockStart: 'clamp(72px,14vh,168px)' }}><h2>{t.rich('endTitle', i)}</h2><div style={{ marginTop: 36 }}><Link className="btn" href={start}>{t('start')}</Link></div></section></main>
    <footer className="foot"><span>{brand.legalEntity}</span><a className="link" href={`mailto:${brand.supportEmail}`}>{t('contact')}</a><Link className="link" href={`/${locale}/notice`}>{tn('legal')}</Link>{legal && <><Link className="link" href={`/${locale}/terms`}>{t('terms')}</Link><Link className="link" href={`/${locale}/privacy`}>{t('privacy')}</Link></>}{LOCALES.map((l) => <Link key={l} className="link" href={`/${l}`} hrefLang={l}>{{ uk: 'Українська', pl: 'Polski', en: 'English' }[l]}</Link>)}</footer></div>
}
