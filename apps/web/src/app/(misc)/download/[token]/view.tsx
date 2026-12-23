'use client'
import { Download } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { useEffect, useState } from 'react'
import { api } from '@/lib/api'
import { bytes, dayText } from '@/lib/format'
import { Message } from '@/ui/message'

export interface ExportView { status: 'QUEUED' | 'RUNNING' | 'READY' | 'FAILED' | 'EXPIRED'; total: number; done: number; expiresAt: string; title: string; album: string; parts: { bytes: number; files: number; url: string }[] }
export function Archive({ token, initial }: { token: string; initial: ExportView }) {
  const [e, setE] = useState(initial), t = useTranslations('zip'), locale = useLocale(), working = !['READY', 'FAILED', 'EXPIRED'].includes(e.status)
  useEffect(() => { if (!working) return; const i = setInterval(() => api<ExportView>('GET', `/exports/${token}`).then(setE, () => {}), 2000); return () => clearInterval(i) }, [working, token])
  const back = <a className="link" href={`/a/${e.album}`}>{e.title}</a>
  if (e.status === 'EXPIRED') return <Message title={t('expired')} text={t('expiredText')}>{back}</Message>
  if (e.status === 'FAILED') return <Message title={t('failed')} text={t('failedText')}>{back}</Message>
  if (working) return <Message title={t('working')} text={<span className="num" aria-live="polite">{t('workingText', { done: e.done, total: e.total })}</span>}><div className="bar" role="progressbar" aria-label={t('working')} aria-valuemin={0} aria-valuemax={e.total} aria-valuenow={e.done}><i style={{ transform: `scaleX(${e.total ? e.done / e.total : 0})` }} /></div>{back}</Message>
  return <Message title={t('ready')} text={t('readyText', { date: dayText(e.expiresAt, locale) })}>
    <div className="stack-s">{e.parts.map((p, i) => <a className="btn" key={i} href={p.url} style={{ justifyContent: 'space-between' }}><span className="row" style={{ gap: 8 }}><Download size={20} strokeWidth={1.5} />{e.parts.length > 1 ? t('part', { i: i + 1, n: e.parts.length }) : t('one')}</span><span className="num">{bytes(p.bytes, locale)}</span></a>)}</div>{back}</Message>
}
