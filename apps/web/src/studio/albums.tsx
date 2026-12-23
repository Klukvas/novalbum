'use client'
import Link from 'next/link'
import { Plus } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { useState } from 'react'
import { AND, dayText, num, title } from '@/lib/format'
import { Photo } from '@/ui/tile'
import type { AlbumRow } from './types'

export const Title = ({ a, l }: { a: { nameA: string; nameB: string | null }; l: string }) => <>{a.nameA}{a.nameB && <> <i>{AND[l as 'uk']}</i> {a.nameB}</>}</>
export function Albums({ albums }: { albums: AlbumRow[] }) {
  const t = useTranslations('studio'), l = useLocale(), [q, setQ] = useState(''), base = `/${l}/studio`
  const list = albums.filter((a) => `${title(a, l)} ${dayText(a.eventDate, l)}`.toLowerCase().includes(q.trim().toLowerCase())), [first, ...rest] = list
  const meta = (a: AlbumRow) => (a.photographer + a.guests ? t('listMeta', { date: dayText(a.eventDate, l), p: num(a.photographer, l), g: num(a.guests, l) }) : t('listNew', { date: dayText(a.eventDate, l) }))
  const make = <Link className="btn" href={`${base}/new`}><Plus size={20} strokeWidth={1.5} />{t('newAlbum')}</Link>
  if (!albums.length) return <div className="empty"><h1 className="d-l">{t('noAlbums')}</h1><p className="t-l mute">{t('noAlbumsText')}</p>{make}</div>
  return <><div className="st-title"><h1 className="d-l">{t('albums')}</h1><div className="st-actions">{albums.length > 3 && <input className="input" style={{ width: 240 }} type="search" aria-label={t('find')} placeholder={t('find')} value={q} onChange={(e) => setQ(e.target.value)} />}{make}</div></div>
    {!first ? <p className="t-l mute">{t('nothingFound')}</p> : <div className="alb">
      <Link className="first stack-s" href={`${base}/albums/${first.id}`}><div className="pic">{first.cover && <Photo {...first.cover} sizes="(min-width:768px) 55vw, 100vw" use={['g', 'l']} eager />}</div><div className="row between wrap" style={{ gap: '4px 16px' }}><h2 className="d-m">{title(first, l)}</h2><span className="mute num">{meta(first)}</span></div></Link>
      <div>{rest.map((a) => <Link className="li" key={a.id} href={`${base}/albums/${a.id}`}><div className="pic">{a.cover && <Photo {...a.cover} sizes="104px" use={['t']} />}</div><div style={{ minWidth: 0 }}><h2 className="d-m" style={{ fontSize: 21 }}>{title(a, l)}</h2><p className="mute num t-s">{meta(a)}</p></div></Link>)}</div></div>}</>
}
