'use client'
import { facesAllowed } from '@app/shared/dist/constants'
import { Trash2 } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { useRouter } from 'next/navigation'
import { useRef, useState } from 'react'
import { api } from '@/lib/api'
import { dayText, title } from '@/lib/format'
import { Alert, Check, Confirm, Field, Select, Switch, useAction, useSettle, useToast } from '@/ui/controls'
import { Sheet } from '@/ui/sheet'
import { Countries } from './auth'
import { isHost, keepsLeads } from './kind'
import { Lightroom } from './lightroom'
import { Language, useStudio } from './shell'
import type { AccountKind } from '@app/shared'
import type { AlbumFull, Me } from './types'

export function AlbumSettings({ a, onChange }: { a: AlbumFull; onChange: () => Promise<void> }) {
  const { me, refresh } = useStudio(), host = isHost(me)
  const t = useTranslations('studio'), tc = useTranslations('common'), l = useLocale(), act = useAction(), toast = useToast(), path = `/studio/albums/${a.id}`, [couple, setCouple] = useState(false), [told, setTold] = useState(false), [drop, setDrop] = useState(false)
  // Every control saves on its own, so there is no button to forget.
  // The last change is kept, so a save that failed offline can be sent again from the error.
  const last = useRef<Record<string, unknown> | null>(null)
  const save = (body: Record<string, unknown>) => { last.current = body; void act.run(async () => { await api('PUT', path, body); last.current = null; toast(tc('saved')); await onChange() }) }
  const text = (k: 'nameA' | 'nameB' | 'eventDate' | 'expiresAt', label: string, p = {}) => <div className="in"><Field label={label} defaultValue={k === 'eventDate' || k === 'expiresAt' ? a[k]?.slice(0, 10) : a[k] ?? ''} onBlur={(e) => { const v = e.target.value.trim(), was = (k === 'eventDate' || k === 'expiresAt' ? a[k]?.slice(0, 10) : a[k]) ?? ''; if (v !== was && (v || k === 'nameB' || k === 'expiresAt')) save({ [k]: v || null }) }} {...p} /></div>
  const number = (k: 'selectionLimit' | 'guestAlbumGb' | 'videoSeconds', label: string, min: number, max: number) => <div className="in"><Field label={label} type="number" min={min} max={max} defaultValue={a[k]} onBlur={(e) => { const v = Number(e.target.value); if (v !== a[k] && v >= min && v <= max) save({ [k]: v }) }} /></div>
  const flip = (k: 'guestUploads' | 'premoderate' | 'comments' | 'watermark' | 'keepGps' | 'wishes' | 'nicknames', label: string, hint?: string) => <Switch label={label} hint={hint} checked={a[k]} disabled={act.busy} onChange={(e) => save({ [k]: e.target.checked })} />
  return <div className="set">{act.error && <div style={{ paddingBottom: 16 }}><Alert>{act.error}{last.current && <> <button type="button" className="link" onClick={() => last.current && save(last.current)}>{tc('retry')}</button></>}</Alert></div>}
    <section><h2 className="d-m">{t('setBasics')}</h2>{text('nameA', t('nameA'), { maxLength: 40 })}{text('nameB', t('nameB'), { maxLength: 40 })}{text('eventDate', t('date'), { type: 'date' })}{!host && number('selectionLimit', t('selectionLimit'), 1, 1000)}</section>
    <section><h2 className="d-m">{t('setGuests')}</h2>{flip('guestUploads', t('guestUploads'))}{flip('premoderate', t('premoderate'), t(host ? 'premoderateHintHost' : 'premoderateHint'))}{flip('comments', t('allowComments'))}{flip('wishes', t('wishesOn'), t('wishesHint'))}{flip('nicknames', t('nicknames'), t('nicknamesHint'))}{number('guestAlbumGb', t('guestAlbumGb'), 1, 1000)}{number('videoSeconds', t('videoSeconds'), 10, 600)}</section>
    <section><h2 className="d-m">{t('setDownload')}</h2><div className="in"><Select label={t('download')} value={a.download} onChange={(e) => save({ download: e.target.value })}>{(['OFF', 'WEB', 'ORIGINAL'] as const).map((x) => <option key={x} value={x}>{t(`dl${x}`)}</option>)}</Select></div>{a.download !== 'OFF' && <div className="in"><Select label={t('scope')} value={a.downloadScope} onChange={(e) => save({ downloadScope: e.target.value })}>{(['ALL', 'GUESTS'] as const).map((x) => <option key={x} value={x}>{t(`scope${x}`)}</option>)}</Select></div>}{flip('watermark', t(host ? 'watermarkHost' : 'watermark'), t('watermarkHint'))}</section>
    <section><h2 className="d-m">{t('setPrivacy')}</h2><form className="in stack-s" onSubmit={(e) => { e.preventDefault(); const f = e.currentTarget, pin = String(new FormData(f).get('pin')); void act.run(async () => { await api('PUT', `${path}/pin`, { pin: pin || null }); f.reset(); toast(tc('saved')); await onChange() }) }}><Field label={t('pin')} name="pin" inputMode="numeric" pattern="\d{4,8}" maxLength={8} autoComplete="off" hint={a.hasPin ? t('pinOn') : t('pinHint')} /><div className="row"><button className="btn quiet">{tc('save')}</button>{a.hasPin && <button type="button" className="link" onClick={() => void act.run(async () => { await api('PUT', `${path}/pin`, { pin: null }); await onChange() })}>{t('pinOff')}</button>}</div></form>{text('expiresAt', t('expires'), { type: 'date', hint: t('expiresHint') })}{flip('keepGps', t('keepGps'), t('keepGpsHint'))}</section>
    <section id="faces"><h2 className="d-m">{t('setFaces')}</h2><p className="mute">{t(a.facesAvailable ? 'facesIntro' : a.faceSearchMode === 'off' ? 'facesRegion' : 'facesPaused')}</p>{a.faceSearchMode === 'off' ? a.facesAvailable && <><Check checked={couple} onChange={(e) => setCouple(e.target.checked)}>{t('facesCouple')}</Check><Check checked={told} onChange={(e) => setTold(e.target.checked)}>{t('facesGuests')}</Check><button type="button" className="btn" disabled={!couple || !told} aria-busy={act.busy} style={{ marginTop: 8 }} onClick={() => void act.run(async () => { await api('PUT', `${path}/faces`, { enabled: true, coupleAgreed: true, guestsNotified: true }); await onChange() })}>{t('facesOn')}</button></> : <><p style={{ margin: '12px 0' }}>{a.facesAvailable && a.faceConsentAt && t('facesActive', { date: dayText(a.faceConsentAt, l) })}</p><Confirm ask={t('facesOffAsk')} onConfirm={() => void act.run(async () => { await api('PUT', `${path}/faces`, { enabled: false }); setCouple(false); setTold(false); await onChange() })}>{t('facesOff')}</Confirm></>}</section>
    <section><h2 className="d-m">{t('tplTitle')}</h2><div className="stack"><p className="mute">{me.template && `${t('tplSince', { date: dayText(me.template.savedAt, l) })} `}{t('tplText')}</p><div className="row wrap" style={{ gap: '8px 20px' }}><button type="button" className="btn quiet" aria-busy={act.busy} onClick={() => void act.run(async () => { await api('PUT', `${path}/template`); toast(t('tplSaved')); refresh() })}>{t(me.template ? 'tplUpdate' : 'tplSave')}</button>{me.template && <button type="button" className="link" onClick={() => void act.run(async () => { await api('DELETE', `${path}/template`); refresh() })}>{t('tplDrop')}</button>}</div></div></section>
    <section><h2 className="d-m">{t('setDanger')}</h2><div className="stack"><div><button type="button" className="btn quiet" aria-busy={act.busy} disabled={!(a.counts.photographer + a.counts.guests)} onClick={() => void act.run(async () => { const e = await api<{ token: string }>('POST', `${path}/exports`, { scope: 'ALL' }); window.open(`/download/${e.token}`, '_blank') })}>{t('zip')}</button></div><p className="mute">{t('deleteText')}</p><div><button type="button" className="btn danger" onClick={() => setDrop(true)}>{t('deleteAlbum')}</button></div></div></section>
    <Sheet open={drop} onClose={() => setDrop(false)} label={t('deleteAlbumTitle', { album: title(a, l) })}><DeleteAlbum a={a} onClose={() => setDrop(false)} /></Sheet></div>
}
/** Deleting an album cannot be undone, so it asks in its own dialog, Cancel first. Mounted only while the dialog is open. */
function DeleteAlbum({ a, onClose }: { a: AlbumFull; onClose: () => void }) {
  const t = useTranslations('studio'), tc = useTranslations('common'), l = useLocale(), r = useRouter(), act = useAction(), settle = useSettle(), [gone, setGone] = useState(false)
  // After the album is gone the button stays busy until the next page arrives.
  const remove = () => { if (!gone) void act.run(async () => { await api('DELETE', `/studio/albums/${a.id}`); setGone(true); r.replace(`/${l}/studio`); r.refresh() }) }
  return <div className="stack"><h2 className="d-m">{t('deleteAlbumTitle', { album: title(a, l) })}</h2><p className="mute">{t('deleteText')}</p>{act.error && <Alert>{act.error}</Alert>}
    <div className="row wrap" style={{ gap: 8 }}><button type="button" className="btn quiet" data-autofocus {...settle(onClose)}>{tc('cancel')}</button><button type="button" className="btn danger" aria-busy={act.busy || gone} {...settle(remove)}><Trash2 size={20} strokeWidth={1.5} aria-hidden />{t('deleteAlbum')}</button></div></div>
}
export function AccountSettings() {
  const { me, refresh } = useStudio(), t = useTranslations('studio'), a = useAction(), country = useAction(), mail = useAction(), kind = useAction(), toast = useToast(), tc = useTranslations('common'), l = useLocale(), [n, setN] = useState(me.notify), host = isHost(me)
  const [pending, setPending] = useState<string | null>(null)
  const save = async (c: string) => {
    await api('PUT', '/auth/me', { country: c })
    toast(tc('saved')); refresh()
  }
  const change = (c: string) => void country.run(async () => {
    const current = await api<Me>('GET', '/auth/me')
    if (current.country !== c && current.faceAlbums && !facesAllowed(c, current.facesEnabled, current.facesEu)) setPending(c)
    else await save(c)
  })
  return <><div className="st-title"><h1 className="d-l">{t('settings')}</h1></div><div className="set">
    <section><h2 className="d-m">{t('setAccount')}</h2><p className="mute" style={{ paddingBottom: 12 }}>{me.email}</p><div className="stack"><Kind busy={kind.busy} onChange={(k) => void kind.run(async () => { await api('PUT', '/auth/me', { kind: k }); toast(tc('saved')); refresh() })} />{kind.error && <Alert>{kind.error}</Alert>}<Language /><Countries value={me.country} onChange={change} />
      <Sheet open={!!pending} onClose={() => setPending(null)} label={t('setFaces')}>
        <div className="stack"><p style={{ marginRight: 40 }}>{t('facesCountry')}</p><div className="row" style={{ gap: 8 }}>
          <button type="button" className="btn quiet" onClick={() => setPending(null)}>{tc('cancel')}</button>
          <button type="button" className="btn danger" onClick={() => { setPending(null); if (pending) void country.run(() => save(pending)) }}><Trash2 size={20} strokeWidth={1.5} aria-hidden />{tc('save')}</button>
        </div></div>
      </Sheet>{country.error && <Alert>{country.error}</Alert>}<div><button type="button" className="btn quiet" onClick={() => void api('POST', '/auth/logout').finally(() => { location.href = `/${l}` })}>{t('signOut')}</button></div></div></section>
    <section><h2 className="d-m">{t('setNotify')}</h2>{([['firstUpload', 'nFirst'], ['digest', 'nDigest'], ['reports', 'nReports'], ...(keepsLeads(me) ? [['leads', 'nLeads']] as const : []), ['quota', 'nQuota']] as const).map(([k, label]) => <Switch key={k} label={t(label)} checked={n[k]} aria-disabled={mail.busy || undefined} onChange={(e) => { if (mail.busy) return; const was = n, v = { ...n, [k]: e.target.checked }; setN(v); void mail.run(async () => { try { await api('PUT', '/auth/me', { notify: v }) } catch (err) { setN(was); throw err } }) }} />)}{mail.error && <Alert>{mail.error}</Alert>}<p className="t-s mute" style={{ paddingTop: 12 }}>{t('nAlways')}</p></section>
    {!host && <Lightroom />}
    {!me.deleteAfter && <section><h2 className="d-m">{t('deleteAccount')}</h2><form className="stack" onSubmit={(e) => { e.preventDefault(); const password = String(new FormData(e.currentTarget).get('password')); void a.run(async () => { await api('DELETE', '/auth/me', { password }); refresh() }) }}><p className="mute">{t('deleteAccountText')}{me.plan.subscribed && ' ' + t('deleteSubscription')}</p><Field label={t('deletePassword')} name="password" type="password" autoComplete="current-password" required error={a.error} /><div><button className="btn danger" aria-busy={a.busy}>{t('deleteAccount')}</button></div></form></section>}</div></>
}
/** Only what the studio shows follows this choice; plans, prices and limits stay the same. An account from before the question reads as a photographer's. */
function Kind({ busy, onChange }: { busy: boolean; onChange: (k: AccountKind) => void }) {
  const { me } = useStudio(), t = useTranslations('studio'), ta = useTranslations('auth'), now = me.kind ?? 'PHOTOGRAPHER'
  return <div className="field"><span className="lab" id="kind-l">{t('kindTitle')}</span><div className="seg" role="group" aria-labelledby="kind-l" style={{ maxWidth: 360 }}>{(['EVENT', 'PHOTOGRAPHER'] as const).map((k) => <button type="button" key={k} aria-pressed={now === k} aria-busy={busy || undefined} onClick={() => { if (!busy && k !== me.kind) onChange(k) }}>{ta(k === 'EVENT' ? 'kindEvent' : 'kindPhotographer')}</button>)}</div><span className="t-s mute">{t('kindHint')}</span></div>
}
