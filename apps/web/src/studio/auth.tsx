'use client'
import Link from 'next/link'
import { useLocale, useTranslations } from 'next-intl'
import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { api, errorCode } from '@/lib/api'
import { useConfig } from '@/lib/config'
import { Field, useAction } from '@/ui/controls'
import { LoginForm, RegisterForm } from './auth-form'

export function Frame({ title, text, children }: { title: string; text?: string; children: ReactNode }) {
  const { brand } = useConfig(), l = useLocale()
  return <div className="auth"><header className="page top"><Link href={`/${l}`} className="brand">{brand.name}</Link></header><div className="auth-pic" aria-hidden /><main className="page" style={{ paddingBlock: 'clamp(24px,8vh,88px) 72px' }}><div className="stack" style={{ maxWidth: 420 }}><h1 className="d-l">{title}</h1>{text && <p className="t-l mute" style={{ marginBottom: 8 }}>{text}</p>}{children}</div></main></div>
}
export { Countries } from './auth-form'
export function Login() {
  const t = useTranslations('auth')
  return <Frame title={t('signInTitle')}><LoginForm /></Frame>
}
export function Register({ invite, own }: { invite: { code: string; studio: string } | null; own: boolean }) {
  const t = useTranslations('auth')
  return <Frame title={t(own ? 'ownTitle' : 'signUpTitle')} text={own ? t('ownText') : invite ? t('invitedText', { studio: invite.studio }) : t('signUpText')}><RegisterForm invite={invite} own={own} /></Frame>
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
