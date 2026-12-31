'use client'
import Link from 'next/link'
import { Plus, X } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { useState, useSyncExternalStore } from 'react'
import { useConfig } from '@/lib/config'
import { AND, dayText, num, title } from '@/lib/format'
import { Photo } from '@/ui/tile'
import { logoHintKey, showLogoHint } from './kind'
import { useStudio } from './shell'
import type { AlbumRow } from './types'

export const Title = ({ a, l }: { a: { nameA: string; nameB: string | null }; l: string }) => <>{a.nameA}{a.nameB && <> <i>{AND[l as 'uk']}</i> {a.nameB}</>}</>
export function Albums({ albums }: { albums: AlbumRow[] }) {
  const t = useTranslations('studio'), l = useLocale(), [q, setQ] = useState(''), base = `/${l}/studio`, { demo } = useConfig()
  const list = albums.filter((a) => `${title(a, l)} ${dayText(a.eventDate, l)}`.toLowerCase().includes(q.trim().toLowerCase())), [first, ...rest] = list
  const meta = (a: AlbumRow) => (a.photographer + a.guests ? t('listMeta', { date: dayText(a.eventDate, l), p: num(a.photographer, l), g: num(a.guests, l) }) : t('listNew', { date: dayText(a.eventDate, l) }))
  const make = <Link className="btn" href={`${base}/new`}><Plus size={20} strokeWidth={1.5} />{t('newAlbum')}</Link>
  // A calm start: one sentence, one button, and the sample album when there is one.
  if (!albums.length) return <><LogoHint /><div className="empty"><h1 className="d-l">{t('noAlbums')}</h1><p className="t-l mute">{t('noAlbumsText')}</p><div className="row wrap" style={{ gap: 12 }}>{make}{demo && <a className="btn quiet" href={`/a/${demo}`} target="_blank" rel="noopener">{t('demoOpen')}</a>}</div></div></>
  return <><LogoHint /><div className="st-title"><h1 className="d-l">{t('albums')}</h1><div className="st-actions">{albums.length > 3 && <input className="input" style={{ width: 240 }} type="search" aria-label={t('find')} placeholder={t('find')} value={q} onChange={(e) => setQ(e.target.value)} />}{make}</div></div>
    {!first ? <p className="t-l mute">{t('nothingFound')}</p> : <div className="alb">
      <Link className="first stack-s" href={`${base}/albums/${first.id}`}><div className="pic">{first.cover && <Photo {...first.cover} sizes="(min-width:768px) 55vw, 100vw" use={['g', 'l']} eager />}</div><div className="row between wrap" style={{ gap: '4px 16px' }}><h2 className="d-m">{title(first, l)}</h2><span className="mute num">{meta(first)}</span></div></Link>
      <div>{rest.map((a) => <Link className="li" key={a.id} href={`${base}/albums/${a.id}`}><div className="pic">{a.cover && <Photo {...a.cover} sizes="104px" use={['t']} />}</div><div style={{ minWidth: 0 }}><h2 className="d-m" style={{ fontSize: 21 }}>{title(a, l)}</h2><p className="mute num t-s">{meta(a)}</p></div></Link>)}</div></div>}</>
}

const hintStore = new Set<() => void>()
const read = (key: string) => { try { return localStorage.getItem(key) === '1' } catch { return false } }
/** The studio's look is a hint now, not a step: closed for good in this browser, never shown once there is a logo or to a host. */
function LogoHint() {
  const { me } = useStudio(), t = useTranslations('studio'), tc = useTranslations('common'), l = useLocale(), key = logoHintKey(me.id)
  // Hidden until the browser says it was not closed, so a closed hint never flashes in.
  const closed = useSyncExternalStore((f) => { hintStore.add(f); return () => hintStore.delete(f) }, () => read(key), () => true)
  if (!showLogoHint(me, closed)) return null
  const close = () => { try { localStorage.setItem(key, '1') } catch {} hintStore.forEach((f) => f()) }
  return <div className="nudge"><Link className="link" href={`/${l}/studio/brand`}>{t('logoNudge')}</Link><button type="button" className="icon" aria-label={tc('close')} onClick={close}><X size={20} strokeWidth={1.5} /></button></div>
}
