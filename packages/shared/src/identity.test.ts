import assert from 'node:assert/strict'
import { test } from 'node:test'
import { guestName } from './contracts'
import { avatarTone, AVATAR_TONES, initials, NAME_MAX, nameKey, pickNickname, splitSuffix, stripInvisible, withSuffix } from './identity'

test('names that read the same share a key', () => {
  for (const [a, b] of [
    ['Оля', ' оля '],
    ['Оля', 'ОЛЯ'],
    ['Андрій  К.', 'андрій к.'],
    ["Мар'яна", 'Мар’яна'],
    ['Марʼяна', 'Мар`яна'],
    ['Oля', 'Оля'],
    ['Kатя', 'Катя'],
    ['Łucja', 'łucja'],
    ['Ｏｌａ', 'ola'],
    ['Оля\u200B', 'Оля'],
    ['Ол\u00ADя', 'Оля'],
    ['Весела\tвидра', 'весела видра'],
  ] as const)
    assert.equal(nameKey(a), nameKey(b), `${a} / ${b}`)
})
test('different names keep different keys', () => {
  assert.notEqual(nameKey('Оля'), nameKey('Оля 2'))
  assert.equal(nameKey('Ola'), 'ola')
  assert.equal(nameKey('Anna K.'), 'anna k.')
  assert.equal(nameKey('Оля 3'), 'оля 3')
})
test('invisible characters are removed', () => {
  assert.equal(stripInvisible('х\u200Bу\u00ADй\u202E\u0007'), 'хуй')
  assert.equal(stripInvisible('Оля К.'), 'Оля К.')
})
test('a number at the end is a suffix', () => {
  assert.deepEqual(splitSuffix('Оля 2'), { base: 'Оля', n: 2 })
  assert.deepEqual(splitSuffix('Весела видра 12'), { base: 'Весела видра', n: 12 })
  assert.deepEqual(splitSuffix('Оля'), { base: 'Оля', n: 1 })
  assert.deepEqual(splitSuffix('Оля 1'), { base: 'Оля 1', n: 1 })
  assert.deepEqual(splitSuffix('2'), { base: '2', n: 1 })
  assert.deepEqual(splitSuffix('Оля2'), { base: 'Оля2', n: 1 })
})
test('"Оля 2" clashing becomes "Оля 3", not "Оля 2 2"', () => {
  const { base, n } = splitSuffix('Оля 2')
  assert.equal(withSuffix(base, n + 1), 'Оля 3')
})
test('a suffix never pushes a name past the limit', () => {
  const long = 'Д'.repeat(NAME_MAX)
  assert.equal(withSuffix(long, 12).length, NAME_MAX)
  assert.ok(withSuffix(long, 12).endsWith(' 12'))
  assert.equal(withSuffix('Оля', 1), 'Оля')
  assert.equal(withSuffix(`${'а'.repeat(37)} бв`, 2), `${'а'.repeat(37)} 2`)
})
test('initials take two words', () => {
  assert.equal(initials('Андрій К.'), 'АК')
  assert.equal(initials('весела видра'), 'ВВ')
  assert.equal(initials('Оля'), 'О')
  assert.equal(initials('Anna Maria Kowalska'), 'AM')
  assert.equal(initials('«Оля»'), 'О')
  assert.equal(initials('  '), '')
})
test('avatar tone is stable and in range', () => {
  for (const name of ['оля', 'андрій к.', 'весела видра', '']) {
    const tone = avatarTone(name)
    assert.ok(tone >= 0 && tone < AVATAR_TONES)
    assert.equal(avatarTone(name), tone)
  }
})
test('another nickname always differs', () => {
  const list = ['a', 'b', 'c']
  for (const r of [0, 0.34, 0.67, 0.999])
    assert.notEqual(
      pickNickname(list, 'b', () => r),
      'b',
    )
  assert.equal(
    pickNickname(['a'], 'a', () => 0.5),
    'a',
  )
  assert.ok(list.includes(pickNickname(list, null, () => 0.999)))
})
test('a guest name arrives clean', () => {
  assert.deepEqual(guestName.parse({ name: ' Весела\u200B   видра\u00AD ', animal: 'otter' }), { name: 'Весела видра', animal: 'otter' })
  assert.deepEqual(guestName.parse({ name: '\u200B \u2060' }), { name: null })
  assert.equal(guestName.parse({ name: 'Оля', animal: null }).animal, null)
  assert.equal(guestName.safeParse({ name: 'Оля', animal: 'dragon' }).success, false)
  assert.equal(guestName.safeParse({ name: 'Д'.repeat(NAME_MAX + 1) }).success, false)
  assert.equal(guestName.safeParse({ name: `${'Д'.repeat(NAME_MAX)}\u200B` }).success, true)
})
