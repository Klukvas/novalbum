'use client'
import { useLocale, useTranslations } from 'next-intl'
import { useState } from 'react'
import { api } from '@/lib/api'
import { dayText, title } from '@/lib/format'
import { Confirm, Select, useErrorText, useToast } from '@/ui/controls'
import { useStudio } from './shell'
export interface LeadRow { id: string; name: string; contact: string; eventType: string | null; eventDate: string | null; message: string | null; status: 'NEW' | 'IN_PROGRESS' | 'CLOSED'; createdAt: string; album: { id: string; nameA: string; nameB: string | null } | null }
export function Leads({ initial }: { initial: LeadRow[] }) {
  const [rows, set] = useState(initial), [f, setF] = useState<'ALL' | LeadRow['status']>('ALL'), t = useTranslations('studio'), tc = useTranslations('common'), l = useLocale(), { refresh } = useStudio(), toast = useToast(), text = useErrorText()
  const status = async (id: string, s: LeadRow['status']) => { const was = rows; set(rows.map((r) => (r.id === id ? { ...r, status: s } : r))); try { await api('PUT', `/studio/leads/${id}`, { status: s }); refresh() } catch (e) { set(was); toast(text(e)) } }
  const list = rows.filter((r) => f === 'ALL' || r.status === f)
  if (!rows.length) return <div className="empty"><h1 className="d-l">{t('leadsEmpty')}</h1><p className="t-l mute">{t('leadsEmptyText')}</p></div>
  return <><div className="st-title"><h1 className="d-l">{t('leads')}</h1></div><div className="tabs" role="tablist">{(['ALL', 'NEW', 'IN_PROGRESS', 'CLOSED'] as const).map((x) => <button type="button" key={x} role="tab" className="tab" aria-selected={f === x} onClick={() => setF(x)}>{t(`ls${x}`)}<span className="num" style={{ fontWeight: 400 }}>{x === 'ALL' ? rows.length : rows.filter((r) => r.status === x).length}</span></button>)}</div>
    {list.map((r) => <article className="row-li lead" key={r.id}><div className="stack-s" style={{ minWidth: 0 }}><h2 className="d-m">{r.name}</h2><p><a className="link" href={r.contact.includes('@') ? `mailto:${r.contact}` : `tel:${r.contact.replace(/[^\d+]/g, '')}`}>{r.contact}</a></p><p className="mute num">{[r.eventType, r.eventDate && dayText(r.eventDate, l)].filter(Boolean).join(', ')}</p>{r.message && <p className="measure" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{r.message}</p>}<p className="mute num t-s">{dayText(r.createdAt, l)}{r.album && `, ${t('leadFrom', { album: title(r.album, l) })}`}</p></div>
      <div className="stack-s"><Select label={t('leadStatus')} value={r.status} onChange={(e) => void status(r.id, e.target.value as 'NEW')}>{(['NEW', 'IN_PROGRESS', 'CLOSED'] as const).map((s) => <option key={s} value={s}>{t(`ls${s}`)}</option>)}</Select><Confirm className="link" ask={tc('sure')} onConfirm={() => void api('DELETE', `/studio/leads/${r.id}`).then(() => { set(rows.filter((x) => x.id !== r.id)); refresh() })}>{tc('delete')}</Confirm></div></article>)}</>
}
