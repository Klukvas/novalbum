'use client'
import { Copy, Download } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { useCallback, useEffect, useState } from 'react'
import { api } from '@/lib/api'
import { dayText } from '@/lib/format'
import { Confirm, Field, useAction, useToast } from '@/ui/controls'

interface Key { id: string; createdAt: string; usedAt: string | null }
export function Lightroom() {
  const t = useTranslations('studio'), l = useLocale(), a = useAction(), toast = useToast(), [keys, setKeys] = useState<Key[]>([]), [fresh, setFresh] = useState<string | null>(null), path = '/studio/lightroom'
  const load = useCallback(() => api<Key[]>('GET', path).then(setKeys, () => {}), [])
  useEffect(() => { void load() }, [load])
  const icon = { size: 18, strokeWidth: 1.5 }
  return <section id="lightroom"><h2 className="d-m">Lightroom Classic</h2><div className="stack"><p className="mute">{t('lrText')}</p>
    <ol className="steps-n">{(['lrStep1', 'lrStep2', 'lrStep3'] as const).map((k) => <li key={k}>{t(k)}</li>)}</ol>
    <div className="row wrap" style={{ gap: 8 }}><a className="btn quiet" href="/api/studio/lightroom/plugin.zip" download><Download {...icon} />{t('lrGet')}</a><button type="button" className="btn quiet" aria-busy={a.busy} onClick={() => void a.run(async () => { setFresh((await api<{ key: string }>('POST', path)).key); await load() })}>{t('lrNew')}</button></div>
    {fresh && <div className="stack-s"><Field label={t('lrKey')} value={fresh} readOnly hint={t('lrKeyHint')} onFocus={(e) => e.target.select()} /><div><button type="button" className="btn" onClick={() => void navigator.clipboard.writeText(fresh).then(() => toast(t('lrCopied')), () => {})}><Copy {...icon} />{t('lrCopy')}</button></div></div>}
    {a.error && <p className="msg" role="alert">{a.error}</p>}
    {keys.length > 0 && <ul>{keys.map((k) => <li className="row between wrap" key={k.id} style={{ borderBottom: '1px solid var(--line)', gap: '0 16px' }}><span>{t('lrSince', { date: dayText(k.createdAt, l) })} <span className="mute t-s num">{k.usedAt ? t('lrUsed', { date: dayText(k.usedAt, l) }) : t('lrUnused')}</span></span><Confirm className="link" ask={t('lrDropAsk')} onConfirm={() => void a.run(async () => { await api('DELETE', `${path}/${k.id}`); setFresh(null); await load() })}>{t('lrDrop')}</Confirm></li>)}</ul>}</div></section>
}
