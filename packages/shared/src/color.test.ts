import test from 'node:test'
import assert from 'node:assert/strict'
import { INK, NIGHT, PAPER, contrast, safeAccent } from './color'

test('every accent ends up readable on both themes', () => {
  for (const page of [PAPER, NIGHT])
    for (let i = 0; i < 4096; i++) {
      const hex = '#' + [i >> 8, (i >> 4) & 15, i & 15].map((v) => v.toString(16).repeat(2)).join('')
      const { accent, onAccent } = safeAccent(hex, page)
      assert.ok(contrast(accent, page) >= 3, `${hex} on ${page}`)
      assert.ok(contrast(accent, onAccent) >= 4.5, `${hex} text`)
    }
})
test('a colour that already passes is untouched', () => {
  assert.deepEqual(safeAccent(INK, PAPER), { accent: INK, onAccent: '#FFFFFF', adjusted: false })
})
