// Motion while the landing scrolls: the island's rules and site.css's. Plain node has no .tsx loader, so the island is
// transpiled here with the app's own TypeScript and imported as a module.
// From the repo root: node 'apps/web/src/app/[locale]/(site)/_landing/motion.test.ts'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'

const require = createRequire(import.meta.url)
const ts = require('typescript') as typeof import('typescript')
const source = readFileSync(new URL('./motion.tsx', import.meta.url), 'utf-8')
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText
  .replace(/from 'react'/g, `from '${pathToFileURL(require.resolve('react')).href}'`)
const m = (await import(`data:text/javascript,${encodeURIComponent(js)}`)) as typeof import('./motion')
// Comments may name the marks; only rules count.
const css = readFileSync(new URL('../site.css', import.meta.url), 'utf-8').replace(/\/\*[\s\S]*?\*\//g, '')
const motion = /@media screen and \(prefers-reduced-motion:no-preference\)\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? ''

test('what may wait: only what is wholly below the first screen', () => {
  assert.equal(m.below(900, 900), true)
  assert.equal(m.below(899, 900), false, 'a row peeking into the first screen stays')
  assert.equal(m.below(-400, 900), false, 'above the screen (an anchor further down, a restored scroll) stays')
  assert.equal(m.passed(0), true)
  assert.equal(m.passed(1), false)
})

test('plays at 18 % in view, or at 120 px of a tall unit, whichever comes first', () => {
  const vh = 800
  assert.equal(m.due(800, 1000, vh), false, 'wholly below')
  assert.equal(m.due(765, 965, vh), false, '35 of 200 px in view: under 18 %')
  assert.equal(m.due(764, 964, vh), true, '36 of 200 px: 18 %')
  assert.equal(m.due(681, 2681, vh), false, '119 px of a 2000 px element')
  assert.equal(m.due(680, 2680, vh), true, '120 px of a 2000 px element, long before 18 % (360 px)')
  assert.equal(m.due(-500, 1500, vh), true, 'taller than the screen and covering it')
  assert.equal(m.due(-200, 0, vh), false, 'passed upwards')
  assert.equal(m.due(-200, -1, vh), false)
})

test('the track of screens is one unit; lists move child by child; malformed anchors and history moves are safe', () => {
  const el = (role?: string, n = 0) => ({ dataset: { m: role }, children: Array.from({ length: n }, (_, i) => ({ i })) }) as unknown as HTMLElement
  const track = el('slide', 5), [unit] = m.units(track)
  assert.equal(m.units(track).length, 1)
  assert.equal(unit?.watch, track, 'the track is watched, not each slide, so no slide waits for a sideways scroll')
  assert.equal(unit?.items.length, 5, 'all its slides play together, in sequence')
  for (const role of ['seq', 'rule']) assert.deepEqual(m.units(el(role, 3)).map((u) => u.items.length), [1, 1, 1], role)
  assert.equal(m.units(el('head'))[0]?.items.length, 1)
  assert.deepEqual(m.units(el('nope', 2)), [])
  assert.equal(m.anchorId('#prices'), 'prices')
  assert.equal(m.anchorId('#%D1%86%D1%96%D0%BD%D0%B8'), 'ціни')
  assert.equal(m.anchorId('#%E0%A4%A'), '%E0%A4%A', 'a malformed escape does not throw')
  assert.equal(m.fromHistory(-1, 0), false, 'a first visit arms')
  assert.equal(m.fromHistory(900, 500), true, 'Back or Forward after the last press: nothing armed')
  assert.equal(m.fromHistory(500, 900), false, 'a link pressed after an earlier Back arms as usual')
})

test('a group plays in sequence with small steps, and a long one does not keep its tail back', () => {
  assert.ok(m.STAGGER_MS >= 60 && m.STAGGER_MS <= 90)
  assert.deepEqual([0, 1, 2].map(m.delayOf), [0, m.STAGGER_MS, 2 * m.STAGGER_MS])
  assert.equal(m.delayOf(40), m.STAGGER_MAX * m.STAGGER_MS)
  assert.ok(m.SEEN >= 0.15 && m.SEEN <= 0.2, 'plays when about 15–20 % is in view')
})

test('the hidden start is drawn only under data-mo, which only the island sets, and only on screens without reduced motion', () => {
  assert.ok(motion, 'site.css has the motion block')
  // Outside the block no rule reads data-mo, so without the island (no JavaScript, a failed script) nothing hides.
  assert.doesNotMatch(css.replace(motion, ''), /data-mo/)
  assert.doesNotMatch(source.replace(/setAttribute\('data-mo'/g, ''), /data-mo='/)
  for (const role of m.ROLES) assert.match(motion, new RegExp(`\\[data-m=${role}\\]`), `site.css moves ${role}`)
})

test('each entry is time based on --spring, 500–700 ms, and moves only opacity, translate, scale or clip-path', () => {
  const plays = [...motion.matchAll(/animation:(mo-[a-z]+) (\d+)ms var\(--spring\)/g)]
  assert.ok(plays.length >= 5)
  for (const [, , ms] of plays) assert.ok(Number(ms) >= 500 && Number(ms) <= 700, `${ms} ms`)
  for (const [, body] of motion.matchAll(/@keyframes mo-[a-z]+\{([^@]*?\})\}/g)) for (const [, prop] of (body ?? '').matchAll(/([a-z-]+):/g)) assert.ok(['opacity', 'translate', 'scale', 'clip-path'].includes(prop ?? ''), `keyframes move ${prop}`)
  for (const [, body] of motion.matchAll(/\[data-mo[^{]*\{([^}]*)\}/g)) for (const [, prop] of (body ?? '').matchAll(/([a-z-]+):/g)) assert.ok(['opacity', 'translate', 'scale', 'clip-path', 'animation'].includes(prop ?? ''), `the start sets ${prop}`)
  assert.ok(m.DONE_MS >= 700 + m.STAGGER_MS * m.STAGGER_MAX, 'the mark is dropped only after the longest entry')
})

test('the hero, the header, FAQ answers and running text are never marked', () => {
  const dir = new URL('./', import.meta.url), marked = (f: string) => readFileSync(new URL(f, dir), 'utf-8').match(/data-m="[a-z]+"/g) ?? []
  for (const f of ['hero.tsx', 'table/table.tsx', 'faces-grid.tsx']) assert.deepEqual(marked(f), [], f)
  for (const f of ['faq.tsx', 'trust.tsx']) assert.deepEqual(marked(f), ['data-m="head"'], `${f}: only its heading`)
  assert.doesNotMatch(readFileSync(new URL('../frame.tsx', dir), 'utf-8'), /data-m=/)
})
