/** When the hero changes tables. Pure: every step takes the time from the caller, so the island owns the only timer and
 * the tests own the clock. Plain data with erasable types only, so `node --test --experimental-strip-types` runs it. */

export const TIMING = {
  /** From the moment the table is at least half in view, on a loaded page, to the first change. */
  firstMs: 2000,
  /** How long a table rests once it has been laid. */
  holdMs: 3000,
  /** The change itself (the next photo fading in over the last); the rest is counted after it, so every table is seen whole for `holdMs`. */
  changeMs: 620,
  /** Full rounds through every table before it stops on the first one. */
  cycles: 2,
} as const

/** Reasons to wait that end by themselves: the page still loading, the table under half in view, the tab hidden, the
 * pointer over the table or the keyboard inside its controls. */
export type Hold = 'loading' | 'offscreen' | 'hidden' | 'hover' | 'focus'

export interface Timeline {
  readonly count: number
  readonly scene: number
  /** Changes made by the timer since autoplay last started; `count × cycles` of them end on scene 0. */
  readonly changes: number
  /** Only the visitor (pause, a table button, Play) or the end of the last cycle sets or clears this. */
  readonly stopped: boolean
  readonly holds: readonly Hold[]
  /** Running time still owed before the next change. */
  readonly left: number
  /** When `left` was last brought up to date. */
  readonly at: number
}

export const running = (t: Timeline) => !t.stopped && t.holds.length === 0

/** A fresh timeline on scene 0. Until the page has loaded and the table is in view it is held, so the first change
 * comes `firstMs` after both. `stopped` starts it still (reduced motion). */
export function begin(count: number, now: number, stopped = false, holds: readonly Hold[] = ['loading', 'offscreen']): Timeline {
  if (!Number.isInteger(count) || count < 1) throw new Error(`timeline needs at least one scene, got ${count}`)
  return { count, scene: 0, changes: 0, stopped, holds, left: TIMING.firstMs, at: now }
}

/** Spends the running time since `at`; time while held or stopped is not spent. */
export function settle(t: Timeline, now: number): Timeline {
  const spent = running(t) ? Math.max(0, now - t.at) : 0
  return { ...t, left: Math.max(0, t.left - spent), at: now }
}

/** Milliseconds until the timer should fire, or null when nothing is due. */
export const due = (t: Timeline): number | null => (running(t) ? t.left : null)

/** The timer fired. Moves to the next table when the time is spent; after the last change of the last cycle it rests on
 * scene 0 and stops, so the button reads Play. */
export function fire(t: Timeline, now: number): Timeline {
  const s = settle(t, now)
  if (!running(s) || s.left > 0) return s
  const scene = (s.scene + 1) % s.count, changes = s.changes + 1
  const done = changes >= s.count * TIMING.cycles
  return { ...s, scene, changes, stopped: done, left: TIMING.changeMs + TIMING.holdMs }
}

export function hold(t: Timeline, reason: Hold, on: boolean, now: number): Timeline {
  const s = settle(t, now), has = s.holds.includes(reason)
  if (on === has) return s
  return { ...s, holds: on ? [...s.holds, reason] : s.holds.filter((h) => h !== reason) }
}

/** The pause button. Sticky: only Play or nothing ends it. */
export const pause = (t: Timeline, now: number): Timeline => ({ ...settle(t, now), stopped: true })

/** The play button: a full rest on the current table first, and a new pair of cycles if the last ones ran out. */
export function play(t: Timeline, now: number): Timeline {
  const s = settle(t, now), finished = s.changes >= s.count * TIMING.cycles
  return { ...s, stopped: false, changes: finished ? 0 : s.changes, left: TIMING.holdMs }
}

/** A table button: shows that table and stays there until Play. */
export function pick(t: Timeline, scene: number, now: number): Timeline {
  if (!Number.isInteger(scene) || scene < 0 || scene >= t.count) throw new Error(`no scene ${scene} of ${t.count}`)
  return { ...settle(t, now), scene, stopped: true }
}
