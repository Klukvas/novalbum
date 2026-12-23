'use client'
import { useLocale, useTranslations } from 'next-intl'
import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { LOCALES } from '@app/shared/dist/constants'
import { api } from '@/lib/api'
import { ACCEPT } from '@/lib/uploader'
import { Alert, Field, Select, useAction, useToast } from '@/ui/controls'
import { Accent, Logo, payload, Phone } from './brand'
import { InviteSheet, QrActions } from './share'
import { useStudio } from './shell'
import type { AlbumFull } from './types'

const LANG = { uk: 'Українська', pl: 'Polski', en: 'English' }
export function Wizard() {
  const { me, uploader, refresh } = useStudio(), t = useTranslations('studio'), ta = useTranslations('auth'), tc = useTranslations('common'), l = useLocale(), r = useRouter(), a = useAction(), toast = useToast()
  const [first] = useState(!me.onboarded), [step, setStep] = useState(1), [id, setId] = useState<string | null>(null), [album, setAlbum] = useState<AlbumFull | null>(null), [invite, setInvite] = useState(false)
  const [v, setV] = useState({ nameA: '', nameB: '', eventDate: '', locale: (me.template?.locale ?? l) as string }), [cover, setCover] = useState<{ file: File; url: string } | null>(null), [over, setOver] = useState(false), [b, setB] = useState(me.brand)
  useEffect(() => () => { if (cover) URL.revokeObjectURL(cover.url) }, [cover])
  const choose = (f?: File) => { if (f && (f.type.startsWith('image/') || /\.hei[cf]$/i.test(f.name))) setCover({ file: f, url: URL.createObjectURL(f) }) }
  const ready = async (aid: string) => { setAlbum(await api<AlbumFull>('GET', `/studio/albums/${aid}`)); setStep(3); refresh() }
  const create = () => a.run(async () => {
    const aid = id ?? (await api<{ id: string }>('POST', '/studio/albums', { ...v, nameB: v.nameB || null })).id
    if (id) await api('PUT', `/studio/albums/${id}`, { nameA: v.nameA, nameB: v.nameB || null, eventDate: v.eventDate })
    setId(aid)
    if (cover) { const up = uploader(aid), off = up.subscribe(() => { const e = up.snapshot().entries.find((x) => x.file === cover.file); if (e?.state === 'done' || e?.state === 'duplicate') { off(); void api('PUT', `/studio/albums/${aid}`, { coverId: e.photoId }).catch(() => {}) } }); if (!up.snapshot().entries.some((x) => x.file === cover.file)) up.add([cover.file]) }
    if (first) setStep(2); else await ready(aid)
  })
  const head = (title: string, text?: string) => <div className="stack-s" style={{ marginBottom: 28 }}>{first && <p className="mute num">{t('step', { n: step })}</p>}<h1 className="d-l">{title}</h1>{text && <p className="mute t-l measure">{text}</p>}</div>
  const preview = <div className="side-img"><Phone b={b} src={cover?.url} a={{ nameA: v.nameA || t('nameSampleA'), nameB: v.nameA ? v.nameB || null : t('nameSampleB'), cover: null }} /></div>
  if (step === 1) return <div className="steps"><form onSubmit={(e) => { e.preventDefault(); void create() }}>{head(t('w1Title'), me.template ? t('tplUsed') : undefined)}<div className="stack" style={{ gap: 20 }}>
    <Field label={t('nameA')} required maxLength={40} value={v.nameA} onChange={(e) => setV({ ...v, nameA: e.target.value })} autoFocus /><Field label={t('nameB')} maxLength={40} value={v.nameB} hint={t('nameBHint')} onChange={(e) => setV({ ...v, nameB: e.target.value })} />
    <div className="row top"><div className="grow"><Field label={t('date')} type="date" required value={v.eventDate} onChange={(e) => setV({ ...v, eventDate: e.target.value })} /></div><div className="grow"><Select label={t('albumLang')} value={v.locale} onChange={(e) => setV({ ...v, locale: e.target.value })}>{LOCALES.map((x) => <option key={x} value={x}>{LANG[x]}</option>)}</Select></div></div>
    <div className="field"><span className="lab">{t('cover')}</span><label className="dropbox" style={over ? { borderStyle: 'solid' } : undefined} onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); choose(e.dataTransfer.files[0]) }}>{cover ? <img src={cover.url} alt={cover.file.name} /> : <span className="stack-s" style={{ gap: 4 }}><span>{t('coverDrop')}</span><span className="t-s mute">{t('coverLater')}</span></span>}<input className="sr" type="file" accept={ACCEPT.split(',').filter((x) => !x.includes('video') && x !== '.mov').join(',')} aria-label={t('cover')} onChange={(e) => choose(e.target.files?.[0])} /></label></div>
    {a.error && <Alert>{a.error}</Alert>}<button className="btn" style={{ justifySelf: 'start', minWidth: 160 }} aria-busy={a.busy}>{tc('next')}</button></div></form>{preview}</div>
  if (step === 2) return <div className="steps"><form onSubmit={(e) => { e.preventDefault(); void a.run(async () => { await api('PUT', '/studio/brand', payload(b)); await ready(id!) }) }}>{head(t('w2Title'), t('w2Text'))}<div className="stack" style={{ gap: 24 }}>
    <Field label={ta('studio')} required maxLength={80} value={b.studioName} onChange={(e) => setB({ ...b, studioName: e.target.value })} /><Logo b={b} set={setB} /><Accent b={b} set={setB} /><Field label={t('link')} placeholder="@studio" value={b.linkUrl ?? ''} onChange={(e) => setB({ ...b, linkUrl: e.target.value })} />
    {a.error && <Alert>{a.error}</Alert>}<div className="row"><button className="btn" style={{ minWidth: 160 }} aria-busy={a.busy}>{tc('next')}</button><button type="button" className="link" onClick={() => void a.run(() => ready(id!))}>{t('skip')}</button></div></div></form>{preview}</div>
  return album && <div className="steps"><div>{head(t('w3Title'), t('w3Text'))}<div className="stack-l"><div className="qrbox" style={{ width: 'min(260px,70vw)', padding: 0 }}><img src={`/api/studio/albums/${album.id}/qr.svg`} alt={album.link} /></div><QrActions album={album} big onInvite={() => setInvite(true)} /><button type="button" className="link" onClick={() => r.push(`/${l}/studio/albums/${album.id}`)}>{t('openAlbum')}</button></div></div>{preview}
    <InviteSheet album={album} open={invite} onClose={() => setInvite(false)} onChange={() => void ready(album.id)} onReset={() => void ready(album.id).then(() => toast(t('inviteResetDone')))} /></div>
}
