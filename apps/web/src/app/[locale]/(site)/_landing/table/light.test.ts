// The light each table photo gives the hero's card: within the limits, and never so strong that the card stops being
// white paper with a readable code. From the repo root: node 'apps/web/src/app/[locale]/(site)/_landing/table/light.test.ts'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { LIMITS, lightVars, tinted, type Light } from './light.ts'
import { SCENES } from './scenes.ts'

const css = readFileSync(new URL('../../site.css', import.meta.url), 'utf-8'), tokens = readFileSync(new URL('../../../../tokens.css', import.meta.url), 'utf-8')
const token = (name: string) => {
  const v = new RegExp(`${name}:(#[0-9A-Fa-f]{6})`).exec(tokens)?.[1]
  assert.ok(v, `tokens.css sets ${name}`)
  return v
}
const lum = ([r, g, b]: readonly number[]) => {
  const c = (v: number) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4 }
  return 0.2126 * c(r ?? 0) + 0.7152 * c(g ?? 0) + 0.0722 * c(b ?? 0)
}
const hex = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16))
const within = (v: number, [lo, hi]: readonly [number, number]) => v >= lo && v <= hi

test('every scene has its light, inside the limits', () => {
  for (const s of SCENES) {
    const l: Light = s.light
    assert.ok(within(l.depth, LIMITS.depth), `${s.id}: depth ${l.depth}`)
    assert.ok(within(l.reach, LIMITS.reach), `${s.id}: reach ${l.reach}`)
    assert.ok(within(l.tone, LIMITS.tone), `${s.id}: tone ${l.tone}`)
    assert.deepEqual(Object.keys(lightVars(l)).sort(), ['--lt-depth', '--lt-reach', '--lt-shade', '--lt-tint', '--lt-tone'])
  }
  assert.throws(() => lightVars({ shade: '#000', depth: 0.3, reach: 0.05, tint: '255 255 255', tone: 0 }))
})

test('under every light the paper stays light and the code keeps its contrast', () => {
  const paper = token('--tbl-paper'), ink = lum(hex(token('--tbl-ink')))
  for (const s of SCENES) {
    const p = tinted(paper, s.light), ratio = (lum(p) + 0.05) / (ink + 0.05)
    assert.ok(ratio >= 15, `${s.id}: paper against ink is ${ratio.toFixed(1)}:1`)
    assert.ok(Math.max(...p) - Math.min(...p) <= 24, `${s.id}: the tint stays a hint, ${p.join(' ')}`)
  }
})

test('site.css lays the shadow down-right from the upper-left light, and only inside the table', () => {
  const rule = /\.site-tbl-shade\{[^}]*box-shadow:([^}]+)\}/.exec(css)?.[1]
  assert.ok(rule, 'site.css gives .site-tbl-shade its box-shadow')
  // Every shadow layer is offset right and down, or sits on the card's edge.
  for (const layer of rule.split(/,(?![^(]*\))/)) assert.doesNotMatch(layer.trim(), /^-/, `a shadow falls up or left: ${layer}`)
  // The photo-like shades (shadow colours, gradients) appear only in the hero table's own rules.
  for (const m of css.matchAll(/([^{}]+)\{[^{}]*(?:gradient\(|--lt-)[^{}]*\}/g)) assert.match(m[1] ?? '', /site-tbl/, `a photo shade outside the table: ${m[1]}`)
})
