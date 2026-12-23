import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARD_H, CARD_W, cardLayout, type CardDesign, type Measure } from './card'
import { luminance } from './color'

const wide: Measure = (t, f, s) => t.length * s * (f === 't' ? 0.56 : 0.6)
const designs: CardDesign[] = ['journal', 'classic', 'photo', 'colour']
test('nothing leaves the card and the code keeps its place, whatever the names are', () => {
  for (const design of designs) for (const [nameA, nameB] of [['Ян', null], ['Леся', 'Максим'], ['Александрина-Марія-Вікторія Коваль', 'Володимир-Святослав Багатозначний'], ['День народження компанії «Північний вітер» і друзів', null], ['Ж'.repeat(60), 'Щ'.repeat(60)]] as const) for (const locale of ['uk', 'pl', 'en'] as const) for (const studio of [null, 'Студія', 'Дуже довга назва весільної фотостудії з Києва та Львова, відділ портретів']) {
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
