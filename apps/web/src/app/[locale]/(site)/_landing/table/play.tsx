'use client'
import { Pause, Play } from 'lucide-react'
import { useEffect, useRef, useState, useSyncExternalStore, type FocusEvent } from 'react'
import { begin, due, fire, hold, pause, pick, play, TIMING, type Hold, type Timeline } from './timeline'

/** Texts from the server: the island gets no translations of its own. */
export interface PlayLabels {
  group: string
  pause: string
  play: string
}

type Step = (t: Timeline, now: number) => Timeline
interface View {
  scene: number
  stopped: boolean
  /** The name fading out, while it fades. */
  from: number | null
}
interface Change {
  animations: Animation[]
  end: () => void
}

const never = () => () => {}
const STILL = '(prefers-reduced-motion: reduce)'
/** The objects follow the cloth by this much, and the name crossfades in --t-fast. */
const ITEMS_DELAY_MS = 150, NAME_MS = 200

/** Puts the card on whole device pixels of the page. site.css rounds its size and its place inside the table, but the
 * table itself can start on a fraction (text above it, a 5fr column), and text or a QR code on a half pixel blurs.
 * A still translate of under a pixel, set again whenever the hero's layout changes; it never moves otherwise. */
function snap(card: HTMLElement) {
  card.style.translate = ''
  const box = card.getBoundingClientRect(), dpr = devicePixelRatio || 1
  const off = (v: number) => (Math.round(v * dpr) - v * dpr) / dpr
  const x = off(box.left + scrollX), y = off(box.top + scrollY)
  if (x || y) card.style.translate = `${x}px ${y}px`
}

/** Ends a change at once: its layers land where they were going. */
function settle(change: Change | null) {
  if (!change) return
  for (const a of change.animations) a.finish()
  change.end()
}

/** Lays table `to` over the one showing: its layer wipes in from the left like a cloth pulled over, its objects fade in
 * as one group just behind, and the old layer goes once both are done. Only clip-path and opacity move; the card is a
 * separate layer and never does. Without `smooth` the swap is instant. */
function lay(table: Element, to: number, smooth: boolean): Change | null {
  const layers = Array.from(table.querySelectorAll<SVGSVGElement>('[data-scene]')), next = layers[to]
  if (!next) return null
  const leaving = layers.filter((l) => l !== next && l.hasAttribute('data-on'))
  let ended = false
  const end = () => {
    if (ended) return
    ended = true
    for (const l of leaving) l.removeAttribute('data-on')
    next.removeAttribute('data-top')
  }
  next.setAttribute('data-on', '')
  if (!smooth || leaving.length === 0) {
    end()
    return null
  }
  next.setAttribute('data-top', '')
  const easing = getComputedStyle(table).getPropertyValue('--spring').trim() || 'ease-out'
  const items = next.querySelector('[data-items]')
  const animations = [
    next.animate({ clipPath: ['inset(0 100% 0 0)', 'inset(0 0% 0 0)'] }, { duration: TIMING.changeMs - ITEMS_DELAY_MS, easing }),
    ...(items ? [items.animate({ opacity: [0, 1] }, { duration: TIMING.changeMs - ITEMS_DELAY_MS, delay: ITEMS_DELAY_MS, easing, fill: 'backwards' })] : []),
  ]
  // A change cut short is finished by the next one, which also calls `end`; `end` runs once either way.
  Promise.all(animations.map((a) => a.finished)).then(end, end)
  return { animations, end }
}

/** The event's name, and once awake the five table buttons and pause. Changes tables on a timer (timeline.ts) while the
 * table is at least half in view; any hold, the pause button or a table pick stops it, and it stops for good on the
 * first table after two rounds. Reduced motion: no timer and no pause button, the buttons swap tables instantly.
 * Nothing is announced on a change: the name is hidden from screen readers and the buttons carry the names. */
export function TablePlay({ names, labels }: { names: readonly string[]; labels: PlayLabels }) {
  const name = useRef<HTMLParagraphElement>(null),
    run = useRef<((step: Step) => void) | null>(null)
  const awake = useSyncExternalStore(never, () => true, () => false),
    still = useSyncExternalStore(never, () => matchMedia(STILL).matches, () => true)
  // Stopped until the effect has read the motion setting and the timeline.
  const [view, setView] = useState<View>({ scene: 0, stopped: true, from: null })

  useEffect(() => {
    const table = name.current?.closest('.site-tbl-wrap')?.querySelector<HTMLElement>('.site-tbl')
    if (!table) return
    const calm = matchMedia(STILL).matches
    let t = begin(names.length, performance.now(), calm), timer: ReturnType<typeof setTimeout> | undefined, change: Change | null = null, fade: ReturnType<typeof setTimeout> | undefined

    const go = (step: Step) => {
      const before = t
      t = step(t, performance.now())
      clearTimeout(timer)
      const wait = due(t)
      if (wait !== null) timer = setTimeout(() => go(fire), wait)
      const moved = t.scene !== before.scene, smooth = moved && !calm
      if (moved) {
        settle(change)
        change = lay(table, t.scene, smooth)
      }
      if (smooth) {
        clearTimeout(fade)
        fade = setTimeout(() => setView((v) => ({ ...v, from: null })), NAME_MS)
      }
      setView((v) => (v.scene === t.scene && v.stopped === t.stopped ? v : { scene: t.scene, stopped: t.stopped, from: smooth ? before.scene : moved ? null : v.from }))
    }
    run.current = go
    const holdIf = (reason: Hold, on: boolean) => go((s, now) => hold(s, reason, on, now))

    const loaded = () => holdIf('loading', false)
    if (document.readyState === 'complete') loaded()
    else addEventListener('load', loaded, { once: true })
    const seen = new IntersectionObserver((entries) => {
      const last = entries.at(-1)
      if (last) holdIf('offscreen', last.intersectionRatio < 0.5)
    }, { threshold: [0, 0.5] })
    seen.observe(table)
    const tab = () => holdIf('hidden', document.hidden)
    document.addEventListener('visibilitychange', tab)
    // Touch has no hover: a tap would hold the table until the next tap elsewhere.
    const over = (e: PointerEvent) => {
      if (e.pointerType === 'mouse') holdIf('hover', e.type === 'pointerenter')
    }
    table.addEventListener('pointerenter', over)
    table.addEventListener('pointerleave', over)
    tab()
    const card = table.querySelector<HTMLElement>('.site-tbl-card'), hero = table.closest('section')
    const sized = new ResizeObserver(() => card && snap(card))
    sized.observe(table)
    if (hero) sized.observe(hero)

    return () => {
      run.current = null
      clearTimeout(timer)
      clearTimeout(fade)
      removeEventListener('load', loaded)
      seen.disconnect()
      sized.disconnect()
      document.removeEventListener('visibilitychange', tab)
      table.removeEventListener('pointerenter', over)
      table.removeEventListener('pointerleave', over)
      settle(change)
    }
  }, [names.length])

  // Keyboard focus only: a mouse click also focuses the button, and must not hold the table it just set playing.
  const focus = (e: FocusEvent<HTMLDivElement>) => run.current?.((s, now) => hold(s, 'focus', e.target.matches(':focus-visible'), now))
  const blur = (e: FocusEvent<HTMLDivElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget)) run.current?.((s, now) => hold(s, 'focus', false, now))
  }

  const { stopped } = view
  return <>
    <p ref={name} className="site-tbl-name t-s" aria-hidden>
      {view.from !== null && <span key={`out-${view.from}`} data-out="">{names[view.from]}</span>}
      <span key={view.scene} data-in={view.from !== null ? '' : undefined}>{names[view.scene]}</span>
    </p>
    {awake && <div className="site-tbl-ctl" role="group" aria-label={labels.group} onFocus={focus} onBlur={blur}>
      {names.map((n, i) => <button key={n} type="button" className="site-tbl-pick" aria-label={n} aria-pressed={view.scene === i} onClick={() => run.current?.((s, now) => pick(s, i, now))} />)}
      {!still && <button type="button" className="icon site-tbl-play" aria-label={stopped ? labels.play : labels.pause} onClick={() => run.current?.(stopped ? play : pause)}>
        {stopped ? <Play size={20} strokeWidth={1.5} aria-hidden /> : <Pause size={20} strokeWidth={1.5} aria-hidden />}
      </button>}
    </div>}
  </>
}
