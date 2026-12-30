import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { LOCALES } from './constants'
import { cookieNote, countedPage, cspWithVisits, metrilarkKey, optedOut, policiesNameMetrilark, visitsFor, type VisitsInput } from './visits'

const BODY = '0123456789abcdefghjkmnpqrstvwxyz0', KEY = `mlk_prod_pk_${BODY}`
const NAMED = ['… Sentry, Metrilark (visit counting) …', 'Metrilark', 'Sentry і Metrilark.'] as const
const CSP = "default-src 'self'; script-src 'self' 'nonce-bm9uY2U=' 'strict-dynamic' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; font-src 'self'; " +
  "img-src 'self' data: blob: https://media.test; media-src 'self' blob: https://media.test; connect-src 'self' https://media.test; worker-src 'self' blob:; " +
  "frame-src 'self'; frame-ancestors 'self'; form-action 'self'; base-uri 'none'; object-src 'none'"
const DOCUMENT: Record<string, string> = { host: 'novalbum.com', 'sec-fetch-dest': 'document', 'sec-fetch-mode': 'navigate' }
const input = (o: Partial<Omit<VisitsInput, 'header'>> & { headers?: Record<string, string> } = {}): VisitsInput => {
  const headers = o.headers ?? DOCUMENT
  return {
    key: KEY, legalPublished: 'true', policies: () => NAMED, appUrl: 'https://novalbum.com', pathname: '/uk', search: '', ...o,
    header: (n) => headers[n] ?? null,
  }
}

test('the key is accepted only in the shape the vendor script accepts', () => {
  for (const v of [KEY, `mlk_stg_pk_${BODY}`, `MLK_PROD_PK_${BODY.toUpperCase()}`]) assert.equal(metrilarkKey(v), v, v)
  for (const v of [undefined, null, '', 'mlk_prod_pk_', `mlk_prod_pk_${BODY.slice(1)}`, `mlk_prod_pk_${BODY}0`, `mlk_dev_pk_${BODY}`, `mlk_prod_dt_${BODY}`,
    `mlk_prod_pk_${BODY.slice(1)}i`, `mlk_prod_pk_${BODY.slice(1)}u`, `mlk_prod_pk_${BODY.slice(1)}-`, ` ${KEY}`, `${KEY}\n`, `${KEY}'`]) assert.equal(metrilarkKey(v), null, String(v))
})

test('only public pages without a secret or a referral code are counted', () => {
  for (const p of ['/uk', '/pl', '/en', '/uk/blog', '/pl/blog/jak-zrobic-album', '/en/for/wedding-photographers', '/uk/privacy', '/pl/terms', '/en/dpa'])
    assert.ok(countedPage(p), p)
  assert.ok(countedPage('/uk', '?utm_source=mail'))
  for (const [p, s] of ([
    ['/', ''], ['/uk/', ''], ['/uk/blog/', ''], ['/de', ''], ['/UK', ''], ['/ru/blog', ''], ['/uk', '?ref=CANARYREF'], ['/uk/blog', '?utm_source=x&ref='], ['/uk/register', '?ref=CANARYREF'],
    ['/a/Qx7vN2kLm9PzR4tW', ''], ['/a/Qx7vN2kLm9PzR4tW/join', '?i=iNv1t3AbCdEfGhIjKlMnOpQr'], ['/live/Qx7vN2kLm9PzR4tW', ''], ['/download/Qx7vN2kLm9PzR4tW', ''],
    ['/unsubscribe/Qx7vN2kLm9PzR4tW', ''], ['/s/olena-kovalenko', ''], ['/uk/login', ''], ['/uk/reset', '?token=CANARYRESET'], ['/uk/verify', '?token=x'],
    ['/uk/studio', ''], ['/uk/studio/albums/clx1abc2def', ''], ['/uk/notice', ''], ['/uk/for', ''], ['/uk/blog/a%2Fb', ''], ['/uk/blog/a%2fb', ''], ['/uk%2Fblog', ''],
    ['/uk/blog/a/b', ''], ['/uk/blog/Post', ''], ['//uk', ''], ['/uk/blog/..', ''], [`/uk/blog/${'a'.repeat(81)}`, ''], ['/uk/privacy/x', ''],
  ] as [string, string][])) assert.equal(countedPage(p, s), false, p + s)
})

test('the gate needs a valid key, LEGAL_PUBLISHED=true and all three policies naming the service', () => {
  assert.deepEqual(visitsFor(input()), { key: KEY, csp: true })
  let reads = 0
  const counted = () => { reads++; return NAMED }
  for (const o of [{ key: undefined }, { key: '' }, { key: 'mlk_prod_pk_short' }, { legalPublished: undefined }, { legalPublished: 'false' }, { legalPublished: 'TRUE' }])
    assert.deepEqual(visitsFor(input({ ...o, policies: counted })), { key: null, csp: false }, JSON.stringify(o))
  assert.equal(reads, 0, 'policies are read only once the key and LEGAL_PUBLISHED pass')
  for (const texts of [[], NAMED.slice(0, 2), [NAMED[0], 'Sentry only', NAMED[2]], ['metrilark', 'Metrilark', 'Metrilark'], [...NAMED, 'Metrilark']] as (readonly string[])[]) {
    assert.equal(policiesNameMetrilark(texts), false, JSON.stringify(texts))
    assert.deepEqual(visitsFor(input({ policies: () => texts })), { key: null, csp: false })
  }
  assert.ok(policiesNameMetrilark(NAMED))
})

test('the script is never offered on another host or with DNT or GPC', () => {
  for (const headers of [{ ...DOCUMENT, host: 'studio-olena.example' }, { ...DOCUMENT, host: 'www.novalbum.com' }, { ...DOCUMENT, host: 'novalbum.com.evil.test' },
    { 'sec-fetch-dest': 'document' }, { ...DOCUMENT, dnt: '1' }, { ...DOCUMENT, 'sec-gpc': '1' }] as Record<string, string>[])
    assert.deepEqual(visitsFor(input({ headers })), { key: null, csp: false }, JSON.stringify(headers))
  for (const appUrl of [undefined, '', 'not a url']) assert.deepEqual(visitsFor(input({ appUrl })), { key: null, csp: false })
  assert.deepEqual(visitsFor(input({ headers: { ...DOCUMENT, host: 'NovAlbum.com', dnt: '0', 'sec-gpc': '0' } })), { key: KEY, csp: true })
  assert.deepEqual(visitsFor(input({ headers: { host: 'novalbum.com' } })), { key: KEY, csp: true }, 'a browser without Sec-Fetch headers')
})

test('the CSP names the vendor only for a page load of a counted page', () => {
  // What the proxy sees of a router fetch: Next has already removed RSC and Next-Router-* from the headers.
  const fetched: Record<string, string> = { host: 'novalbum.com', 'sec-fetch-dest': 'empty', 'sec-fetch-mode': 'cors', 'sec-fetch-site': 'same-origin' }
  const rsc: Record<string, string> = { ...DOCUMENT, 'sec-fetch-dest': 'empty', 'sec-fetch-mode': 'cors', rsc: '1', 'next-router-state-tree': '%5B%5D' }
  for (const headers of [fetched, { ...fetched, 'next-url': '/uk' }, { host: 'novalbum.com', 'next-url': '/uk' }, rsc, { ...rsc, 'next-router-prefetch': '1' }, { host: 'novalbum.com', rsc: '1' }, { host: 'novalbum.com', 'next-router-prefetch': '1' },
    { host: 'novalbum.com', 'next-router-segment-prefetch': '/_tree' }, { ...DOCUMENT, 'sec-purpose': 'prefetch' }, { ...DOCUMENT, 'sec-purpose': 'prefetch;prerender' },
    { ...DOCUMENT, purpose: 'prefetch' }, { ...DOCUMENT, 'sec-fetch-dest': 'iframe' }, { ...DOCUMENT, 'sec-fetch-dest': 'script' }] as Record<string, string>[]) {
    const v = visitsFor(input({ headers }))
    assert.deepEqual(v, { key: KEY, csp: false }, JSON.stringify(headers))
    assert.equal(cspWithVisits(CSP, v), CSP)
  }
  for (const [pathname, search] of [['/uk/login', ''], ['/uk', '?ref=CANARYREF'], ['/uk/studio', '']] as [string, string][])
    assert.deepEqual(visitsFor(input({ pathname, search })), { key: KEY, csp: false }, pathname + search)

  const open = cspWithVisits(CSP, visitsFor(input()))
  const directives = (csp: string) => Object.fromEntries(csp.split('; ').map((d) => [d.split(' ')[0], d]))
  const before = directives(CSP), after = directives(open)
  assert.deepEqual(Object.keys(after), Object.keys(before))
  for (const [name, d] of Object.entries(after))
    assert.equal(d, ['script-src', 'connect-src'].includes(name) ? `${before[name]} https://in.metrilark.com` : before[name], name)
})

test('with the gate closed the CSP is the same string', () => {
  for (const o of [{ key: undefined }, { legalPublished: 'false' }, { policies: () => ['', '', ''] }, { headers: { ...DOCUMENT, dnt: '1' } }])
    assert.equal(cspWithVisits(CSP, visitsFor(input(o))), CSP)
})

test('Do Not Track and Global Privacy Control in the browser', () => {
  assert.equal(optedOut({}), false)
  assert.equal(optedOut({ doNotTrack: '0', globalPrivacyControl: false }, null), false)
  assert.equal(optedOut({ doNotTrack: 'unspecified' }), false)
  assert.equal(optedOut({ doNotTrack: '1' }), true)
  assert.equal(optedOut({}, '1'), true)
  assert.equal(optedOut({ globalPrivacyControl: true }), true)
})

const repo = (path: string) => readFileSync(join(__dirname, '../../..', path), 'utf8')

test('the policies the gate reads name the service and the key of the bar it shows', () => {
  const texts = LOCALES.map((l) => repo(`legal/${l}/privacy-policy.md`))
  assert.ok(policiesNameMetrilark(texts))
  for (const [i, t] of texts.entries()) {
    assert.match(t, /`cookie-note-visits`/, LOCALES[i])
    // apps/web/src/lib/legal.ts hides a page while any {…} is left unfilled, so only its four facts may appear.
    assert.deepEqual([...new Set(t.match(/\{.*?\}/g))].sort(), ['{address}', '{contact}', '{date}', '{entity}'], LOCALES[i])
  }
})

test('the cookie bar has a text and a key for counting on and off', () => {
  assert.deepEqual(cookieNote(false), { key: 'cookie-note', text: 'cookies.text' })
  assert.deepEqual(cookieNote(true), { key: 'cookie-note-visits', text: 'cookies.visits' })
  const rows = repo('apps/web/messages/dictionary.tsv').split(/\r?\n/).map((r) => r.split('\t'))
  for (const on of [false, true]) {
    const row = rows.find((r) => r[0] === `landing.${cookieNote(on).text}`)
    assert.ok(row && row.length === 4 && row.every((c) => c.trim()), String(on))
  }
})
