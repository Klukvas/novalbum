'use client'
import { useEffect } from 'react'

/** Motion while the landing scrolls (owner's request, 2026-12-30; DESIGN.md Landing, Motion). The server marks what may
 * move with `data-m` and its role; this island is the only thing that ever hides it. Once the page has loaded and its
 * scroll position has settled, it marks each unit still wholly below the screen `data-mo="wait"` (site.css draws its
 * start), and when enough of it is in view sets `data-mo="go"`, which plays its entry once on the clock, then drops the
 * mark. A script that fails or never runs leaves everything where it is. No library, nothing that changes layout.
 *
 * Roles: `head` a section heading comes up a little; `pic` a large photo opens from the bottom and settles from 1.06;
 * `seq` the children of a list rise one after another (steps, price cards); `slide` the phone screens come in from the
 * right one after another; `rule` the divider above each child draws from the left. */
export type Role = 'head' | 'pic' | 'seq' | 'slide' | 'rule'
export const ROLES: readonly Role[] = ['head', 'pic', 'seq', 'slide', 'rule']

/** Share of a unit in view that plays it, or this many pixels of a tall one, whichever comes first; the stagger between
 * the children of a group, and the most of them that wait for each other. site.css holds the durations. */
export const SEEN = 0.18, NEAR_PX = 120, STAGGER_MS = 75, STAGGER_MAX = 6
/** Longest entry plus the longest stagger: by then the mark is dropped even if `animationend` never came. */
export const DONE_MS = 700 + STAGGER_MS * STAGGER_MAX + 200

const STILL = '(prefers-reduced-motion: reduce)'
/** Roles whose children move one after another; `slide` is one unit (its track scrolls sideways, and a slide must never
 * wait for that), the others watch each child on its own. */
const GROUP: ReadonlySet<Role> = new Set(['seq', 'slide', 'rule'])

export const isRole = (v: string | undefined): v is Role => ROLES.includes(v as Role)

/** Whether a unit may wait to play: wholly below the screen at the moment the island looks. Anything in the first
 * screen or above it (scrolled past, or the page opened at an anchor further down) stays as it is. */
export const below = (top: number, screen: number) => top >= screen

/** Already passed upwards: shown at once, never played behind the visitor's back. */
export const passed = (bottom: number) => bottom <= 0

/** Whether a unit plays now: SEEN of it in view, or NEAR_PX of a tall one, so it never leaves a large empty hole. */
export function due(top: number, bottom: number, screen: number) {
  const shown = Math.min(bottom, screen) - Math.max(top, 0)
  return shown > 0 && shown >= Math.min((bottom - top) * SEEN, NEAR_PX)
}

/** Delay of the `i`-th child of a group. */
export const delayOf = (i: number) => Math.min(Math.max(0, i), STAGGER_MAX) * STAGGER_MS

/** The id an anchor names; a malformed escape is taken as written instead of throwing. */
export function anchorId(hash: string) {
  try { return decodeURIComponent(hash.slice(1)) } catch { return hash.slice(1) }
}

/** A Back or Forward: the history moved after the visitor's last press or key. Everything is then simply there. */
export const fromHistory = (popAt: number, inputAt: number) => popAt > inputAt

type Unit = { watch: HTMLElement; items: HTMLElement[] }

/** What moves for one mark: the element itself, each child of a list, or the whole track of screens at once. */
export function units(mark: HTMLElement): Unit[] {
  const role = mark.dataset.m
  if (!isRole(role)) return []
  const children = Array.from(mark.children as HTMLCollectionOf<HTMLElement>)
  if (role === 'slide') return [{ watch: mark, items: children }]
  return (GROUP.has(role) ? children : [mark]).map((el) => ({ watch: el, items: [el] }))
}

/** Plays the marked units once each as they come into view. Returns a stop that shows everything. */
export function arm(doc: Document): () => void {
  const win = doc.defaultView
  if (!win || win.matchMedia(STILL).matches) return () => {}
  const waiting = new Set<Unit>(), timers = new Set<ReturnType<typeof setTimeout>>()
  const done = (el: HTMLElement) => { el.removeAttribute('data-mo'); el.style.removeProperty('--mo-delay') }
  const show = (u: Unit) => { if (waiting.delete(u)) u.items.forEach(done) }
  const play = (u: Unit) => {
    if (!waiting.delete(u)) return
    for (const el of u.items) {
      el.setAttribute('data-mo', 'go')
      // Removed when its own entry ends (the photo's settle is a child's animation and ends with it), or by the clock.
      const finish = (e?: AnimationEvent) => { if (!e || e.target === el) { el.removeEventListener('animationend', finish); done(el) } }
      el.addEventListener('animationend', finish)
      const timer = setTimeout(() => { timers.delete(timer); finish() }, DONE_MS)
      timers.add(timer)
    }
  }

  const screen = () => win.innerHeight
  for (const mark of Array.from(doc.querySelectorAll<HTMLElement>('[data-m]'))) {
    for (const u of units(mark)) {
      // A unit already holding focus (a returning visitor's Tab) or anything not wholly below the screen stays.
      if (!below(u.watch.getBoundingClientRect().top, screen()) || u.watch.contains(doc.activeElement)) continue
      u.items.forEach((el, i) => { el.style.setProperty('--mo-delay', `${delayOf(i)}ms`); el.setAttribute('data-mo', 'wait') })
      waiting.add(u)
    }
  }

  // Each frame with a scroll: what has come far enough into view plays, what was skipped upwards shows. Find in page
  // scrolls the match into view, which plays it.
  let frame = 0
  const each = (fn: (u: Unit, box: DOMRect) => void) => () => {
    if (frame) return
    frame = win.requestAnimationFrame(() => { frame = 0; for (const u of Array.from(waiting)) fn(u, u.watch.getBoundingClientRect()) })
  }
  const scrolled = each((u, box) => { if (passed(box.bottom)) show(u); else if (due(box.top, box.bottom, screen())) play(u) })
  // A resize or rotation reflows the page: whatever is then in view or above simply shows.
  const resized = each((u, box) => { if (box.top < screen()) show(u) })
  // Keyboard focus inside a waiting unit, or on a container of it (the carousel's track takes focus itself).
  const focus = (e: FocusEvent) => {
    const at = e.target as Node
    for (const u of Array.from(waiting)) if (u.watch.contains(at) || at.contains(u.watch)) show(u)
  }
  // An anchor jump shows the target's section and everything above it.
  const jump = () => {
    const target = win.location.hash ? doc.getElementById(anchorId(win.location.hash)) : null
    const edge = (target ? target.getBoundingClientRect().top : 0) + screen()
    for (const u of Array.from(waiting)) if (u.watch.getBoundingClientRect().top < edge) show(u)
  }
  const all = () => { for (const u of Array.from(waiting)) show(u) }
  // Back to this very page from the back-forward cache: everything is there.
  const restored = (e: PageTransitionEvent) => { if (e.persisted) all() }
  doc.addEventListener('focusin', focus)
  win.addEventListener('scroll', scrolled, { passive: true })
  win.addEventListener('resize', resized)
  win.addEventListener('hashchange', jump)
  win.addEventListener('beforeprint', all)
  win.addEventListener('pageshow', restored)
  return () => {
    doc.removeEventListener('focusin', focus)
    win.removeEventListener('scroll', scrolled)
    win.removeEventListener('resize', resized)
    win.removeEventListener('hashchange', jump)
    win.removeEventListener('beforeprint', all)
    win.removeEventListener('pageshow', restored)
    win.cancelAnimationFrame(frame)
    for (const t of timers) clearTimeout(t)
    all()
  }
}

// When the history last moved and the visitor last pressed or typed, for the whole document. A link click or Enter
// comes before its navigation; a Back (button, gesture, Alt+Left) moves the history after any press.
let popAt = -1, inputAt = 0, first = true
if (typeof window !== 'undefined') {
  addEventListener('popstate', () => { popAt = performance.now() })
  for (const type of ['pointerdown', 'keydown']) addEventListener(type, () => { inputAt = performance.now() }, { capture: true, passive: true })
}
const documentBack = () => (performance.getEntriesByType?.('navigation')[0] as PerformanceNavigationTiming | undefined)?.type === 'back_forward'

/** Mounted once on the landing. After Back or Forward (in the app or into this document) nothing is armed: the visitor
 * has seen the page and the browser restores the position. Otherwise it waits for `load` and two frames, so a link's
 * anchor or the top of the page is where the browser puts it before the island looks. */
export function Motion() {
  useEffect(() => {
    // The document's own Back counts only for the landing it opened with, before any press (not for a later link here).
    const back = fromHistory(popAt, inputAt) || (first && inputAt === 0 && documentBack())
    first = false
    if (back) return
    let stop = () => {}, frame = 0
    const start = () => { frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => { frame = 0; stop = arm(document) }) }) }
    if (document.readyState === 'complete') start()
    else addEventListener('load', start, { once: true })
    return () => { removeEventListener('load', start); cancelAnimationFrame(frame); stop() }
  }, [])
  return null
}
