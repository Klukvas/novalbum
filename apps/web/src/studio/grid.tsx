'use client'
import { ArrowLeft, ArrowRight, Check, Expand, Play, X } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { rowsLayout, useWidth, useWindowed } from '@/guest/feed'
import { imageUrl, useConfig } from '@/lib/config'
import { useErrorText } from '@/ui/controls'
import { Photo } from '@/ui/tile'

export interface GridItem { id: string; k: string; r: number; h: string | null; name: string; status?: string; video?: boolean; error?: string | null; tag?: string | null }
export function Grid({ items, picked, setPicked }: { items: GridItem[]; picked: Set<string>; setPicked: (fn: (s: Set<string>) => Set<string>) => void }) {
  const [ref, width] = useWidth<HTMLDivElement>(), layout = useMemo(() => (width ? rowsLayout(items.map((i) => i.r), width, width < 600 ? 116 : 168, 6) : { boxes: [], height: 800 }), [items, width])
  const [from, to] = useWindowed(layout.boxes, ref), last = useRef(-1), [view, setView] = useState<number | null>(null), list = useRef(items); list.current = items
  const pick = useCallback((i: number, shift: boolean) => { setPicked((s) => { const x = new Set(s), id = list.current[i]!.id, on = !x.has(id); if (shift && last.current >= 0) { const [a, b] = [Math.min(last.current, i), Math.max(last.current, i)]; for (let k = a; k <= b; k++) if (on) x.add(list.current[k]!.id); else x.delete(list.current[k]!.id) } else if (on) x.add(id); else x.delete(id); last.current = i; return x }) }, [setPicked])
  const see = useCallback((i: number) => setView(i), [])
  return <><div className="grid" ref={ref} style={{ height: layout.height }}>{items.slice(from, to).map((it, k) => { const b = layout.boxes[from + k]!; return <Cell key={it.id} it={it} i={from + k} x={b.x} y={b.y} w={b.w} h={b.h} on={picked.has(it.id)} pick={pick} see={see} /> })}</div>
    {view !== null && items[view] && <View items={items} i={view} go={setView} />}</>
}
const Cell = memo(function Cell({ it, i, x, y, w, h, on, pick, see }: { it: GridItem; i: number; x: number; y: number; w: number; h: number; on: boolean; pick: (i: number, shift: boolean) => void; see: (i: number) => void }) {
  const t = useTranslations('studio'), tc = useTranslations('common'), text = useErrorText(), ok = !it.status || it.status === 'READY'
  return <div className="gt" data-on={on} style={{ left: x, top: y, width: w, height: h }}>
    {ok ? <Photo k={it.k} r={it.r} h={it.h} sizes={`${Math.ceil(w)}px`} /> : it.status === 'FAILED' ? <p className="t-xs mute" style={{ padding: 10 }} title={it.error ? text(it.error) : undefined}>{t('failedPhoto')}<br />{it.name}</p> : <div className="sk" style={{ height: '100%' }} />}
    <button type="button" className="hit" aria-pressed={on} aria-label={t('photoOf', { name: it.name })} onClick={(e) => pick(i, e.shiftKey)} />
    {on && <span className="tick"><Check size={15} strokeWidth={2.5} /></span>}{(it.tag || it.video) && <span className="tag">{it.video && <Play size={10} fill="currentColor" style={{ display: 'inline', marginRight: 4 }} />}{it.tag}</span>}
    {ok && <button type="button" className="icon see" aria-label={`${tc('show')} ${it.name}`} onClick={() => see(i)}><Expand size={16} strokeWidth={1.5} /></button>}</div>
})
function View({ items, i, go }: { items: GridItem[]; i: number; go: (i: number | null) => void }) {
  const ref = useRef<HTMLDialogElement>(null), { media } = useConfig(), t = useTranslations('common'), tg = useTranslations('guest'), it = items[i]!
  useEffect(() => { ref.current!.showModal() }, [])
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'ArrowRight' && i < items.length - 1) go(i + 1); if (e.key === 'ArrowLeft' && i > 0) go(i - 1) }; addEventListener('keydown', k); return () => removeEventListener('keydown', k) }, [i, items.length, go])
  return <dialog ref={ref} className="view" aria-label={it.name} onCancel={(e) => { e.preventDefault(); go(null) }}><div className="row between" style={{ padding: '10px 16px' }}><button type="button" className="icon" aria-label={t('close')} onClick={() => go(null)}><X strokeWidth={1.5} /></button><span className="mute num ell">{it.name}</span><span className="row" style={{ gap: 0 }}><button type="button" className="icon" disabled={i === 0} aria-label={tg('prev')} onClick={() => go(i - 1)}><ArrowLeft strokeWidth={1.5} /></button><button type="button" className="icon" disabled={i === items.length - 1} aria-label={tg('nextPhoto')} onClick={() => go(i + 1)}><ArrowRight strokeWidth={1.5} /></button></span></div>
    <div className="pic" key={it.id}>{it.video ? <video controls src={`${media}/${it.k}/v.mp4`} poster={imageUrl(media, it.k, 'g', 'jpg')} /> : <img src={imageUrl(media, it.k, 'l')} alt={it.name} />}</div></dialog>
}
