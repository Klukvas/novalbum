import test from 'node:test'
import assert from 'node:assert/strict'
import { journalLayout, visible } from './journal-layout'
let s = 7; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647
const ratios = (n: number) => Array.from({ length: n }, () => [1.5, 0.667, 1.5, 0.75, 1.78, 0.5625, 1][Math.floor(rnd() * 7)]!)
for (const width of [320, 360, 390, 640, 768, 1100, 1440, 1920]) for (const n of [0, 1, 2, 3, 7, 40, 3000]) test(`${n} photos at ${width}`, () => {
  const r = ratios(n), { boxes, height } = journalLayout(r, width)
  assert.equal(boxes.length, n)
  boxes.forEach((b, i) => { assert.ok(b.x >= -0.01 && b.x + b.w <= width + 0.01, `overflow ${i}`); assert.ok(b.y >= -0.01 && b.y + b.h <= height + 0.01); assert.ok(Math.abs(b.w / b.h - r[i]!) < 1e-6, 'crop') })
  for (let i = 0; i < n; i++) for (let j = i + 1; j < Math.min(n, i + 40); j++) { const a = boxes[i]!, b = boxes[j]!
    assert.ok(a.x + a.w <= b.x + .01 || b.x + b.w <= a.x + .01 || a.y + a.h <= b.y + .01 || b.y + b.h <= a.y + .01, `overlap ${i} ${j}`) }
})
test('windowing never misses a visible photo', () => { for (const w of [360, 1440]) { const { boxes, height } = journalLayout(ratios(3000), w)
  for (let t = 0; t < height; t += 733) { const [a, z] = visible(boxes, t, t + 900); boxes.forEach((b, i) => { if (b.y < t + 900 && b.y + b.h > t) assert.ok(i >= a && i < z, `missed ${i}`) }); assert.ok(z - a <= 90) } } })
test('3000 photos lay out within one frame', () => { const r = ratios(3000); journalLayout(r, 390); const t = performance.now(); for (let i = 0; i < 20; i++) journalLayout(r, 390); const ms = (performance.now() - t) / 20; console.log(`# layout ${ms.toFixed(2)} ms`); assert.ok(ms < 8) })
