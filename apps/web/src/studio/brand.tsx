'use client'
import { useLocale, useTranslations } from 'next-intl'
import { useRef, useState } from 'react'
import { NIGHT, PAPER, safeAccent } from '@app/shared/dist/color'
import { FONT_PAIRS } from '@app/shared/dist/constants'
import { fitNames } from '@app/shared/dist/names'
import { api, ApiError } from '@/lib/api'
import { useConfig } from '@/lib/config'
import { AND } from '@/lib/format'
import { Alert, Area, Field, Select, useAction, useToast } from '@/ui/controls'
import { Photo } from '@/ui/tile'
import { useStudio } from './shell'
import type { BrandRow, Cover } from './types'

const SWATCHES = [null, '#932F2A', '#8A4B2D', '#5B6B3A', '#2F5D50', '#2B4C6F', '#5A3E66']
export function withScheme(v: string | null) { const s = v?.trim(); if (!s) return null; if (/^https?:\/\//i.test(s)) return s; return s.startsWith('@') ? `https://instagram.com/${s.slice(1)}` : `https://${s}` }
export const payload = (b: BrandRow) => ({ studioName: b.studioName, accent: b.accent, fontPair: b.fontPair, theme: b.theme, linkUrl: withScheme(b.linkUrl), about: b.about, leadMode: b.leadMode, leadUrl: withScheme(b.leadUrl), customDomain: b.customDomain || null })

export function Logo({ b, set }: { b: BrandRow; set: (b: BrandRow) => void }) {
  const t = useTranslations('studio'), a = useAction(), input = useRef<HTMLInputElement>(null)
  return <div className="field"><span className="lab">{t('logo')}</span><div className="row wrap">{b.logo && <img src={b.logo} alt="" style={{ height: 40, maxWidth: 200, objectFit: 'contain' }} />}<button type="button" className="btn quiet" aria-busy={a.busy} onClick={() => input.current!.click()}>{t('logoAdd')}</button>{b.logo && <button type="button" className="link" onClick={() => void a.run(async () => { await api('DELETE', '/studio/brand/logo'); set({ ...b, logo: null }) })}>{t('logoRemove')}</button>}</div>
    <span className="t-s mute">{t('logoHint')}</span>{a.error && <Alert>{a.error}</Alert>}<input ref={input} type="file" accept="image/png,image/svg+xml,image/jpeg,image/webp" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void a.run(async () => { if (f.size > 5e6) throw new ApiError('unsupported_file', 0); const r = await api<{ logo: string }>('POST', '/studio/brand/logo', f); set({ ...b, logo: r.logo }) }) }} /></div>
}
export function Accent({ b, set }: { b: BrandRow; set: (b: BrandRow) => void }) {
  const t = useTranslations('studio'), own = b.accent && !SWATCHES.includes(b.accent), adjusted = b.accent && safeAccent(b.accent, PAPER).accent.toLowerCase() !== b.accent.toLowerCase()
  return <div className="field"><span className="lab">{t('accent')}</span><div className="sw">{SWATCHES.map((c) => <button type="button" key={c ?? 'ink'} aria-label={c ?? t('accentInk')} aria-pressed={b.accent === c} style={{ background: c ?? '#171513' }} onClick={() => set({ ...b, accent: c })} />)}<label data-on={!!own || undefined} title={t('accentOwn')} style={{ background: own ? b.accent! : 'var(--bg)', display: 'grid', placeItems: 'center' }}>{!own && <span aria-hidden>+</span>}<input type="color" aria-label={t('accentOwn')} value={b.accent ?? '#171513'} onChange={(e) => set({ ...b, accent: e.target.value })} /></label></div>{adjusted && <span className="t-s mute">{t('accentAdjusted')}</span>}</div>
}
export function Phone({ b, a, src = '/demo/cover.jpg' }: { b: BrandRow; src?: string; a: { nameA: string; nameB: string | null; cover: Cover | null } }) {
  const t = useTranslations('guest'), ts = useTranslations('studio'), l = useLocale() as 'uk', bg = b.theme === 'dark' ? NIGHT : PAPER, c = b.accent ? safeAccent(b.accent, bg) : null
  return <figure><div className="phone" aria-hidden data-theme={b.theme} data-font={b.fontPair} style={{ '--accent': c ? c.accent : b.theme === 'dark' ? '#F2EEE8' : '#171513', '--on-accent': c ? c.onAccent : b.theme === 'dark' ? '#141210' : '#FCFBF9' } as React.CSSProperties}>
    <div style={{ padding: '16px 18px 0' }}>{b.logo ? <img src={b.logo} alt="" style={{ height: 24, maxWidth: 150, objectFit: 'contain', filter: b.theme === 'dark' ? 'brightness(0) invert(1)' : undefined }} /> : <span className="t-b">{b.studioName}</span>}
      <p className="names" style={{ margin: '26px 0 20px', '--fs': fitNames(a.nameA, a.nameB, 320, 66) } as React.CSSProperties}>{a.nameA}{a.nameB && <><br /><i>{AND[l]}</i> {a.nameB}</>}</p></div>
    <div className="pv">{a.cover ? <Photo {...a.cover} sizes="260px" use={['t', 'g']} /> : <img src={src} alt="" />}</div>
    <div className="row" style={{ padding: '0 18px', gap: 18, borderBottom: '1px solid var(--line)', height: 48 }}><span className="t-b" style={{ boxShadow: 'inset 0 -2px 0 var(--accent)', height: 48, display: 'grid', alignItems: 'center' }}>{t('tabPhotographer')}</span><span className="mute">{t('tabGuests')}</span><span className="mute">{t('tabMine')}</span></div>
    <div style={{ padding: 18 }}><span className="btn full">{t('add')}</span></div></div><figcaption className="t-s mute" style={{ marginTop: 12 }}>{ts('preview')}</figcaption></figure>
}
export function BrandPage({ sample }: { sample: { nameA: string; nameB: string | null; cover: Cover | null } }) {
  const { me, refresh } = useStudio(), t = useTranslations('studio'), tc = useTranslations('common'), ta = useTranslations('auth'), a = useAction(), toast = useToast(), [b, set] = useState(me.brand), { brand } = useConfig()
  return <><div className="st-title"><div className="stack-s"><h1 className="d-l">{t('brand')}</h1><p className="mute t-l">{t('brandText')}</p></div></div><div className="brandp">
    <form className="stack" style={{ gap: 24 }} onSubmit={(e) => { e.preventDefault(); void a.run(async () => { await api('PUT', '/studio/brand', payload(b)); toast(tc('saved')); refresh() }) }}>
      <Field label={ta('studio')} value={b.studioName} required maxLength={80} onChange={(e) => set({ ...b, studioName: e.target.value })} /><Logo b={b} set={set} /><Accent b={b} set={set} />
      <div className="field"><span className="lab">{t('fonts')}</span><div className="row wrap" style={{ gap: 8 }}>{FONT_PAIRS.map((f) => <button type="button" key={f} data-font={f} className={`btn${b.fontPair === f ? '' : ' quiet'}`} aria-pressed={b.fontPair === f} style={{ fontFamily: 'var(--font-display)', fontSize: 20, fontWeight: 400 }} onClick={() => set({ ...b, fontPair: f })}>{t(`f${f}`)}</button>)}</div></div>
      <div className="field"><span className="lab">{t('theme')}</span><div className="seg" style={{ maxWidth: 280 }}>{(['light', 'dark'] as const).map((x) => <button type="button" key={x} aria-pressed={b.theme === x} onClick={() => set({ ...b, theme: x })}>{t(x)}</button>)}</div></div>
      <Area label={t('about')} maxLength={240} value={b.about ?? ''} placeholder={t('aboutPlaceholder')} onChange={(e) => set({ ...b, about: e.target.value })} />
      <Field label={t('link')} value={b.linkUrl ?? ''} placeholder="@studio" onChange={(e) => set({ ...b, linkUrl: e.target.value })} />
      <Select label={t('leadMode')} value={b.leadMode} onChange={(e) => set({ ...b, leadMode: e.target.value as 'FORM' })}><option value="FORM">{t('leadFORM')}</option><option value="LINK">{t('leadLINK')}</option><option value="OFF">{t('leadOFF')}</option></Select>
      {b.leadMode === 'LINK' && <Field label={t('leadUrl')} required value={b.leadUrl ?? ''} onChange={(e) => set({ ...b, leadUrl: e.target.value })} />}
      <Field label={t('domain')} value={b.customDomain ?? ''} disabled={!me.plan.customDomain} placeholder="foto.example.com" hint={me.plan.customDomain ? t('domainHint', { host: brand.domain }) : t('domainPlan')} onChange={(e) => set({ ...b, customDomain: e.target.value })} />
      {a.error && <Alert>{a.error}</Alert>}<button className="btn" style={{ justifySelf: 'start' }} aria-busy={a.busy}>{tc('save')}</button></form>
    <div className="pvw"><Phone b={b} a={sample} /></div></div></>
}
