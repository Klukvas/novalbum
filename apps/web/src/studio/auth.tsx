'use client'
import Link from 'next/link'
import { useLocale, useTranslations } from 'next-intl'
import { useRouter } from 'next/navigation'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { api, errorCode } from '@/lib/api'
import { useConfig } from '@/lib/config'
import { Alert, Field, Select, useAction } from '@/ui/controls'

export function Frame({ title, text, children }: { title: string; text?: string; children: ReactNode }) {
  const { brand } = useConfig(), l = useLocale()
  return <div className="auth"><header className="page top"><Link href={`/${l}`} className="brand">{brand.name}</Link></header><div className="auth-pic" aria-hidden /><main className="page" style={{ paddingBlock: 'clamp(24px,8vh,88px) 72px' }}><div className="stack" style={{ maxWidth: 420 }}><h1 className="d-l">{title}</h1>{text && <p className="t-l mute" style={{ marginBottom: 8 }}>{text}</p>}{children}</div></main></div>
}
const COUNTRIES = 'UA PL AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PT RO SK SI ES SE NO IS CH GB MD GE US CA IL TR AU'.split(' ')
export function Countries({ value, onChange }: { value?: string; onChange?: (v: string) => void }) {
  const l = useLocale(), t = useTranslations('auth'), names = useMemo(() => { const n = new Intl.DisplayNames([l], { type: 'region' }); return COUNTRIES.map((c, i) => ({ c, i, n: n.of(c)! })).sort((a, b) => (a.i < 2 || b.i < 2 ? a.i - b.i : a.n.localeCompare(b.n, l))) }, [l])
  return <Select label={t('country')} name="country" defaultValue={onChange ? undefined : l === 'pl' ? 'PL' : 'UA'} value={value} onChange={onChange && ((e) => onChange(e.target.value))}>{names.map(({ c, n }) => <option key={c} value={c}>{n}</option>)}</Select>
}
export function Login() {
  const t = useTranslations('auth'), tc = useTranslations('common'), a = useAction(), l = useLocale(), r = useRouter()
  return <Frame title={t('signInTitle')}><form className="stack" onSubmit={(e) => { e.preventDefault(); const v = Object.fromEntries(new FormData(e.currentTarget)); void a.run(async () => { await api('POST', '/auth/login', v); r.replace(`/${l}/studio`) }) }}>
    <Field label={tc('email')} name="email" type="email" required autoComplete="email" /><Field label={t('password')} name="password" type="password" required autoComplete="current-password" />
    {a.error && <Alert>{a.error}</Alert>}<button className="btn" aria-busy={a.busy}>{t('signIn')}</button><div className="row wrap" style={{ gap: '0 24px' }}><Link className="link" href={`/${l}/forgot`}>{t('forgot')}</Link><Link className="link" href={`/${l}/register`}>{t('noAccount')}</Link></div></form></Frame>
}
export function Register({ invite, own }: { invite: { code: string; studio: string } | null; own: boolean }) {
  const t = useTranslations('auth'), tc = useTranslations('common'), te = useTranslations('errors'), { legal, termsVersion } = useConfig(), a = useAction(), l = useLocale(), r = useRouter(), [short, setShort] = useState(false)
  return <Frame title={t(own ? 'ownTitle' : 'signUpTitle')} text={own ? t('ownText') : invite ? t('invitedText', { studio: invite.studio }) : t('signUpText')}><form className="stack" onSubmit={(e) => { e.preventDefault(); const v = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>; if (v.password!.length < 10) { setShort(true); return } setShort(false); void a.run(async () => { await api('POST', '/auth/register', { ...v, locale: l, ref: invite?.code, own, termsVersion }); r.replace(`/${l}/studio/new`) }) }}>
    <Field key={String(own)} label={t(own ? 'ownName' : 'studio')} name="studio" required maxLength={80} autoComplete={own ? 'off' : 'organization'} hint={t(own ? 'ownNameHint' : 'studioHint')} /><Field label={tc('email')} name="email" type="email" required autoComplete="email" />
    <Field label={t('password')} name="password" type="password" required autoComplete="new-password" hint={t('passwordHint')} error={short ? te('password') : null} /><Countries />
    {a.error && <Alert>{a.error}</Alert>}<button className="btn" aria-busy={a.busy}>{t('signUp')}</button>{legal && <p className="t-s mute">{t.rich('agree', { terms: (c) => <Link className="link in-text" href={`/${l}/terms`}>{c}</Link>, dpa: (c) => <Link className="link in-text" href={`/${l}/dpa`}>{c}</Link>, privacy: (c) => <Link className="link in-text" href={`/${l}/privacy`}>{c}</Link> })}</p>}<Link className="link" href={`/${l}/login`}>{t('haveAccount')}</Link></form></Frame>
}
export function Forgot() {
  const t = useTranslations('auth'), tc = useTranslations('common'), a = useAction(), [done, setDone] = useState(false)
  return <Frame title={t('forgotTitle')} text={t(done ? 'forgotDone' : 'forgotText')}>{!done && <form className="stack" onSubmit={(e) => { e.preventDefault(); const v = Object.fromEntries(new FormData(e.currentTarget)); void a.run(async () => { await api('POST', '/auth/forgot', v); setDone(true) }) }}><Field label={tc('email')} name="email" type="email" required autoComplete="email" error={a.error} /><button className="btn" aria-busy={a.busy}>{t('forgotSend')}</button></form>}</Frame>
}
export function Reset() {
  const t = useTranslations('auth'), te = useTranslations('errors'), a = useAction(), l = useLocale(), r = useRouter()
  return <Frame title={t('forgotTitle')}><form className="stack" onSubmit={(e) => { e.preventDefault(); const password = String(new FormData(e.currentTarget).get('password')); if (password.length < 10) { a.setError(te('password')); return } void a.run(async () => { await api('POST', '/auth/reset', { password, token: new URLSearchParams(location.search).get('token') }); r.replace(`/${l}/studio`) }) }}><Field label={t('password')} name="password" type="password" required autoComplete="new-password" hint={t('passwordHint')} error={a.error} /><button className="btn" aria-busy={a.busy}>{t('resetSave')}</button></form></Frame>
}
export function Verify() {
  const t = useTranslations('auth'), te = useTranslations('errors'), l = useLocale(), [state, setState] = useState<'wait' | 'ok' | 'bad'>('wait'), once = useRef(false)
  useEffect(() => { if (once.current) return; once.current = true; api('POST', '/auth/verify', { token: new URLSearchParams(location.search).get('token') }).then(() => setState('ok'), (e) => { errorCode(e); setState('bad') }) }, [])
  return <Frame title={t(state === 'ok' ? 'verifyDone' : state === 'bad' ? 'verifyFailed' : 'checking')} text={state === 'bad' ? te('link_expired') : undefined}>{state !== 'wait' && <Link className="btn" style={{ justifySelf: 'start' }} href={`/${l}/studio`}>{t('toStudio')}</Link>}</Frame>
}
