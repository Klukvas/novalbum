'use client'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from 'react'

/** Texts from the server: the island gets no translations of its own. `positions[i]` is announced after moving to
 * slide i; `range` (with `{from}` and `{to}` left in) when several slides are fully in view at once. */
export interface CarouselLabels {
  prev: string
  next: string
  positions: readonly string[]
  range: string
}

const never = () => () => {}
// Scroll events stop this long after a swipe or a smooth scroll settles; Safari has no `scrollend` yet.
const SETTLE_MS = 120

/** Where each slide snaps: its start edge, but never past the end of the track. The last stop a button can reach is
 * the first one that shows the final slide whole (or reaches the end of the track): on wide screens several slides
 * fit there together, so the counter reads 2–5 / 5 instead of stopping at 2, and no press only hides a slide. */
function stops(track: HTMLElement) {
  const max = track.scrollWidth - track.clientWidth,
    pad = parseFloat(getComputedStyle(track).scrollPaddingInlineStart) || 0
  const slides = Array.from(track.children as HTMLCollectionOf<HTMLElement>)
  const geometry = {
    targets: slides.map((slide) => Math.min(Math.max(slide.offsetLeft - pad, 0), max)),
    ends: slides.map((slide) => slide.offsetLeft + slide.offsetWidth),
    width: track.clientWidth,
  }
  const final = slides.length - 1,
    last = geometry.targets.findIndex((x, i) => x >= max - 1 || lastInView(geometry, i) === final)
  return { ...geometry, last: last < 0 ? final : last }
}

interface Geometry {
  targets: readonly number[]
  ends: readonly number[]
  width: number
}

/** The last slide wholly in view when the track rests at stop `index`. */
function lastInView({ targets, ends, width }: Geometry, index: number) {
  const edge = (targets[index] ?? 0) + width + 1
  let to = index
  while (to + 1 < ends.length && (ends[to + 1] ?? Infinity) <= edge) to++
  return to
}

function nearest(targets: readonly number[], x: number, last: number) {
  const gap = (i: number) => Math.abs((targets[i] ?? Infinity) - x)
  let best = 0
  for (let i = 1; i <= last; i++) if (gap(i) < gap(best)) best = i
  return best
}

/** Buttons, a counter and arrow keys over a track the server already rendered. Without JavaScript the track still
 * scrolls and snaps on its own; the bar keeps its height either way, so nothing shifts when the island wakes up. */
export function Carousel({ labels, children }: { labels: CarouselLabels; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null),
    pending = useRef<number | null>(null)
  const live = useSyncExternalStore(
    never,
    () => true,
    () => false,
  )
  const [at, setAt] = useState({ index: 0, to: 0, last: 0 }),
    [said, setSaid] = useState('')
  const track = () => box.current?.querySelector<HTMLElement>('.ld-shots') ?? null

  useEffect(() => {
    const el = track()
    if (!el) return
    let timer = 0
    const sync = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        const all = stops(el),
          index = nearest(all.targets, el.scrollLeft, all.last)
        pending.current = null
        setAt({ index, to: lastInView(all, index), last: all.last })
      }, SETTLE_MS)
    }
    sync()
    el.addEventListener('scroll', sync, { passive: true })
    window.addEventListener('resize', sync)
    return () => {
      window.clearTimeout(timer)
      el.removeEventListener('scroll', sync)
      window.removeEventListener('resize', sync)
    }
  }, [])

  const go = (step: -1 | 1) => {
    const el = track()
    if (!el) return
    const all = stops(el),
      from = pending.current ?? nearest(all.targets, el.scrollLeft, all.last)
    const index = Math.min(Math.max(from + step, 0), all.last)
    if (index === from) return
    const to = lastInView(all, index)
    pending.current = index
    el.scrollTo({ left: all.targets[index], behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
    setAt({ index, to, last: all.last })
    setSaid(to > index ? labels.range.replace('{from}', String(index + 1)).replace('{to}', String(to + 1)) : (labels.positions[index] ?? ''))
  }

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== track() || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return
    e.preventDefault()
    go(e.key === 'ArrowLeft' ? -1 : 1)
  }

  const total = labels.positions.length,
    atStart = at.index === 0,
    atEnd = at.index >= at.last
  return (
    <div ref={box} className="site-car" onKeyDown={onKey}>
      {children}
      <div className="site-car-bar">
        {live && at.last > 0 && (
          <>
            <button type="button" className="icon site-car-btn" aria-label={labels.prev} aria-disabled={atStart} onClick={() => go(-1)}>
              <ChevronLeft size={20} strokeWidth={1.5} aria-hidden />
            </button>
            <span className="num mute t-s" aria-hidden>
              {at.to > at.index ? `${at.index + 1}–${at.to + 1}` : at.index + 1} / {total}
            </span>
            <button type="button" className="icon site-car-btn" aria-label={labels.next} aria-disabled={atEnd} onClick={() => go(1)}>
              <ChevronRight size={20} strokeWidth={1.5} aria-hidden />
            </button>
          </>
        )}
        <p className="sr" role="status">
          {said}
        </p>
      </div>
    </div>
  )
}
