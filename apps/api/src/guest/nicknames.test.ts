import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ANIMALS, LOCALES, NAME_MAX, NICKNAMES_PER_ANIMAL, nameKey } from '@app/shared'
import { describe, expect, test } from 'vitest'
import { isProfane } from './profanity'

/** Ready-made names are shown at children's parties and funerals alike, so they are checked like typed ones and then some. */
const dictionary = readFileSync(join(__dirname, '../../../web/messages/dictionary.tsv'), 'utf-8')
const rows = dictionary
  .split('\n')
  .map((line) => line.split('\t'))
  .filter(([key]) => key?.startsWith('guest.nick.'))
const ids = rows.map(([key]) => key?.slice('guest.nick.'.length))
const expectedIds = ANIMALS.flatMap((animal) => Array.from({ length: NICKNAMES_PER_ANIMAL }, (_, i) => `${animal}${i + 1}`))
/** Mild words that must never end up in a name: drunk, stupid, fat, in every language we speak. */
const denied = [/п[’']ян/i, /дурн/i, /товст/i, /pijan/i, /głup/i, /grub/i, /drunk/i, /stupid/i, /fat\b/i]
const PHRASE_MAX = 36

test('every animal has exactly its phrases, no more and no fewer', () => {
  expect([...ids].sort()).toEqual([...expectedIds].sort())
})

describe.each(LOCALES.map((locale, i) => [locale, i + 1] as const))('%s', (_locale, column) => {
  const phrases = rows.map((cells) => cells[column] ?? '')

  test('30 distinct phrases', () => {
    expect(phrases).toHaveLength(ANIMALS.length * NICKNAMES_PER_ANIMAL)
    expect(new Set(phrases.map(nameKey)).size).toBe(phrases.length)
  })
  test('short enough to take a suffix', () => {
    for (const phrase of phrases) expect(phrase.length, phrase).toBeLessThanOrEqual(Math.min(PHRASE_MAX, NAME_MAX))
  })
  test('kind words only', () => {
    for (const phrase of phrases) {
      expect(isProfane(phrase), phrase).toBe(false)
      expect(
        denied.some((word) => word.test(phrase)),
        phrase,
      ).toBe(false)
    }
  })
})
