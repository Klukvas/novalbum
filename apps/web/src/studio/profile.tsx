'use client'
import { ArrowLeft, ArrowRight, X } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { useEffect, useMemo, useRef, useState } from 'react'
import { PROFILE_MAX, PROFILE_MIN, slugProblem } from '@app/shared/dist/slug'
import { api, errorCode } from '@/lib/api'
import { dayText, title } from '@/lib/format'
import { Alert, Check, Field, Select, Switch, useErrorText, useToast } from '@/ui/controls'
import { Photo } from '@/ui/tile'
import { Grid } from './grid'

interface Pick { id: string; k: string; r: number; h: string | null; name: string }
export interface ProfileData { enabled: boolean; slug: string | null; suggested: string; city: string | null; consentAt: string | null; url: string | null; base: string; photos: Pick[]; albums: { id: string; nameA: string; nameB: string | null; eventDate: string; pin: boolean; photos: number }[] }

export function ProfilePage({ initial }: { initial: ProfileData }) {
  const draft = (d: ProfileData) => ({ enabled: d.enabled, slug: d.slug ?? d.suggested, city: d.city ?? '', photos: d.photos })
  const t = useTranslations('studio'), tc = useTranslations('common'), l = useLocale(), toast = useToast(), text = useErrorText(), [saved, setSaved] = useState(initial), [v, set] = useState(() => draft(initial)), [agreed, setAgreed] = useState(false)
  const [busy, setBusy] = useState(false), [bad, setBad] = useState<string | null>(null), [error, setError] = useState<string | null>(null), [picking, setPicking] = useState(false)
  const known = useMemo(() => new Set(saved.photos.map((p) => p.id)), [saved]), ask = v.photos.length > 0 && (!saved.consentAt || v.photos.some((p) => !known.has(p.id))), n = v.photos.length
  const dirty = JSON.stringify([v.enabled, v.slug, v.city, v.photos.map((p) => p.id)]) !== JSON.stringify([saved.enabled, saved.slug ?? saved.suggested, saved.city ?? '', saved.photos.map((p) => p.id)])
  const save = async () => {
    const problem = v.slug.trim() || v.enabled ? slugProblem(v.slug.trim().toLowerCase()) : null
    setError(null); setBad(problem && text(problem)); if (problem || busy) return
    setBusy(true)
    try {
      const d = await api<ProfileData>('PUT', '/studio/profile', { enabled: v.enabled, slug: v.slug, city: v.city, photoIds: v.photos.map((p) => p.id), consent: ask ? agreed : undefined })
      setSaved(d); set(draft(d)); setAgreed(false); toast(tc('saved'))
    } catch (e) { if (errorCode(e).startsWith('slug_')) setBad(text(e)); else setError(text(e)) } finally { setBusy(false) }
  }
  if (picking) return <Picker albums={saved.albums} photos={v.photos} onClose={() => setPicking(false)} onDone={(photos) => { set({ ...v, photos }); setPicking(false) }} />
  return <><div className="st-title"><div className="stack-s"><h1 className="d-l">{t('profile')}</h1><p className="mute t-l measure">{t('pfText')}</p></div></div>
    <form className="pf" noValidate onSubmit={(e) => { e.preventDefault(); void save() }}>
      {saved.enabled && saved.url && <div className="pf-on"><p><b className="t-b">{t('pfOpen')}</b><br /><a className="link" href={saved.url} target="_blank" rel="noopener">{saved.url.replace(/^https?:\/\//, '')}</a></p><button type="button" className="btn quiet" onClick={() => void navigator.clipboard.writeText(saved.url!).then(() => toast(tc('copied')), () => toast(saved.url!))}>{t('copyLink')}</button></div>}
      <section className="stack pf-in"><h2 className="d-m">{t('pfAbout')}</h2>
        <Field label={t('pfSlug')} value={v.slug} maxLength={40} autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="olena-hai" error={bad} hint={<>{saved.base.replace(/^https?:\/\//, '')}<b className="t-b" style={{ overflowWrap: 'anywhere' }}>{v.slug.trim().toLowerCase() || '…'}</b>{saved.enabled && v.slug !== saved.slug && <><br />{t('pfSlugNew')}</>}</>} onChange={(e) => { setBad(null); set({ ...v, slug: e.target.value }) }} />
        <Field label={t('pfCity')} value={v.city} maxLength={60} placeholder={t('pfCityPlaceholder')} onChange={(e) => set({ ...v, city: e.target.value })} />
        <p className="t-s mute">{t('pfBrand')}</p></section>
      <section className="stack"><div className="stack-s"><h2 className="d-m">{t('pfPhotos')}</h2><p className="mute measure">{t('pfPhotosText', { min: PROFILE_MIN, max: PROFILE_MAX })}</p></div>
        {n > 0 && <Order photos={v.photos} set={(photos) => set({ ...v, photos })} />}
        <div className="row wrap" style={{ gap: '8px 20px' }}><button type="button" className="btn quiet" onClick={() => setPicking(true)}>{t(n ? 'pfMore' : 'pfPick')}</button><span className="mute num">{t('pfCount', { n, max: PROFILE_MAX })}</span></div></section>
      <section className="pf-in"><h2 className="d-m" style={{ marginBottom: 12 }}>{t('pfShow')}</h2>
        {ask ? <Check checked={agreed} onChange={(e) => setAgreed(e.target.checked)}>{t('pfConsent')}</Check> : saved.consentAt && n > 0 && <p className="mute num" style={{ padding: '10px 0' }}>{t('pfConsented', { date: dayText(saved.consentAt, l) })}</p>}
        <Switch label={t('pfOn')} hint={n < PROFILE_MIN ? t(saved.enabled ? 'pfHidden' : 'pfNeed', { min: PROFILE_MIN }) : t('pfOnHint')} checked={v.enabled} disabled={!v.enabled && !saved.enabled && n < PROFILE_MIN} onChange={(e) => set({ ...v, enabled: e.target.checked })} /></section>
      {error && <Alert>{error}</Alert>}
      <div className="row wrap" style={{ gap: '8px 24px' }}><button className="btn" aria-busy={busy}>{tc('save')}</button>{dirty ? <span className="mute t-s">{t('pfUnsaved')}</span> : n > 0 && <a className="link" href={saved.enabled ? saved.url! : '/s/preview'} target="_blank" rel="noopener">{t(saved.enabled ? 'pfSee' : 'pfPreview')}</a>}</div>
    </form></>
}

/** Drag with a mouse, or the arrows under each photo with anything else. */
function Order({ photos, set }: { photos: Pick[]; set: (p: Pick[]) => void }) {
  const t = useTranslations('studio'), [drag, setDrag] = useState<number | null>(null), [over, setOver] = useState<number | null>(null), [said, say] = useState(''), focus = useRef<string | null>(null), box = useRef<HTMLUListElement>(null)
  const move = (from: number, to: number) => { const x = [...photos], [p] = x.splice(from, 1); x.splice(to, 0, p!); set(x); say(t('pfMoved', { i: to + 1, n: x.length })) }
  // Moving a node drops the focus, so it is given back to the arrow that was pressed.
  useEffect(() => { if (!focus.current) return; const b = box.current?.querySelector<HTMLButtonElement>(focus.current); (b?.disabled ? b.parentElement!.querySelector<HTMLButtonElement>('button:not([disabled])') : b)?.focus(); focus.current = null }, [photos])
  const step = (i: number, d: 1 | -1) => { focus.current = `[data-id="${photos[i]!.id}"] .${d > 0 ? 'n' : 'p'}`; move(i, i + d) }
  return <><ul className="pf-order" ref={box}>{photos.map((p, i) => <li key={p.id} data-id={p.id} data-over={(over === i && drag !== i) || undefined} data-drag={drag === i || undefined} draggable onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', p.name); setDrag(i) }} onDragOver={(e) => { if (drag === null) return; e.preventDefault(); setOver(i) }} onDrop={(e) => { if (drag === null) return; e.preventDefault(); if (drag !== i) move(drag, i); setDrag(null); setOver(null) }} onDragEnd={() => { setDrag(null); setOver(null) }}>
    <div className="pic"><Photo k={p.k} r={p.r} h={p.h} sizes="180px" use={['t', 'm']} alt={t('photoOf', { name: p.name })} />{i === 0 && <span className="tag">{t('pfCover')}</span>}</div>
    <div className="row" style={{ gap: 0, justifyContent: 'space-between' }}><button type="button" className="icon p" disabled={i === 0} aria-label={t('pfBack', { name: p.name })} onClick={() => step(i, -1)}><ArrowLeft size={20} strokeWidth={1.5} /></button><button type="button" className="icon n" disabled={i === photos.length - 1} aria-label={t('pfForward', { name: p.name })} onClick={() => step(i, 1)}><ArrowRight size={20} strokeWidth={1.5} /></button><button type="button" className="icon" aria-label={t('pfRemove', { name: p.name })} onClick={() => set(photos.filter((x) => x.id !== p.id))}><X size={20} strokeWidth={1.5} /></button></div></li>)}</ul><span className="sr" aria-live="polite">{said}</span></>
}

function Picker({ albums, photos, onDone, onClose }: { albums: ProfileData['albums']; photos: Pick[]; onDone: (p: Pick[]) => void; onClose: () => void }) {
  const t = useTranslations('studio'), tc = useTranslations('common'), l = useLocale(), toast = useToast(), text = useErrorText(), open = albums.filter((a) => a.photos), [album, setAlbum] = useState(open[0]?.id ?? ''), [list, setList] = useState<Pick[] | null>(null), [chosen, setChosen] = useState(photos)
  const picked = useMemo(() => new Set(chosen.map((p) => p.id)), [chosen])
  useEffect(() => { scrollTo({ top: 0, behavior: 'instant' }) }, [])
  useEffect(() => { if (!album) return; let live = true; setList(null); api<Pick[]>('GET', `/studio/profile/albums/${album}/photos`).then((x) => live && setList(x), (e) => toast(text(e))); return () => { live = false } }, [album, toast, text])
  const change = (fn: (s: Set<string>) => Set<string>) => { const next = fn(picked), added = (list ?? []).filter((p) => next.has(p.id) && !picked.has(p.id)), all = [...chosen.filter((p) => next.has(p.id)), ...added]; if (all.length > PROFILE_MAX) toast(t('pfFull', { max: PROFILE_MAX })); setChosen(all.slice(0, PROFILE_MAX)) }
  return <><div className="st-title"><div className="stack-s"><h1 className="d-l">{t('pfPick')}</h1><p className="mute measure">{t('pfPickText')}</p></div></div>
    {open.length ? <><div style={{ maxWidth: 420, marginBottom: 24 }}><Select label={t('pfAlbum')} value={album} onChange={(e) => setAlbum(e.target.value)}>{albums.map((a) => <option key={a.id} value={a.id} disabled={!a.photos}>{title(a, l)}, {dayText(a.eventDate, l)}{a.pin ? ` (${t('pfPin')})` : ''}</option>)}</Select></div>{list ? <Grid items={list} picked={picked} setPicked={change} /> : <div className="sk" style={{ height: 320 }} />}</> : <p className="t-l">{t('pfNoPhotos')}</p>}
    <div className="dock"><button type="button" className="btn" onClick={() => onDone(chosen)}>{tc('done')}</button><button type="button" className="btn quiet" onClick={onClose}>{tc('cancel')}</button><span className="mute num" role="status">{t('pfCount', { n: chosen.length, max: PROFILE_MAX })}</span></div></>
}
