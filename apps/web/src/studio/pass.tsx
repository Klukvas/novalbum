'use client'
import { useLocale, useTranslations } from 'next-intl'
import { usePathname, useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { api } from '@/lib/api'
import { bytes, dayText, money } from '@/lib/format'
import { Alert, useAction, useToast } from '@/ui/controls'
import { useStudio } from './shell'
import type { AlbumFull } from './types'

/** One payment for one album. Offered on the free plan; a paid plan already covers every album. */
export function EventPass({ a, paid, onChange }: { a: AlbumFull; paid: boolean; onChange: () => Promise<void> }) {
  const { me, refresh } = useStudio(), t = useTranslations('studio'), l = useLocale(), act = useAction(), toast = useToast(), [now] = useState(() => Date.now())
  // The term before the visit is unknown after a prolongation, so the page waits for any change of the date.
  const [was] = useState(a.passUntil), [wait, setWait] = useState(paid), offer = me.pass
  const router = useRouter(), path = usePathname()
  useEffect(() => { if (paid) router.replace(path, { scroll: false }) }, [paid, router, path])
  useEffect(() => {
    if (!wait) return
    if (a.passUntil && (a.passUntil !== was || new Date(a.passUntil).getTime() > now + 360 * 86_400_000)) { setWait(false); toast(t('passDone')); refresh(); return }
    const i = setInterval(() => void onChange().catch(() => {}), 2000), stop = setTimeout(() => { clearInterval(i); setWait(false) }, 60_000)
    return () => { clearInterval(i); clearTimeout(stop) }
  }, [wait, a.passUntil]) // eslint-disable-line react-hooks/exhaustive-deps
  if (wait) return <div className="stack-s" aria-live="polite"><h2 className="t-b">{t('passTitle')}</h2><p className="mute t-s">{t('passWaiting')}</p></div>
  if (!a.passUntil && (!offer || me.plan.id !== 'trial')) return null
  const pay = () => void act.run(async () => { location.href = (await api<{ url: string }>('POST', `/studio/albums/${a.id}/pass`)).url }), price = offer && money(offer.price / 100, offer.currency, l), left = a.passUntil ? (new Date(a.passUntil).getTime() - now) / 86_400_000 : 0
  return <div className="stack-s"><h2 className="t-b">{t('passTitle')}</h2>
    {!a.passUntil ? <p className="mute t-s num">{t('passText', { size: bytes(offer!.bytes, l) })}</p> : <p className="mute t-s num">{left > 0 ? <>{t('passUntil', { date: dayText(a.passUntil, l) })}<br />{t('passUsed', { used: bytes(a.usedBytes, l), total: bytes(a.passBytes!, l) })}</> : t('passEnded', { date: dayText(a.passUntil, l) })}</p>}
    {offer && (!a.passUntil || left < 60) && <button type="button" className={`btn full${a.passUntil && left > 0 ? ' quiet' : ''}`} aria-busy={act.busy} onClick={pay}>{t(a.passUntil ? 'passMore' : 'passPay', { price: price! })}</button>}{act.error && <Alert>{act.error}</Alert>}</div>
}
