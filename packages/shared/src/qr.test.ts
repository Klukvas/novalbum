import test from 'node:test'
import assert from 'node:assert/strict'
import { contrast, INK, PAPER } from './color'
import { qrStyle, templateInput } from './contracts'
import {
  alignments,
  QR_LOOKS,
  QR_PLAIN,
  qrCentre,
  qrCentreFor,
  qrDrawing,
  qrInitials,
  qrInk,
  qrLayout,
  qrMarkBox,
  qrSample,
  qrStyleEqual,
  qrUnprintable,
  type QrStyle,
} from './qr'

const full = (n: number) => ({ size: n, get: () => true })

test('two looks match field by field regardless of key order', () => {
  const a = { colour: '#1F3A68', dots: 'round' as const, corners: 'soft' as const, centre: 'initials' as const, caption: 'Hi' }
  const b: QrStyle = { caption: 'Hi', centre: 'initials', corners: 'soft', dots: 'round', colour: '#1F3A68' }
  assert.equal(qrStyleEqual(a, b), true)
  assert.equal(qrStyleEqual(a, { ...b, dots: 'square' }), false)
  assert.equal(qrStyleEqual(null, null), true)
  assert.equal(qrStyleEqual(a, null), false)
  assert.equal(qrStyleEqual({ ...QR_PLAIN, caption: null }, QR_PLAIN), true)
})

test('the schema takes a look and refuses anything else', () => {
  assert.deepEqual(qrStyle.parse({ colour: '#1F3A68', dots: 'round', corners: 'soft', centre: 'initials', caption: '  ' }), {
    colour: '#1F3A68',
    dots: 'round',
    corners: 'soft',
    centre: 'initials',
    caption: null,
  })
  for (const bad of [
    { ...QR_PLAIN, colour: 'red' },
    { ...QR_PLAIN, dots: 'star' },
    { ...QR_PLAIN, centre: 'photo' },
    { ...QR_PLAIN, caption: 'x'.repeat(33) },
  ])
    assert.equal(qrStyle.safeParse(bad).success, false)
  assert.equal(qrStyle.parse({ ...QR_PLAIN, caption: 'a\u200bb' }).caption, 'ab')
  // An older template without a look still reads.
  assert.equal(templateInput.parse({ locale: 'uk' }).qrStyle, undefined)
})
test('every colour ends up dark enough on the paper and on white, keeping its hue when it can', () => {
  for (let i = 0; i < 4096; i++) {
    const hex = '#' + [i >> 8, (i >> 4) & 15, i & 15].map((v) => v.toString(16).repeat(2)).join(''),
      { ink } = qrInk(hex)
    assert.ok(contrast(ink, PAPER) >= 7 && contrast(ink, '#FFFFFF') >= 7, hex)
  }
  assert.deepEqual(qrInk(INK), { ink: INK, adjusted: false })
  assert.equal(qrInk('#FFE066').adjusted, true)
  for (const l of QR_LOOKS) assert.equal(qrInk(l.style.colour).adjusted, false, l.id)
})
test('the centre is whole modules, at most about 5 %, clear of timing and alignment patterns', () => {
  for (let v = 1; v <= 40; v++) {
    const n = 17 + 4 * v,
      c = qrCentre(n)
    if (!c) continue
    assert.ok(Number.isInteger(c.x) && c.w === c.h && c.x * 2 + c.w === n, `v${v}`)
    assert.ok((c.w * c.h) / (n * n) <= 0.055, `v${v} area`)
    assert.ok(c.x > 7, `v${v} timing`)
    for (const [r, k] of alignments(n)) assert.ok(r + 5 < c.y || r > c.y + c.h || k + 5 < c.x || k > c.x + c.w, `v${v} alignment ${r},${k}`)
  }
  assert.ok(qrCentre(33) && qrCentre(41), 'the sizes our links use have a centre')
})
test('round dots keep 0.9 of a module, timing stays square, finders are whole shapes', () => {
  const d = qrDrawing(full(29), { ...QR_PLAIN, dots: 'round', corners: 'round' })
  assert.match(d.d, /a0\.45 0\.45 /)
  // Every dot is 0.9 wide: no smaller circle anywhere outside the finders.
  assert.ok(!/h0v0\.9|0\.8 0 0 1/.test(d.d))
  // The timing row 6 between the finders is one plain run of squares.
  assert.ok(d.d.includes('M7 6h15v1h-15z'), 'timing run')
  assert.equal((d.d.match(/M/g) ?? []).length > 9, true)
  assert.equal(qrDrawing(full(29), QR_PLAIN).centre, null)
  assert.ok(qrDrawing(full(29), { ...QR_PLAIN, centre: 'initials' }).centre)
})
test('a caption adds a frame around a quiet zone, none leaves the code as it is', () => {
  assert.deepEqual(qrLayout(25, null), { w: 25, h: 25, ox: 0, oy: 0, frame: null, caption: null })
  const l = qrLayout(25, { ...QR_PLAIN, caption: 'Наше весілля' })
  assert.ok(l.frame && l.caption && l.ox >= 2.5 && l.h > l.w)
})
test('initials come from the names', () => {
  assert.equal(qrInitials('Леся', 'Тарас'), 'ЛТ')
  assert.equal(qrInitials('Ювілей Марії', null), 'ЮМ')
  assert.equal(qrInitials('anna', null), 'A')
})

test('the drawings beside the choices are the shapes of the code itself', () => {
  for (const shape of ['square', 'soft', 'round'] as const) {
    const finder = qrDrawing(full(21), { ...QR_PLAIN, corners: shape }).d
    assert.ok(finder.startsWith(qrSample('corners', shape)), shape)
    assert.equal(qrSample('dots', shape).split('M').length - 1, 6)
  }
  assert.ok(qrSample('dots', 'round').includes('a0.45'))
})

test('only what the print can draw goes into a caption; it is refused, never changed', () => {
  assert.equal(qrUnprintable('Łucja & Ігор: «Дякуємо!» — 2027 №1…'), null)
  assert.equal(qrUnprintable('Свято 🎉!'), '🎉')
  assert.equal(qrUnprintable('I ♥ you'), '♥')
  const base = { colour: INK, dots: 'square', corners: 'square', centre: 'none' }
  const r = qrStyle.safeParse({ ...base, caption: 'Свято 🎉' })
  assert.equal(r.success, false)
  assert.equal(r.error?.issues[0]?.message, 'qr_caption_char')
  assert.equal(qrStyle.parse({ ...base, caption: '  Наше весілля ' }).caption, 'Наше весілля')
})

test('the centre the server and the screen both draw', () => {
  assert.equal(qrCentreFor('logo', false, 'ЛТ'), 'initials')
  assert.equal(qrCentreFor('logo', true, ''), 'logo')
  assert.equal(qrCentreFor('initials', false, ''), 'none')
  assert.equal(qrInitials('🎉 Леся', '愛'), 'Л')
  const c = qrCentre(33)!,
    b = qrMarkBox(c)
  assert.deepEqual([b.x - c.x, c.w - b.w], [0.5, 1])
})
