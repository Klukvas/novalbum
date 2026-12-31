'use client'
import { useLocale, useTranslations } from 'next-intl'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { LOCALES } from '@app/shared/dist/constants'
import { api } from '@/lib/api'
import { Alert, Field, Select, useAction, useToast } from '@/ui/controls'
import { Phone } from './brand'
import { QrLookSheet, qrV } from './qr-look'
import { InviteSheet, QrActions } from './share'
import { useStudio } from './shell'
import type { AlbumFull } from './types'

const LANG = { uk: 'Українська', pl: 'Polski', en: 'English' }
/** One short form for everybody, then the album's QR at once. The cover comes later from the album page, the studio's look from the brand page. */
export function Wizard() {
  const { me, refresh } = useStudio(), t = useTranslations('studio'), l = useLocale(), r = useRouter(), a = useAction(), toast = useToast()
  const [id, setId] = useState<string | null>(null), [album, setAlbum] = useState<AlbumFull | null>(null), [invite, setInvite] = useState(false), [look, setLook] = useState(false)
  const [v, setV] = useState({ nameA: '', nameB: '', eventDate: '', locale: (me.template?.locale ?? l) as string })
  const ready = async (aid: string) => { setAlbum(await api<AlbumFull>('GET', `/studio/albums/${aid}`)); refresh() }
  // An album already made by a press whose answer was lost is updated, not made twice.
  const create = () => a.run(async () => {
    const aid = id ?? (await api<{ id: string }>('POST', '/studio/albums', { ...v, nameB: v.nameB || null })).id
    if (id) await api('PUT', `/studio/albums/${id}`, { nameA: v.nameA, nameB: v.nameB || null, eventDate: v.eventDate })
    setId(aid)
    await ready(aid)
  })
  const head = (title: string, text?: string) => <div className="stack-s" style={{ marginBottom: 28 }}><h1 className="d-l">{title}</h1>{text && <p className="mute t-l measure">{text}</p>}</div>
  const preview = <div className="side-img"><Phone b={me.brand} a={{ nameA: v.nameA || t('nameSampleA'), nameB: v.nameA ? v.nameB || null : t('nameSampleB'), cover: null }} /></div>
  if (!album) return <div className="steps"><form onSubmit={(e) => { e.preventDefault(); void create() }}>{head(t('w1Title'), me.template ? t('tplUsed') : undefined)}<div className="stack" style={{ gap: 20 }}>
    <Field label={t('nameA')} required maxLength={40} value={v.nameA} onChange={(e) => setV({ ...v, nameA: e.target.value })} autoFocus /><Field label={t('nameB')} maxLength={40} value={v.nameB} hint={t('nameBHint')} onChange={(e) => setV({ ...v, nameB: e.target.value })} />
    <div className="row top"><div className="grow"><Field label={t('date')} type="date" required value={v.eventDate} onChange={(e) => setV({ ...v, eventDate: e.target.value })} /></div><div className="grow"><Select label={t('albumLang')} value={v.locale} onChange={(e) => setV({ ...v, locale: e.target.value })}>{LOCALES.map((x) => <option key={x} value={x}>{LANG[x]}</option>)}</Select></div></div>
    {a.error && <Alert>{a.error}</Alert>}<button className="btn" style={{ justifySelf: 'start', minWidth: 160 }} aria-busy={a.busy}>{t('newAlbum')}</button></div></form>{preview}</div>
  return <div className="steps"><div>{head(t('w3Title'), t('w3Text'))}<div className="stack-l"><div className="qrbox" style={{ width: 'min(260px,70vw)', padding: 0 }}><img src={`/api/studio/albums/${album.id}/qr.svg${qrV(album)}`} alt={album.link} /></div><QrActions album={album} big onInvite={() => setInvite(true)} onLook={() => setLook(true)} /><button type="button" className="link" onClick={() => r.push(`/${l}/studio/albums/${album.id}`)}>{t('openAlbum')}</button></div></div>{preview}
    <QrLookSheet album={album} open={look} onClose={() => setLook(false)} onSaved={() => void ready(album.id)} />
    <InviteSheet album={album} open={invite} onClose={() => setInvite(false)} onChange={() => void ready(album.id)} onReset={() => void ready(album.id).then(() => toast(t('inviteResetDone')))} /></div>
}
