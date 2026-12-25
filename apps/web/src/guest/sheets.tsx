'use client'
import { useLocale, useTranslations } from 'next-intl'
import { useRouter } from 'next/navigation'
import { useRef, useState } from 'react'
import { LOCALES } from '@app/shared/dist/constants'
import { api, ApiError } from '@/lib/api'
import { setCookie, shrinkSelfie } from '@/lib/prefs'
import { Alert, Check, Field, Select, Switch, useAction, useToast } from '@/ui/controls'
import { Sheet } from '@/ui/sheet'
import { useAlbum } from './context'
import { LeadForm } from './lead'

type P = { open: boolean; onClose: () => void }
export const LANG: Record<string, string> = { uk: 'Українська', pl: 'Polski', en: 'English' }

// A ready-made name ("Cheerful otter") has no place in a booking request.
export function LeadSheet(p: P) { const { album, base } = useAlbum(); return <LeadForm {...p} studio={album.studio.name} path={`${base}/leads`} name={album.viewer.animal ? '' : (album.viewer.name ?? '')} /> }

export function NotifySheet({ open, onClose }: P) {
  const { base, markSubscribed } = useAlbum(), t = useTranslations('guest'), tc = useTranslations('common'), te = useTranslations('errors'), a = useAction(), toast = useToast(), [bad, setBad] = useState<'email' | 'consent' | null>(null)
  // Checked here rather than by the browser, so the error reads like every other one in the album.
  const submit = (f: FormData) => {
    const email = String(f.get('email') ?? '').trim(), problem = !/^\S+@\S+\.\S+$/.test(email) ? 'email' : !f.get('consent') ? 'consent' : null
    setBad(problem)
    if (!problem) void send(email)
  }
  const send = (email: string) => a.run(async () => { await api('POST', `${base}/subscribe`, { email, consent: true }); markSubscribed(); toast(t('notifyDone')); onClose() })
  return (
    <Sheet open={open} onClose={onClose} label={t('notifyTitle')}>
      <form className="stack" noValidate onSubmit={(e) => { e.preventDefault(); submit(new FormData(e.currentTarget)) }}>
        <h2 className="d-m">{t('notifyTitle')}</h2>
        <Field label={tc('email')} name="email" type="email" required autoComplete="email" inputMode="email" error={bad === 'email' ? te('email') : a.error} hint={t('notifyText')} />
        <Check name="consent" required aria-invalid={bad === 'consent'} onChange={() => { if (bad === 'consent') setBad(null) }}>{t('notifyConsent')}</Check>
        {bad === 'consent' && <Alert>{t('notifyConsentNeeded')}</Alert>}
        <button className="btn full" aria-busy={a.busy}>{t('notifySend')}</button>
      </form>
    </Sheet>
  )
}

/** Face search and "hide me" share the consent step. The box is never ticked in advance. */
export function FaceSheet({ mode, onClose, onDone }: { mode: 'find' | 'hide' | null; onClose: () => void; onDone: (n: number) => void }) {
  const { base, begin, setAlbum, album } = useAlbum(), t = useTranslations('guest'), a = useAction(), toast = useToast(), [ok, setOk] = useState(false), [young, setYoung] = useState(false)
  const cam = useRef<HTMLInputElement>(null), gal = useRef<HTMLInputElement>(null), hide = mode === 'hide'
  const close = () => { setOk(false); setYoung(false); a.setError(null); onClose() }
  const go = (file?: File) => file && a.run(async () => {
    const selfie = await shrinkSelfie(file)
    if (!selfie) throw new ApiError('unsupported_file', 0)
    await begin()
    const r = await api<{ found?: number; hidden?: number }>('POST', `${base}/faces/${hide ? 'hide' : 'search'}`, selfie, { 'x-biometric-consent': 'yes' })
    onDone(r.found ?? r.hidden ?? 0)
    if (hide) toast(t('hideDone', { n: r.hidden ?? 0 }))
    close()
  })
  const under = () => a.run(async () => { await api('POST', `${base}/session`, { under16: true }); setAlbum((x) => ({ ...x, faces: false, viewer: { ...x.viewer, started: true, role: x.viewer.role ?? 'GUEST', under16: true } })); toast(t('under16Text')); close() })
  return (
    <Sheet open={!!mode} onClose={close} label={t(hide ? 'hideTitle' : 'consentTitle')}>
      <div className="stack">
        <h2 className="d-m">{t(hide ? 'hideTitle' : 'consentTitle')}</h2>
        {a.busy ? <div className="stack" role="status"><p className="t-l">{t('searching', { n: album.counts.photographer + album.counts.guests })}</p><div className="sk" style={{ height: 120 }} /></div> : <>
          <p className="mute">{t(hide ? 'hideText' : 'consentText')}</p>
          <div><Check checked={ok} disabled={young} onChange={(e) => setOk(e.target.checked)}>{t(hide ? 'hideCheck' : 'consentCheck')}</Check>
            {!hide && <Check checked={young} onChange={(e) => { setYoung(e.target.checked); if (e.target.checked) setOk(false) }}>{t('under16')}</Check>}</div>
          {a.error && <Alert>{a.error}</Alert>}
          {young ? <><p className="mute">{t('under16Text')}</p><button type="button" className="btn full" onClick={() => void under()}>{t('toAlbum')}</button></>
            : <div className="row" style={{ gap: 8 }}><button type="button" className="btn quiet grow" disabled={!ok} onClick={() => gal.current!.click()}>{t('fromGallery')}</button><button type="button" className="btn grow" disabled={!ok} onClick={() => cam.current!.click()}>{t('takeSelfie')}</button></div>}
        </>}
        <input ref={cam} type="file" accept="image/*" capture="user" hidden onChange={(e) => { void go(e.target.files?.[0]); e.target.value = '' }} />
        <input ref={gal} type="file" accept="image/*" hidden data-testid="selfie" onChange={(e) => { void go(e.target.files?.[0]); e.target.value = '' }} />
      </div>
    </Sheet>
  )
}

export type Scope = 'ALL' | 'PHOTOGRAPHER' | 'GUESTS' | 'MINE' | 'SELECTED'
export function DownloadSheet({ open, onClose, preset, ids, mine }: P & { preset?: Scope; ids?: string[]; mine: number }) {
  const { album, base, begin } = useAlbum(), t = useTranslations('guest'), tc = useTranslations('common'), a = useAction(), router = useRouter(), locale = useLocale()
  const all = album.downloadScope === 'ALL', options = ([['ALL', 'dlAll', all && album.counts.photographer > 0 && album.counts.guests > 0], ['PHOTOGRAPHER', 'dlPhotographer', all && album.counts.photographer > 0], ['GUESTS', 'dlGuests', album.counts.guests > 0], ['MINE', 'dlMine', mine > 0]] as const).filter((o) => o[2])
  const [picked, setPicked] = useState<Scope | null>(null), fixed = preset === 'SELECTED', scope: Scope = fixed ? 'SELECTED' : (picked ?? (preset && options.some((o) => o[0] === preset) ? preset : options[0]?.[0]) ?? 'ALL')
  const go = (email: string) => a.run(async () => { await begin(); const r = await api<{ token: string }>('POST', `${base}/exports`, { scope, ...(fixed ? { ids } : {}), email: email || null }); router.push(`/download/${r.token}?l=${locale}`) })
  return (
    <Sheet open={open} onClose={onClose} label={t('downloadTitle')}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); void go(String(new FormData(e.currentTarget).get('email'))) }}>
        <h2 className="d-m">{fixed ? tc('photos', { n: ids?.length ?? 0 }) : t('downloadTitle')}</h2>
        {!fixed && <div role="radiogroup" aria-label={t('downloadTitle')}>{options.map(([k, label]) => <Check key={k} type="radio" name="scope" checked={scope === k} onChange={() => setPicked(k)}>{t(label)}</Check>)}</div>}
        <p className="mute">{t('dlText')}</p>
        <Field label={tc('email')} name="email" type="email" autoComplete="email" inputMode="email" error={a.error} />
        <button className="btn full" aria-busy={a.busy}>{t('dlStart')}</button>
      </form>
    </Sheet>
  )
}

export function MenuSheet({ open, onClose, items }: P & { items: { label: string; act: () => void }[] }) {
  const t = useTranslations('guest'), tc = useTranslations('common'), locale = useLocale(), router = useRouter(), { rename, album } = useAlbum()
  const [dark, setDark] = useState(() => typeof document !== 'undefined' && document.documentElement.dataset.theme === 'dark')
  return (
    <Sheet open={open} onClose={onClose} label={t('menu')}>
      <div className="menu">
        {items.map((i) => <button type="button" key={i.label} onClick={() => { onClose(); i.act() }}>{i.label}</button>)}
        {album.viewer.started && <button type="button" onClick={() => { onClose(); rename() }}>{t('rename')}</button>}
      </div>
      <Switch label={tc('dark')} checked={dark} onChange={(e) => { const v = e.target.checked; setDark(v); document.documentElement.dataset.theme = v ? 'dark' : 'light'; setCookie('theme', v ? 'dark' : 'light') }} />
      <div style={{ padding: '16px 0' }}><Select label={tc('language')} value={locale} onChange={(e) => { setCookie('locale', e.target.value); router.refresh(); onClose() }}>{LOCALES.map((l) => <option key={l} value={l}>{LANG[l]}</option>)}</Select></div>
      <a className="link mute t-s" href={`/${locale}/notice`}>{t('legal')}</a>
    </Sheet>
  )
}
