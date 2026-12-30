import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARD_H, CARD_W, cardLayout, type Measure } from './card'
import { CARD_DESIGNS } from './contracts'
import { luminance } from './color'

const wide: Measure = (t, f, s) => t.length * s * (f === 't' ? 0.56 : 0.6)
test('nothing leaves the card and the code keeps its place, whatever the names are', () => {
  for (const design of CARD_DESIGNS) for (const [nameA, nameB] of [['Ян', null], ['Леся', 'Максим'], ['Александрина-Марія-Вікторія Коваль', 'Володимир-Святослав Багатозначний'], ['День народження компанії «Північний вітер» і друзів', null], ['Ж'.repeat(60), 'Щ'.repeat(60)]] as const) for (const locale of ['uk', 'pl', 'en'] as const) for (const studio of [null, 'Студія', 'Дуже довга назва весільної фотостудії з Києва та Львова, відділ портретів']) {
    const items = cardLayout({ design, locale, nameA, nameB, date: '20.06.2026', studio, accent: '#F5E6A0', coverRatio: 0.66 }, wide), at = `${design} ${locale} ${nameA} ${studio}`
    const qr = items.find((i) => i.is === 'qr')!
    assert.ok(qr.is === 'qr' && qr.s >= 90 && qr.y + qr.s < CARD_H - 40, at)
    for (const i of items) if (i.is === 'text') {
      assert.ok(i.x >= 10 && i.x + wide(i.text, i.font, i.size) <= CARD_W - 10 && i.y < CARD_H - 10, `${at}: ${i.text}`)
      const over = qr.is === 'qr' && i.y > qr.y && i.y - i.size * 0.7 < qr.y + qr.s && i.x < qr.x + qr.s && i.x + wide(i.text, i.font, i.size) > qr.x
      assert.ok(!over, `${at}: "${i.text}" runs into the code`)
    }
    assert.ok(qr.is === 'qr' && luminance(qr.fill) < 0.05, 'the code is dark')
  }
})

test('the table card: a large centred code, the title above it in the display face, a hairline frame inside the edge', () => {
  for (const locale of ['uk', 'pl', 'en'] as const) for (const [nameA, nameB] of [['Ваша подія', null], ['Леся', 'Максим'], ['День народження компанії «Північний вітер» і друзів', null]] as const) {
    const items = cardLayout({ design: 'table', locale, nameA, nameB, date: '20.06.2026', studio: 'Студія', accent: '#2F5D50' }, wide), at = `${locale} ${nameA}`
    const qr = items.find((i) => i.is === 'qr')
    assert.ok(qr?.is === 'qr' && qr.s / CARD_W >= 0.55 && qr.s / CARD_W <= 0.6, `${at}: the code is 55–60 % of the width`)
    assert.ok(Math.abs(qr.x + qr.s / 2 - CARD_W / 2) < 0.01, `${at}: the code is centred`)
    const title = items.filter((i) => i.is === 'text' && i.font !== 't')
    assert.ok(title.length >= 1 && title.every((i) => i.y < qr.y - 20), `${at}: the title is above the code`)
    const under = items.filter((i) => i.is === 'text' && i.y > qr.y + qr.s)
    assert.ok(under.length >= 3, `${at}: a line, the small print and the notice under the code`)
    // Four thin rules, all inside the edge; the accent never reaches this design.
    const rules = items.filter((i) => i.is === 'rect' && Math.min(i.w, i.h) < 1)
    assert.equal(rules.length, 4, at)
    for (const r of rules) assert.ok(r.is === 'rect' && r.x >= 10 && r.y >= 10 && r.x + r.w <= CARD_W - 10 && r.y + r.h <= CARD_H - 10, at)
    for (const i of items) if (i.is !== 'photo') assert.notEqual(i.fill.toUpperCase(), '#2F5D50', `${at}: no accent`)
  }
})
