// node --test apps/api/scripts/hero-card.test.mjs
// The landing hero: its card layout matches the dictionary, its QR path is the whole code, and no scene puts anything
// under the card except the objects tucked under its edge on purpose.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import QR from 'qrcode'
import { build, cardNames, LOCALES, OUT, serialize } from './hero-card.mjs'
import { CARD_FIT, CLEAR, SCENES, SYMBOLS, VIEW } from '../../web/src/app/[locale]/(site)/_landing/table/scenes.ts'
import { parseQrSvg } from '../../web/src/app/[locale]/(site)/_landing/table/qr.ts'

test('card-layout.json is up to date with the dictionary and the card layout', () => {
  const saved = readFileSync(OUT, 'utf-8'), names = cardNames()
  for (const l of LOCALES) {
    const data = JSON.parse(saved)[l]
    assert.equal(data.name, names[l], `${l}: run node apps/api/scripts/hero-card.mjs`)
    // A long name is set on two lines in the display face.
    const printed = data.items.filter((i) => i.is === 'text' && i.font === 'd').map((i) => i.text).join(' ')
    assert.equal(printed, names[l], `${l}: the card does not print its name`)
  }
  assert.equal(saved, serialize(build(names)), 'run node apps/api/scripts/hero-card.mjs')
})

test('every card has one QR code inside the paper and only token colours', () => {
  for (const [l, { items }] of Object.entries(JSON.parse(readFileSync(OUT, 'utf-8')))) {
    const qr = items.filter((i) => i.is === 'qr')
    assert.equal(qr.length, 1, l)
    assert.ok(qr[0].x >= 26 && qr[0].y >= 26, `${l}: the paper margin is the quiet zone`)
    for (const i of items) if (i.fill) assert.match(i.fill, /^var\(--tbl-[a-z]+\)$/, l)
  }
})

/** Dark modules drawn by a path of `M x y.5` moves and `h` runs, as `qrcode` writes it. */
function darkModules(d) {
  let x = 0, y = 0, count = 0
  for (const [, op, a, b] of d.matchAll(/([Mmhv])([\d.]+)(?: ([\d.]+))?/g)) {
    if (op === 'M') { x = Number(a); y = Number(b) }
    else if (op === 'm') { x += Number(a); y += Number(b) }
    else if (op === 'h') { count += Number(a); x += Number(a) }
    else y += Number(a)
  }
  return { count, x, y }
}

test('the QR path covers every dark module of the code, for both kinds of link', async () => {
  for (const link of ['http://localhost:3000/uk', 'https://novalbum.com/a/Zq3k9X2mT8vB4nLp']) {
    const code = QR.create(link, { errorCorrectionLevel: 'M' }), n = code.modules.size
    const { size, d } = parseQrSvg(await QR.toString(link, { type: 'svg', margin: 0, errorCorrectionLevel: 'M' }))
    assert.equal(size, n, link)
    const dark = code.modules.data.reduce((sum, v) => sum + (v ? 1 : 0), 0)
    assert.equal(darkModules(d).count, dark, link)
  }
  assert.throws(() => parseQrSvg('<svg/>'))
})

const rad = (deg) => (deg * Math.PI) / 180

/** Axis-aligned box of a placed symbol, rotated about its centre. */
function box({ o, x, y, r = 0, s = 1 }) {
  const [w, h] = SYMBOLS[o], c = Math.abs(Math.cos(rad(r))), n = Math.abs(Math.sin(rad(r)))
  const bw = (w * c + h * n) * s, bh = (w * n + h * c) * s
  return { x0: x - bw / 2, x1: x + bw / 2, y0: y - bh / 2, y1: y + bh / 2 }
}

/** The card's footprint in scene units for a table of `aspect` (width / height) and a card `share` of its height. */
function footprint(aspect, share, grow = 1) {
  // `slice` scales by the larger ratio: wider tables crop the top and bottom, squarer ones the sides.
  const unitsPerPx = Math.min(VIEW.w / aspect, VIEW.h), w = share * unitsPerPx * grow, h = w / CARD_FIT.ratio
  return { x0: VIEW.w / 2 - w / 2, x1: VIEW.w / 2 + w / 2, y0: VIEW.h / 2 - h / 2, y1: VIEW.h / 2 + h / 2 }
}

const overlaps = (a, b) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1
const area = (b) => Math.max(0, b.x1 - b.x0) * Math.max(0, b.y1 - b.y0)
const inside = (a, b) => area({ x0: Math.max(a.x0, b.x0), x1: Math.min(a.x1, b.x1), y0: Math.max(a.y0, b.y0), y1: Math.min(a.y1, b.y1) }) / area(a)
const ASPECTS = { '4:3': 4 / 3, '1:1': 1, '7:6': 7 / 6, '16:10': 16 / 10 }

test('nothing sits in the clear zone around the card at 4:3, 1:1, 7:6 and 16:10', () => {
  for (const scene of SCENES) for (const [name, aspect] of Object.entries(ASPECTS)) {
    const zone = footprint(aspect, CARD_FIT.maxShare, CLEAR)
    for (const item of scene.items) if (!item.tuck) assert.ok(!overlaps(box(item), zone), `${scene.id} ${item.o} at ${item.x},${item.y} is in the clear zone at ${name}`)
  }
})

test('each scene tucks one or two objects under the edge of even the smallest card', () => {
  for (const scene of SCENES) {
    const tucked = scene.items.filter((i) => i.tuck)
    assert.ok(tucked.length >= 1 && tucked.length <= 2, scene.id)
    for (const item of tucked) for (const [name, aspect] of Object.entries(ASPECTS)) {
      const card = footprint(aspect, CARD_FIT.minShare)
      assert.ok(overlaps(box(item), card), `${scene.id} ${item.o} does not reach under the card at ${name}`)
      assert.ok(inside(box(item), card) < 0.6, `${scene.id} ${item.o} hides under the card at ${name}`)
    }
  }
})

test('the object that names each event stays mostly in view on the squarest crop', () => {
  const view = { x0: (VIEW.w - VIEW.h) / 2, x1: (VIEW.w + VIEW.h) / 2, y0: 0, y1: VIEW.h }
  for (const scene of SCENES) {
    const keys = scene.items.filter((i) => i.key)
    assert.ok(keys.length >= 1, scene.id)
    for (const item of keys) assert.ok(inside(box(item), view) >= 0.6, `${scene.id} ${item.o} is cropped away at 1:1`)
  }
})
