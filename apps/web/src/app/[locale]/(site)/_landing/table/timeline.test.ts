// Run with plain `node`, not `node --test`: --test reads its argument as a glob, `[locale]` becomes a character class
// and nothing matches. From the repo root: node 'apps/web/src/app/[locale]/(site)/_landing/table/timeline.test.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { begin, due, fire, hold, pause, pick, play, running, TIMING, type Timeline } from './timeline.ts'

const SCENES = 5, REST = TIMING.changeMs + TIMING.holdMs

/** Loaded and in view at `now`: the state the hero is in once the visitor can see it. */
const visible = (now = 0) => hold(hold(begin(SCENES, 0), 'loading', false, now), 'offscreen', false, now)

/** Fires the timer exactly when it is due, as the island does, until it stops or `limit` changes. */
function runOut(t: Timeline, now: number, limit = 100) {
  const seen: number[] = []
  let s = t, clock = now
  for (let i = 0; i < limit; i++) {
    const wait = due(s)
    if (wait === null) break
    clock += wait
    s = fire(s, clock)
    seen.push(s.scene)
  }
  return { s, seen, clock }
}

test('waits for the page to load and the table to be in view, then changes after the first delay', () => {
  const t = begin(SCENES, 0)
  assert.equal(due(t), null)
  assert.equal(fire(t, 60_000).scene, 0, 'no change while loading and off screen')
  const shown = visible(5000)
  assert.equal(due(shown), TIMING.firstMs)
  assert.equal(fire(shown, 5000 + TIMING.firstMs - 1).scene, 0)
  assert.equal(fire(shown, 5000 + TIMING.firstMs).scene, 1)
})

test('rests a full change plus hold between tables', () => {
  const first = fire(visible(), TIMING.firstMs)
  assert.equal(due(first), REST)
  assert.equal(fire(first, TIMING.firstMs + REST - 1).scene, 1)
  assert.equal(fire(first, TIMING.firstMs + REST).scene, 2)
})

test('stops on scene 1 after two full cycles and asks for Play', () => {
  const { s, seen } = runOut(visible(), 0)
  assert.equal(seen.length, SCENES * TIMING.cycles)
  assert.deepEqual(seen, [1, 2, 3, 4, 0, 1, 2, 3, 4, 0])
  assert.equal(s.scene, 0)
  assert.equal(s.stopped, true)
  assert.equal(due(s), null)
})

test('Play after the last cycle starts two new cycles after a rest', () => {
  const { s, clock } = runOut(visible(), 0)
  const again = play(s, clock)
  assert.equal(due(again), TIMING.holdMs)
  assert.equal(runOut(again, clock).seen.length, SCENES * TIMING.cycles)
})

test('a transient hold freezes the time left and gives it back when it ends', () => {
  const t = visible()
  const hovered = hold(t, 'hover', true, 1500)
  assert.equal(running(hovered), false)
  assert.equal(fire(hovered, 99_000).scene, 0, 'nothing changes under the pointer')
  const left = hold(hovered, 'hover', false, 99_000)
  assert.equal(due(left), TIMING.firstMs - 1500)
  assert.equal(left.stopped, false, 'a transient hold is not a pause')
})

test('every transient reason holds on its own, and all must end before it runs', () => {
  for (const reason of ['offscreen', 'hidden', 'hover', 'focus'] as const) assert.equal(running(hold(visible(), reason, true, 0)), false, reason)
  const two = hold(hold(visible(), 'hidden', true, 0), 'focus', true, 0)
  assert.equal(running(hold(two, 'hidden', false, 10)), false)
  assert.equal(running(hold(hold(two, 'hidden', false, 10), 'focus', false, 10)), true)
})

test('the same hold twice is one hold', () => {
  const twice = hold(hold(visible(), 'hover', true, 0), 'hover', true, 0)
  assert.deepEqual(twice.holds, ['hover'])
  assert.equal(running(hold(twice, 'hover', false, 0)), true)
})

test('pause is sticky: transient holds ending do not resume it', () => {
  const paused = pause(hold(visible(), 'hover', true, 100), 200)
  const after = hold(hold(paused, 'hover', false, 300), 'offscreen', false, 300)
  assert.equal(running(after), false)
  assert.equal(due(after), null)
  assert.equal(fire(after, 99_000).scene, 0)
})

test('Play after a pause rests a full hold, then carries on the cycle', () => {
  const paused = pause(fire(visible(), TIMING.firstMs), TIMING.firstMs + 100)
  const resumed = play(paused, 50_000)
  assert.equal(resumed.changes, 1, 'the count of changes carries on')
  assert.equal(due(resumed), TIMING.holdMs)
  assert.equal(fire(resumed, 50_000 + TIMING.holdMs).scene, 2)
})

test('a table button shows that table and stays there', () => {
  const picked = pick(visible(), 3, 500)
  assert.equal(picked.scene, 3)
  assert.equal(picked.stopped, true)
  assert.equal(due(picked), null)
  assert.equal(fire(picked, 99_000).scene, 3)
  assert.throws(() => pick(visible(), SCENES, 0))
})

test('reduced motion starts still and never changes by itself', () => {
  const still = hold(hold(begin(SCENES, 0, true), 'loading', false, 0), 'offscreen', false, 0)
  assert.equal(due(still), null)
  assert.equal(fire(still, 99_000).scene, 0)
  assert.equal(pick(still, 2, 10).scene, 2)
})

test('a timeline needs at least one scene', () => {
  assert.throws(() => begin(0, 0))
})
