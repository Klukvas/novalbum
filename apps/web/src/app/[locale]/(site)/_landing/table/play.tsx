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
  /** Lands the change at once: an animation runs to its end; a photo still decoding is dropped, as the next change replaces it. */
  settle: () => void
}

const never = () => () => {}
const STILL = '(prefers-reduced-motion: reduce)'
/** The name crossfades in --t-fast. A photo is shown after this long even if it has not decoded, so a slow network
 * never holds the table on the old one. */
const NAME_MS = 200, DECODE_CAP_MS = 1500, IDLE_FALLBACK_MS = 500

/** Puts the card on whole device pixels of the page. site.css rounds its size and its place inside the table, but the
 * table itself can start on a fraction (text above it, a 5fr column), and text or a QR code on a half pixel blurs.
 * A still translate of under a pixel, set again whenever the hero's layout changes; it never moves otherwise. Each
 * table's shadow of the card (`.site-tbl-shade`) takes the same translate, so its edge stays under the card's. */
function snap(card: HTMLElement, shades: readonly HTMLElement[]) {
  card.style.translate = ''
  const box = card.getBoundingClientRect(), dpr = devicePixelRatio || 1
  const off = (v: number) => (Math.round(v * dpr) - v * dpr) / dpr
  const x = off(box.left + scrollX), y = off(box.top + scrollY), at = x || y ? `${x}px ${y}px` : ''
  for (const el of [card, ...shades]) el.style.translate = at
}

/** Ends a change at once: its layers land where they were going. */
const settle = (change: Change | null) => change?.settle()

/** Gives a hidden table's picture the addresses table.tsx kept in `data-*`: the sources first, so the browser picks
 * among them once the image gets its own. */
function arm(layer: Element) {
  for (const el of layer.querySelectorAll<HTMLSourceElement | HTMLImageElement>('[data-srcset]')) {
    el.srcset = el.dataset.srcset ?? ''
    delete el.dataset.srcset
  }
  for (const img of layer.querySelectorAll<HTMLImageElement>('img[data-src]')) {
    img.src = img.dataset.src ?? ''
    delete img.dataset.src
  }
}

/** The table's photo, fetched now if it was waiting in a hidden layer and decoded, or the cap, whichever comes first. */
function ready(layer: Element): Promise<void> {
  const img = layer.querySelector('img')
  if (!img) return Promise.resolve()
  img.loading = 'eager'
  arm(layer)
  // A failed decode (a broken file, an aborted fetch) shows the layer as it is rather than never.
  const decoded = img.decode().catch(() => undefined)
  return Promise.race([decoded, new Promise<void>((done) => setTimeout(done, DECODE_CAP_MS))])
}

/** Lays table `to` over the one showing once its photo is ready: the new layer fades in on top and the old one goes when
 * it is covered. The paper's tint of that table's light (`[data-light]` on the card) crossfades on the same clock: the
 * new one in, the old one out, so the paper never takes both tints or jumps at the end. Only opacity moves; the card
 * is a separate layer and never does. Without `smooth` the swap is instant. */
function lay(table: Element, to: number, smooth: boolean): Change | null {
  const layers = Array.from(table.querySelectorAll<HTMLElement>('[data-scene]')), next = layers[to]
  const lights = Array.from(table.querySelectorAll<HTMLElement>('[data-light]')), light = lights[to]
  if (!next) return null
  let ended = false, animation: Animation | null = null
  const fades: Animation[] = []
  const leaving = () => [...layers, ...lights].filter((l) => l !== next && l !== light && l.hasAttribute('data-on'))
  const end = () => {
    if (ended) return
    ended = true
    for (const l of leaving()) l.removeAttribute('data-on')
    for (const f of fades) f.cancel()
    next.removeAttribute('data-top')
  }
  const show = () => {
    if (ended) return
    const under = leaving()
    next.setAttribute('data-on', '')
    light?.setAttribute('data-on', '')
    if (!smooth || under.length === 0) return end()
    next.setAttribute('data-top', '')
    const easing = getComputedStyle(table).getPropertyValue('--spring').trim() || 'ease-out', timing = { duration: TIMING.changeMs, easing }
    animation = next.animate({ opacity: [0, 1] }, timing)
    if (light) fades.push(light.animate({ opacity: [0, 1] }, timing))
    for (const old of under) if (old.hasAttribute('data-light')) fades.push(old.animate({ opacity: [1, 0] }, { ...timing, fill: 'forwards' }))
    // A change cut short is finished by the next one, which also calls `end`; `end` runs once either way.
    animation.finished.then(end, end)
  }
  void ready(next).then(show)
  return {
    settle: () => {
      // Not shown yet: dropped, so the next change starts from the table still showing.
      if (!animation) ended = true
      else {
        animation.finish()
        for (const f of fades) f.finish()
        end()
      }
    },
  }
}

/** Fetches the hidden tables one by one once the page has loaded and the browser is idle, in the order they come up,
 * so each is ready before its turn. Not with Save-Data (each table then loads when it comes up) and not while the tab
 * is hidden. Returns a stop. */
function warm(table: Element): () => void {
  const data = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
  if (data?.saveData) return () => {}
  let stopped = false, cancel = () => {}
  const run = async () => {
    for (const layer of Array.from(table.querySelectorAll('[data-scene]:not([data-on])'))) {
      if (stopped) return
      await ready(layer)
    }
  }
  const start = () => {
    if (stopped) return
    if (document.hidden) return document.addEventListener('visibilitychange', start, { once: true })
    // Safari has no requestIdleCallback: a short wait after load stands in for it.
    if (typeof requestIdleCallback === 'function') {
      const id = requestIdleCallback(() => void run())
      cancel = () => cancelIdleCallback(id)
    } else {
      const id = setTimeout(() => void run(), IDLE_FALLBACK_MS)
      cancel = () => clearTimeout(id)
    }
  }
  if (document.readyState === 'complete') start()
  else addEventListener('load', start, { once: true })
  return () => {
    stopped = true
    removeEventListener('load', start)
    document.removeEventListener('visibilitychange', start)
    cancel()
  }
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
    const cool = warm(table)
    const card = table.querySelector<HTMLElement>('.site-tbl-card'), hero = table.closest('section')
    const shades = Array.from(table.querySelectorAll<HTMLElement>('.site-tbl-shade'))
    const sized = new ResizeObserver(() => card && snap(card, shades))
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
      cool()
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
