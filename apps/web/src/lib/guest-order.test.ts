// From the repo root: node --test --experimental-strip-types apps/web/src/lib/guest-order.test.ts
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sortGuests } from './guest-order.ts'

const g = (id: string, name: string | null, count: number) => ({ id, name, count })

test('most photos first', () => {
  assert.deepEqual(
    sortGuests([g('a', 'Оля', 1), g('b', 'Марта', 5), g('c', null, 3)]).map((x) => x.id),
    ['b', 'c', 'a'],
  )
})

test('on equal counts named guests come before unnamed ones, then by name', () => {
  assert.deepEqual(
    sortGuests([g('a', null, 2), g('b', 'Оля', 2), g('c', 'Ірина', 2)], 'uk').map((x) => x.id),
    ['c', 'b', 'a'],
  )
})

test('equal rows keep a stable order by id', () => {
  assert.deepEqual(
    sortGuests([g('z', null, 1), g('m', null, 1), g('k', 'Ann', 1), g('b', 'Ann', 1)]).map((x) => x.id),
    ['b', 'k', 'm', 'z'],
  )
})

test('the input is left as it was', () => {
  const list = [g('a', 'A', 1), g('b', 'B', 2)]
  sortGuests(list)
  assert.deepEqual(
    list.map((x) => x.id),
    ['a', 'b'],
  )
})
