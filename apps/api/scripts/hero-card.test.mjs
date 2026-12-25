// node --test apps/api/scripts/hero-card.test.mjs
// The landing hero's card: its layout matches the dictionary and its QR path is the whole code. Where the card lies on
// each table photo is checked by _landing/table/photos.test.ts.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import QR from 'qrcode'
import { build, cardNames, LOCALES, OUT, serialize } from './hero-card.mjs'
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
