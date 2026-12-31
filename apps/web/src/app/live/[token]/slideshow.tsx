'use client'
import { Maximize } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { GalleryItem } from '@app/shared'
import { api } from '@/lib/api'
import { imageUrl, srcSet, useConfig } from '@/lib/config'
import { title } from '@/lib/format'
import type { QrStyle } from '@app/shared/dist/qr'
import { qrInitials } from '@app/shared/dist/qr'
import { QrArt } from '@/ui/card-svg'

type Item = GalleryItem & { guest: boolean }
type Mode = 'photographer' | 'guests' | 'all'
export interface Live { nameA: string; nameB: string | null; eventDate: string; link: string; studio: string; qr: { style: QrStyle; logo: string | null } | null; items: Item[] }
const HOLD = 7000

/** Photos are always shown whole: portraits go in pairs instead of being cropped, so no face is ever cut. */
export function Slideshow({ token, initial, qr }: { token: string; initial: Live; qr: string }) {
  const t = useTranslations('live'), locale = useLocale(), { media } = useConfig(), [mode, setMode] = useState<Mode>('all'), [slides, setSlides] = useState<{ n: number; now: Item[]; before: Item[] }>({ n: 0, now: [], before: [] }), [awake, setAwake] = useState(true)
  const items = useRef(initial.items), seen = useRef(new Map<string, number>()), known = useRef(new Set(initial.items.map((i) => i.id))), fresh = useRef<string[]>([]), root = useRef<HTMLDivElement>(null)

  const pick = useCallback((): Item[] => {
    const all = items.current, wide = innerWidth > innerHeight, byId = new Map(all.map((i) => [i.id, i])), count = (i: Item) => seen.current.get(i.id) ?? 0
    let first: Item | undefined
    // A photo a guest has just added goes on screen next, the rest rotate from the least shown.
    while (!first && fresh.current.length) first = byId.get(fresh.current.shift()!)
    first ??= [...all].sort((a, b) => count(a) - count(b))[0]
    if (!first) return []
    const out = [first]
    if (wide && first.r < 0.95) { const mate = all.filter((i) => i.r < 0.95 && i.id !== first.id).sort((a, b) => count(a) - count(b))[0]; if (mate) out.push(mate) }
    out.forEach((i) => seen.current.set(i.id, count(i) + 1))
    return out
  }, [])
  const step = useCallback(async () => {
    const next = pick()
    await Promise.all(next.map((i) => { const im = new Image(); im.srcset = srcSet(media, i.k, i.r, ['g', 'l']); im.sizes = '92vw'; im.src = imageUrl(media, i.k, 'g', 'jpg'); return im.decode().catch(() => {}) }))
    setSlides((s) => ({ n: s.n + 1, now: next, before: s.now }))
  }, [pick, media])
  useEffect(() => { let on = true, timer = 0; const loop = async () => { await step(); if (on) timer = window.setTimeout(loop, HOLD) }; void loop(); return () => { on = false; clearTimeout(timer) } }, [step, mode])
  useEffect(() => {
    const pull = async () => { const d = await api<Live>('GET', `/live/${token}?mode=${mode}`).catch(() => null); if (!d) return; items.current = d.items; for (const i of d.items) if (!known.current.has(i.id)) { known.current.add(i.id); if (i.guest) fresh.current.push(i.id) } }
    void pull(); const i = setInterval(pull, 8000); return () => clearInterval(i)
  }, [token, mode])
  useEffect(() => { let timer = 0; const wake = () => { setAwake(true); clearTimeout(timer); timer = window.setTimeout(() => setAwake(false), 3000) }; wake(); addEventListener('pointermove', wake); addEventListener('keydown', wake); let lock: WakeLockSentinel | undefined; const keep = () => { if (!document.hidden) navigator.wakeLock?.request('screen').then((l) => { lock = l }, () => {}) }; keep(); document.addEventListener('visibilitychange', keep); return () => { clearTimeout(timer); removeEventListener('pointermove', wake); removeEventListener('keydown', wake); document.removeEventListener('visibilitychange', keep); void lock?.release() } }, [])
  const code = (cls?: string) => initial.qr ? <div className={cls}><svg viewBox="0 0 100 100" aria-hidden><QrArt link={initial.link} look={initial.qr.style} logo={initial.qr.logo} initials={qrInitials(initial.nameA, initial.nameB)} s={100} /></svg></div> : <div className={cls} dangerouslySetInnerHTML={{ __html: qr }} />
  const frame = (list: Item[], out: boolean, key: number) => !!list.length && <div className={`frame${out ? ' out' : ''}${list.length > 1 ? ' two' : ''}`} key={key} aria-hidden={out}>{list.map((i) => <img key={i.id} src={imageUrl(media, i.k, 'g', 'jpg')} srcSet={srcSet(media, i.k, i.r, ['g', 'l'])} sizes={list.length > 1 ? '46vw' : '92vw'} alt="" width={Math.round(i.r * 1600)} height={1600} style={{ width: 'auto', height: 'auto' }} />)}</div>
  return (
    <main ref={root} className={`live${awake ? ' awake' : ''}`}>
      <h1 className="sr">{title(initial, locale)}</h1>
      <div className="bar2">{(['all', 'photographer', 'guests'] as const).map((m) => <button type="button" key={m} className={`btn${mode === m ? '' : ' quiet'}`} aria-pressed={mode === m} onClick={() => { seen.current.clear(); setMode(m) }}>{t(m)}</button>)}<span className="grow" /><button type="button" className="btn quiet" aria-label={t('full')} onClick={() => void (document.fullscreenElement ? document.exitFullscreen() : root.current!.requestFullscreen?.())}><Maximize size={20} strokeWidth={1.5} /><span className="wide">{t('full')}</span></button></div>
      {slides.now.length ? <>{frame(slides.before, true, slides.n - 1)}{frame(slides.now, false, slides.n)}<div className="qr">{code()}{t('scan')}</div></>
        : slides.n > 0 && <div className="wait"><p className="d-l">{title(initial, locale)}</p>{code('big-qr')}<p className="t-l">{t('waiting')}</p></div>}
    </main>
  )
}
