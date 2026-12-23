'use client'
import Link from 'next/link'
import { useLocale, useTranslations } from 'next-intl'
import { useState } from 'react'
import { api } from '@/lib/api'
import { dayText, money, num, title } from '@/lib/format'
import { useErrorText, useToast } from '@/ui/controls'

interface Sum { currency: string; amount: number }
interface Count { visitors: number; views: number; uploads: number; leads: number; won: number; sums: Sum[] }
export interface ReportData { period: 'month' | 'year' | 'all'; total: Count; albums: (Count & { id: string; nameA: string; nameB: string | null; eventDate: string })[] }

export function Report({ initial }: { initial: ReportData }) {
  const [d, set] = useState(initial), t = useTranslations('studio'), l = useLocale(), toast = useToast(), text = useErrorText()
  const pick = (period: ReportData['period']) => void api<ReportData>('GET', `/studio/report?period=${period}`).then(set, (e) => toast(text(e)))
  const sums = (s: Sum[]) => s.map((x) => money(x.amount, x.currency, l)).join(' + ')
  const cols = [['visitors', 'rpGuests'], ['views', 'rpViews'], ['uploads', 'rpUploads'], ['leads', 'rpLeads'], ['won', 'rpWon']] as const
  return <>
    <div className="st-title"><div className="stack-s"><h1 className="d-l">{t('reportTitle')}</h1></div><div className="seg" role="group" aria-label={t('reportPeriod')} style={{ width: 340, maxWidth: '100%' }}>{(['month', 'year', 'all'] as const).map((p) => <button type="button" key={p} aria-pressed={d.period === p} onClick={() => pick(p)}>{t(`rp_${p}`)}</button>)}</div></div>
    {!d.albums.length && !d.total.leads ? <div className="empty"><h2 className="d-l">{t('reportEmpty')}</h2><p className="t-l mute">{t('reportEmptyText')}</p></div> : <>
      <dl className="facts">{cols.filter(([k]) => k !== 'views').map(([k, label]) => <div key={k}><dt className="mute">{t(label)}</dt><dd className="num">{num(d.total[k], l)}</dd></div>)}</dl>
      <p className="t-l" style={{ padding: '20px 0 40px' }}>{d.total.sums.length ? t.rich('reportSum', { sum: sums(d.total.sums), b: (c) => <b className="t-b num">{c}</b> }) : <>{t('reportNoSum')} <Link className="link" href={`/${l}/studio/leads`}>{t('leads')}</Link></>}</p>
      <div className="scroll" tabIndex={0} role="region" aria-label={t('reportByAlbum')}><table className="rep num"><thead><tr><th>{t('albums')}</th>{cols.map(([k, label]) => <th key={k}>{t(label)}</th>)}<th>{t('rpSum')}</th></tr></thead>
        <tbody>{d.albums.map((a) => <tr key={a.id}><th scope="row"><Link href={`/${l}/studio/albums/${a.id}`}>{title(a, l)}</Link><span className="mute t-s">{dayText(a.eventDate, l)}</span></th>{cols.map(([k, label]) => <td key={k} data-label={t(label)}>{num(a[k], l)}</td>)}<td data-label={t('rpSum')}>{sums(a.sums) || <span className="mute">0</span>}</td></tr>)}</tbody></table></div>
    </>}
  </>
}
