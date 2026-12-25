'use client'
import { Check, Play } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { journalLayout, metrics, visible, type Box } from '@app/shared/dist/journal-layout'
import type { GalleryItem } from '@app/shared'
import { clock, duration } from '@/lib/format'
import { Photo } from '@/ui/tile'

const useLayout = typeof window === 'undefined' ? useEffect : useLayoutEffect
/** Uniform rows for work screens and small sets, where spreads would only waste space. */
export function rowsLayout(ratios: number[], width: number, target: number, gap = 6, margin = 0): { boxes: Box[]; height: number } {
  const boxes: Box[] = [], inner = width - 2 * margin
  let i = 0, y = 0
  while (i < ratios.length) {
    let j = i, sum = 0
    while (j < ratios.length && sum * target + gap * (j - i - 1) < inner) sum += ratios[j++]!
    const h = Math.min((inner - gap * (j - i - 1)) / sum, target * 1.25)
    let x = margin
    for (; i < j; i++) { const w = h * ratios[i]!; boxes.push({ x, y, w, h, spread: false }); x += w + gap }
    y += h + gap
  }
  return { boxes, height: Math.max(0, y - gap) }
}
export function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null), [width, setWidth] = useState(0)
  useLayout(() => { const el = ref.current!; setWidth(el.clientWidth); const o = new ResizeObserver(() => setWidth(el.clientWidth)); o.observe(el); return () => o.disconnect() }, [])
  return [ref, width] as const
}
/** Mounts only the boxes near the viewport. */
export function useWindowed(boxes: Box[], el: React.RefObject<HTMLElement | null>) {
  const [range, setRange] = useState<[number, number]>([0, 0])
  useLayout(() => {
    let raf = 0
    const calc = () => { raf = 0; const top = -(el.current?.getBoundingClientRect().top ?? 0), h = window.innerHeight; const next = visible(boxes, top - h * 0.75, top + h * 1.75); setRange((r) => (r[0] === next[0] && r[1] === next[1] ? r : next)) }
    const on = () => { raf ||= requestAnimationFrame(calc) }
    calc(); window.addEventListener('scroll', on, { passive: true }); window.addEventListener('resize', on)
    return () => { cancelAnimationFrame(raf); window.removeEventListener('scroll', on); window.removeEventListener('resize', on) }
  }, [boxes, el])
  return [Math.min(range[0], boxes.length), Math.min(range[1], boxes.length)] as const
}

/** `marks`: label the viewer's own photos. Off where every photo is theirs. */
interface Props { items: GalleryItem[]; plain?: boolean; onOpen: (i: number) => void; picked?: Set<string> | null; onPick?: (id: string) => void; alt: string; marks?: boolean }
export function Feed({ items, plain, onOpen, picked, onPick, alt, marks = true }: Props) {
  const [ref, width] = useWidth<HTMLDivElement>(), locale = useLocale(), t = useTranslations('guest')
  const layout = useMemo(() => (!width ? { boxes: [], height: 1200 } : plain ? (() => { const m = metrics(width); return rowsLayout(items.map((i) => i.r), width, m.wide ? 230 : 170, m.gap, m.margin) })() : journalLayout(items.map((i) => i.r), width)), [items, width, plain])
  const [from, to] = useWindowed(layout.boxes, ref), margin = width ? metrics(width).margin : 20
  // The lightbox moved on to a photo that is not on screen: follow it, so closing lands in the right place.
  useEffect(() => {
    const on = (e: Event) => { const b = layout.boxes[items.findIndex((i) => i.id === (e as CustomEvent<string>).detail)]; if (b && ref.current) window.scrollTo({ top: window.scrollY + ref.current.getBoundingClientRect().top + b.y + b.h / 2 - innerHeight / 2, behavior: 'instant' }) }
    addEventListener('feed:reveal', on); return () => removeEventListener('feed:reveal', on)
  }, [layout, items, ref])
  return (
    <div ref={ref} className="feed" role="list" style={{ height: layout.height }}>
      {items.slice(from, to).map((it, k) => {
        const i = from + k, b = layout.boxes[i]!, own = marks && it.m === 1
        return <Tile key={it.id} item={it} index={i} box={b} margin={margin} pick={picked ? picked.has(it.id) : null} onOpen={onOpen} onPick={onPick} label={`${it.v ? t('altVideo') : alt}${own ? `, ${t('yourPhoto')}` : ''}${it.t ? `, ${clock(it.t, locale)}` : ''}`} time={b.spread && it.t ? clock(it.t, locale) : null} play={it.v ? duration(it.v) : null} you={own ? t('you') : null} />
      })}
    </div>
  )
}
const Tile = memo(function Tile({ item, index, box, margin, pick, onOpen, onPick, label, time, play, you }: { item: GalleryItem; index: number; box: Box; margin: number; pick: boolean | null; onOpen: (i: number) => void; onPick?: (id: string) => void; label: string; time: string | null; play: string | null; you: string | null }) {
  return (
    <div role="listitem">
      <button type="button" className="tile" data-id={item.id} aria-label={label} aria-pressed={pick ?? undefined} style={{ left: box.x, top: box.y, width: box.w, height: box.h }} onClick={() => (pick === null ? onOpen(index) : onPick?.(item.id))}>
        <Photo k={item.k} r={item.r} h={item.h} sizes={`${Math.ceil(box.w)}px`} use={box.spread ? ['t', 'g', 'l'] : ['t', 'g']} />
        {you && <span className="you" aria-hidden>{you}</span>}
        {play && <span className="mark num"><Play size={12} fill="currentColor" aria-hidden />{play}</span>}
        {pick !== null && <span className="pick"><Check size={16} strokeWidth={2.5} aria-hidden /></span>}
      </button>
      {time && <span className="time" aria-hidden style={{ left: Math.max(box.x, box.x < 1 ? margin : 0), top: box.y + box.h + 6 }}>{time}</span>}
    </div>
  )
})
