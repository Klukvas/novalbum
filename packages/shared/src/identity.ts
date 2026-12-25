/** Guest names: one album never has two guests whose names read the same. Kept free of zod so browser bundles stay small. */
export const NAME_MAX = 40
export const AVATAR_TONES = 4

/** Latin letters and digits that pass for Cyrillic ones. Shared with the profanity filter. */
export const latinToCyr: Readonly<Record<string, string>> = {
  a: 'а',
  e: 'е',
  o: 'о',
  p: 'р',
  c: 'с',
  y: 'у',
  x: 'х',
  k: 'к',
  m: 'м',
  t: 'т',
  b: 'б',
  i: 'і',
  0: 'о',
  3: 'з',
  6: 'б',
  '@': 'а',
}

/** Format and control characters (zero-width space, soft hyphen, direction marks) hide nothing useful in a name. Tabs and line breaks stay, they read as spaces. */
export const stripInvisible = (s: string) => s.replace(/(?![\t\n\v\f\r])[\p{Cf}\p{Cc}]/gu, '')

const APOSTROPHES = /['ʼ‘`]/g
const CYRILLIC = /\p{Script=Cyrillic}/u
/** Letters only: digits stay digits, so the suffix in "Оля 3" survives. */
const LATIN_LOOKALIKES = /[a-z]/g

/** The form two names are compared in: "Оля", " оля " and "Oля" (Latin O) are the same name. */
export function nameKey(name: string): string {
  const key = stripInvisible(name).normalize('NFKC').replace(APOSTROPHES, '’').replace(/\s+/gu, ' ').trim().toLowerCase()
  return CYRILLIC.test(key) ? key.replace(LATIN_LOOKALIKES, (c) => latinToCyr[c] ?? c) : key
}

/** "Оля 3" → { base: "Оля", n: 3 }. A name without a number has n = 1. */
export function splitSuffix(name: string): { base: string; n: number } {
  const [, base, digits] = /^(.*\S) (\d{1,3})$/u.exec(name) ?? []
  const n = Number(digits)
  return base && n >= 2 ? { base, n } : { base: name, n: 1 }
}

/** "Оля", 3 → "Оля 3", cutting the base so the result fits the name limit. */
export function withSuffix(base: string, n: number): string {
  if (n <= 1) return [...base].slice(0, NAME_MAX).join('').trimEnd()
  const suffix = ` ${n}`
  return (
    [...base]
      .slice(0, NAME_MAX - suffix.length)
      .join('')
      .trimEnd() + suffix
  )
}

/** First letters of up to two words: "Андрій К." → "АК". */
export function initials(name: string): string {
  const letters = name
    .split(/\s+/u)
    .map((word) => /[\p{L}\p{N}]/u.exec(word)?.[0])
    .filter((c): c is string => Boolean(c))
  return letters.slice(0, 2).join('').toLocaleUpperCase()
}

/** A stable neutral tone 0..AVATAR_TONES-1 for initials, picked from the name key. */
export function avatarTone(key: string): number {
  let hash = 0
  for (const c of key) hash = (hash * 31 + (c.codePointAt(0) ?? 0)) >>> 0
  return hash % AVATAR_TONES
}

/** A random phrase from the list that differs from the current one, so "another name" always changes something. Empty list → current or "". */
export function pickNickname(list: readonly string[], current: string | null, random: () => number = Math.random): string {
  const others = list.filter((v) => v !== current)
  const pool = others.length ? others : list
  return pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))] ?? current ?? ''
}
