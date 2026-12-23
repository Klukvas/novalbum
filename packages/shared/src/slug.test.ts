import assert from 'node:assert/strict'
import { test } from 'node:test'
import { slugify, slugProblem } from './slug'

test('a studio name turns into a readable address', () => {
  for (const [name, slug] of [['Олена Гай', 'olena-hai'], ['Їжак і Юля', 'yizhak-i-yulia'], ['Розгін', 'rozghin'], ['Łucja Żółć', 'lucja-zolc'], ['  Studio & Co.  ', 'studio-co'], ['Мар’яна', 'mariana'], ['写真', ''], ['Studio', ''], ['12', '']] as const) assert.equal(slugify(name), slug, name)
  assert.ok(slugify('Дуже довга назва фотостудії з міста Лева та околиць').length <= 40)
})
test('addresses are checked', () => {
  for (const v of ['ab', 'a'.repeat(41), 'Olena', 'olena_hai', '-olena', 'olena-', 'olena--hai', 'олена', 'a/b', '12345', 'a b']) assert.equal(slugProblem(v), 'slug_format', v)
  for (const v of ['admin', 'api', 'preview', 'studio']) assert.equal(slugProblem(v), 'slug_reserved', v)
  for (const v of ['olena-hai', 'abc', '7days', 'foto-2026']) assert.equal(slugProblem(v), null, v)
})
