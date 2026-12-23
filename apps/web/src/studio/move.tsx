'use client'
import { X } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { useState } from 'react'
import { api } from '@/lib/api'
import { bytes, num } from '@/lib/format'
import { flag } from '@/lib/prefs'
import { Alert, Confirm, Field, useAction, useErrorText } from '@/ui/controls'
import { Sheet } from '@/ui/sheet'
import type { AlbumFull } from './types'

export const moving = (a: AlbumFull) => a.import?.status === 'QUEUED' || a.import?.status === 'RUNNING'
export function MoveSheet({ a, open, onClose, onChange }: { a: AlbumFull; open: boolean; onClose: () => void; onChange: () => Promise<void> }) {
  const t = useTranslations('studio'), act = useAction(), [url, setUrl] = useState('')
  return <Sheet open={open} onClose={onClose} label={t('moveTitle')}><form className="stack" onSubmit={(e) => { e.preventDefault(); void act.run(async () => { await api('POST', `/studio/albums/${a.id}/imports`, { url: url.trim() }); setUrl(''); onClose(); await onChange() }) }}>
    <div className="stack-s" style={{ paddingRight: 40 }}><h2 className="d-m">{t('moveTitle')}</h2><p className="mute">{t('moveText')}</p></div>
    <Field label={t('moveLink')} value={url} required inputMode="url" autoComplete="off" autoFocus placeholder="https://" hint={t(a.driveImport ? 'moveHintDrive' : 'moveHintZip')} error={act.error} onChange={(e) => { setUrl(e.target.value); act.setError(null) }} />
    <button className="btn" aria-busy={act.busy} disabled={!url.trim()}>{t('moveStart')}</button></form></Sheet>
}
/** Lives on the server, so the card says the same thing in every tab and after coming back tomorrow. */
export function MoveCard({ a, onChange, onAgain }: { a: AlbumFull; onChange: () => Promise<void>; onAgain: () => void }) {
  const t = useTranslations('studio'), tc = useTranslations('common'), l = useLocale(), act = useAction(), text = useErrorText(), i = a.import, key = `moved:${i?.id}`, [gone, setGone] = useState(() => typeof window !== 'undefined' && flag.get(key)), [all, setAll] = useState(false)
  if (!i || gone) return null
  const seen = i.added + i.duplicates + i.failed, run = moving(a), share = i.total ? seen / i.total : i.size ? (i.loaded / i.size) * 0.98 : 0
  if (run) return <section className="move" aria-live="polite"><div className="row between top"><div><h2 className="t-b">{t(i.total ? 'moveRunning' : i.loaded ? 'moveLoading' : 'moveWaiting')}</h2><p className="mute num">{i.total ? t('moveOf', { done: num(seen, l), total: num(i.total, l) }) : i.loaded ? (i.size ? t('moveOf', { done: bytes(i.loaded, l), total: bytes(i.size, l) }) : bytes(i.loaded, l)) : '\u00a0'}</p></div>
    <Confirm className="link" ask={t('moveStopAsk')} onConfirm={() => void act.run(async () => { await api('DELETE', `/studio/albums/${a.id}/imports/active`); await onChange() })}>{t('moveStop')}</Confirm></div>
    <div className="bar" role="progressbar" aria-label={t('moveRunning')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share * 100)}><i style={{ transform: `scaleX(${share})` }} /></div></section>
  const facts = [i.added && t('moveAdded', { n: num(i.added, l) }), i.duplicates && t('moveHad', { n: num(i.duplicates, l) }), i.failed && t('moveSkipped', { n: num(i.failed, l) })].filter(Boolean)
  return <section className="move"><div className="row between top"><div className="stack-s"><h2 className="t-b">{t(i.status === 'DONE' ? 'moveDone' : i.status === 'CANCELED' ? 'moveStopped' : 'moveFailed')}</h2>{facts.length > 0 && <p className="mute num">{facts.join('. ')}</p>}{i.error && <Alert>{text(i.error)}</Alert>}</div><button type="button" className="icon" style={{ margin: '-10px -10px 0 0' }} aria-label={tc('close')} onClick={() => { flag.set(key); setGone(true) }}><X strokeWidth={1.5} size={20} /></button></div>
    <div className="row wrap" style={{ gap: '0 20px' }}>{i.status !== 'DONE' && <button type="button" className="link" onClick={onAgain}>{t('moveAgain')}</button>}{i.problems.length > 0 && !all && <button type="button" className="link" onClick={() => setAll(true)}>{t('moveWhich')}</button>}</div>
    {all && <ul className="move-list">{i.problems.map((p, n) => <li key={n}><span className="ell">{p.name}</span><span className="mute t-s">{text(p.reason)}</span></li>)}</ul>}</section>
}
