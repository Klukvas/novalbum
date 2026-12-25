// From the repo root: node --test --experimental-strip-types apps/web/src/lib/path-locale.test.ts
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isAlbumPath, localeRedirect, pathLocale } from './path-locale.ts'

const LOCALES = ['uk', 'pl', 'en'] as const

test('the first segment names the locale', () => {
  assert.equal(pathLocale('/pl/no-such', LOCALES), 'pl')
  assert.equal(pathLocale('/uk', LOCALES), 'uk')
})

test('a path without a locale, or a bogus header, gives no locale so the caller detects one', () => {
  assert.equal(pathLocale('/no-such-page', LOCALES), null)
  assert.equal(pathLocale('/ukx/blog', LOCALES), null)
  assert.equal(pathLocale('uk/blog', LOCALES), null)
  assert.equal(pathLocale('', LOCALES), null)
  assert.equal(pathLocale(null, LOCALES), null)
})

test('album, live and download paths keep the album wording', () => {
  assert.equal(isAlbumPath('/a/bad-token'), true)
  assert.equal(isAlbumPath('/live/x'), true)
  assert.equal(isAlbumPath('/download/x'), true)
  assert.equal(isAlbumPath('/about'), false)
  assert.equal(isAlbumPath('/uk/a/x'), false)
  assert.equal(isAlbumPath(null), false)
})

test('a locale-less path moves under the locale with the rest of it', () => {
  assert.equal(localeRedirect('/no-such-page', 'no-such-page', 'uk'), '/uk/no-such-page')
  assert.equal(localeRedirect('/xx/blog/post', 'xx', 'en'), '/en/xx/blog/post')
  assert.equal(localeRedirect('/%D1%84%D0%BE%D1%82%D0%BE/x', 'фото', 'uk'), '/uk/%D1%84%D0%BE%D1%82%D0%BE/x')
})

test('a header that does not match the matched segment is ignored', () => {
  assert.equal(localeRedirect('/other/path', 'xx', 'pl'), '/pl/xx')
  assert.equal(localeRedirect(null, 'xx', 'pl'), '/pl/xx')
  assert.equal(localeRedirect('//evil.example/xx', 'xx', 'pl'), '/pl/xx')
  assert.equal(localeRedirect('/xx\\evil', 'xx', 'pl'), '/pl/xx')
  assert.equal(localeRedirect('/%E0%A4%A/x', '%E0%A4%A', 'en'), '/en/%25E0%25A4%25A')
  assert.equal(localeRedirect(null, 'фото', 'uk'), '/uk/%D1%84%D0%BE%D1%82%D0%BE')
})
