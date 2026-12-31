'use client'
import Link from 'next/link'
import { useLocale, useTranslations } from 'next-intl'
import { useRouter } from 'next/navigation'
import { useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import type { AccountKind } from '@app/shared'
import { api } from '@/lib/api'
import { useConfig } from '@/lib/config'
import { Alert, Field, Select, useAction } from '@/ui/controls'
import { registerBody } from './kind'

const COUNTRIES = 'UA PL AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PT RO SK SI ES SE NO IS CH GB MD GE US CA IL TR AU'.split(' ')
export function Countries({ value, onChange }: { value?: string; onChange?: (v: string) => void }) {
  const l = useLocale(), t = useTranslations('auth'), names = useMemo(() => { const n = new Intl.DisplayNames([l], { type: 'region' }); return COUNTRIES.map((c, i) => ({ c, i, n: n.of(c)! })).sort((a, b) => (a.i < 2 || b.i < 2 ? a.i - b.i : a.n.localeCompare(b.n, l))) }, [l])
  return <Select label={t('country')} name="country" defaultValue={onChange ? undefined : l === 'pl' ? 'PL' : 'UA'} value={value} onChange={onChange && ((e) => onChange(e.target.value))}>{names.map(({ c, n }) => <option key={c} value={c}>{n}</option>)}</Select>
}

/** After a success the page is already leaving: the button stays busy, so a second press sends nothing. */
function useSubmit() {
  const a = useAction(), gone = useRef(false), [leaving, setLeaving] = useState(false)
  const run = (fn: () => Promise<void>) => { if (gone.current || a.busy) return; void a.run(async () => { await fn(); gone.current = true; setLeaving(true) }) }
  return { ...a, busy: a.busy || leaving, run }
}

/** The same form on /login and in the window over the public site. Its links stay real links: the window catches them, the page follows them. */
export function LoginForm({ email }: { email?: string }) {
  const t = useTranslations('auth'), tc = useTranslations('common'), a = useSubmit(), l = useLocale(), r = useRouter()
  const submit = (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); const v = Object.fromEntries(new FormData(e.currentTarget)); a.run(async () => { await api('POST', '/auth/login', v); r.replace(`/${l}/studio`) }) }
  return <form className="stack" method="post" onSubmit={submit}>
    <Field label={tc('email')} name="email" type="email" required autoComplete="username" defaultValue={email} /><Field label={t('password')} name="password" type="password" required autoComplete="current-password" />
    {a.error && <Alert>{a.error}</Alert>}<button className="btn" aria-busy={a.busy}>{t('signIn')}</button><div className="row wrap" style={{ gap: '0 24px' }}><Link className="link" href={`/${l}/forgot`}>{t('forgot')}</Link><Link className="link" href={`/${l}/register`}>{t('noAccount')}</Link></div></form>
}

/** `own` (?for=event) and `invite` (?ref=) already say who the account is for, so the question is asked only without them. */
export function RegisterForm({ invite, own, email }: { invite: { code: string; studio: string } | null; own: boolean; email?: string }) {
  const t = useTranslations('auth'), tc = useTranslations('common'), te = useTranslations('errors'), { legal, termsVersion } = useConfig(), a = useSubmit(), l = useLocale(), r = useRouter(), [short, setShort] = useState(false)
  const asked = !own && !invite, [kind, setKind] = useState<AccountKind | null>(own ? 'EVENT' : invite ? 'PHOTOGRAPHER' : null), host = kind === 'EVENT'
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const v = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>
    if (v.password!.length < 10) { setShort(true); return }
    setShort(false)
    a.run(async () => { await api('POST', '/auth/register', registerBody(v, { kind, locale: l, ref: invite?.code, termsVersion })); r.replace(`/${l}/studio`) })
  }
  // A new tab for the documents: whatever is typed here stays.
  const doc = (href: string) => (c: ReactNode) => <Link className="link in-text" href={`/${l}/${href}`} target="_blank" rel="noopener">{c}</Link>
  return <form className="stack" method="post" onSubmit={submit}>
    {asked && <fieldset className="field choice"><legend className="lab">{t('kindQuestion')}</legend><div>{(['EVENT', 'PHOTOGRAPHER'] as const).map((k) => <label key={k}><input type="radio" name="kind" value={k} required checked={kind === k} onChange={() => setKind(k)} /><span>{t(k === 'EVENT' ? 'kindEvent' : 'kindPhotographer')}</span></label>)}</div></fieldset>}
    <Field label={t(host ? 'ownName' : 'studio')} name="studio" required maxLength={80} autoComplete={host ? 'off' : 'organization'} hint={t(host ? 'ownNameHint' : 'studioHint')} /><Field label={tc('email')} name="email" type="email" required autoComplete="username" defaultValue={email} />
    <Field label={t('password')} name="password" type="password" required autoComplete="new-password" hint={t('passwordHint')} error={short ? te('password') : null} /><Countries />
    {a.error && <Alert>{a.error}</Alert>}<button className="btn" aria-busy={a.busy}>{t('signUp')}</button>{legal && <p className="t-s mute">{t.rich('agree', { terms: doc('terms'), dpa: doc('dpa'), privacy: doc('privacy') })}</p>}<Link className="link" href={`/${l}/login`}>{t('haveAccount')}</Link></form>
}
