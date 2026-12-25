/**
 * Phone screens of the guest album for the landing carousel, in uk, pl and en.
 *   node e2e/site-screens.mjs
 * Needs `pnpm infra`, `pnpm db:migrate` and `pnpm dev` (API, worker, web). Writes apps/web/public/demo/screens/{l}/{name}-390.avif, -780.avif, -780.webp.
 * One event-neutral album from design/synthetic-photos; wedding pictures stay out. No face results, no guest comments.
 */
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
import { SOURCES, unique } from '../scripts/lib.mjs'
import { chromium, ok, studio, WEB } from './kit.mjs'

const OUT = join(import.meta.dirname, '../apps/web/public/demo/screens'), MESSAGES = join(import.meta.dirname, '../apps/web/messages')
const LOCALES = { uk: { tag: 'uk-UA', zone: 'Europe/Kyiv' }, pl: { tag: 'pl-PL', zone: 'Europe/Warsaw' }, en: { tag: 'en-GB', zone: 'Europe/London' } }
/** Fictional, the same person in every language. Album data, not interface text, so it lives here and not in the dictionary. */
const TITLES = { uk: 'День народження Марти', pl: 'Urodziny Marty', en: 'Marta’s birthday' }
// Left out for wedding cues: confetti, sparklers, dance, guests-walk (white dress), friends (matching bridesmaid dresses),
// toast and friends-men (boutonnieres), musician (ceremony rows), cake (tiered white cake).
const PHOTOS = ['candles', 'flash-party', 'glasses', 'phone-table', 'table-detail', 'table']
// The cover and the open photo differ from the first one in the feed, so no slide repeats another.
// The cover is not glasses: the landing's hosts section already shows that picture.
const COVER = 'table', OPEN = 'flash-party', UPLOADS = ['flash-party', 'candles', 'glasses', 'phone-table', 'table-detail', 'table'], FINISHED_UPLOADS = 2
const EVENT_DAY = '2026-09-12', NOW = new Date('2026-09-13T16:20:00Z')
const VIEWPORT = { width: 390, height: 780 }, WIDTHS = [390, 780], MAX_AVIF_780 = 80 * 1024, MAX_DIR = 3 * 1024 * 1024
const WEDDING = /wedding|весілл|наречен|wesel|ślub|panna młoda|bride/i

const messages = Object.fromEntries(Object.keys(LOCALES).map((l) => [l, JSON.parse(readFileSync(join(MESSAGES, `${l}.json`), 'utf8'))]))
const say = (l, key) => { const v = key.split('.').reduce((o, k) => o?.[k], messages[l]); if (typeof v !== 'string') throw new Error(`no message ${key} in ${l}`); return v }
/** Keys whose text must be on each screen; the same keys in the other languages must not be. */
const EXPECT = {
  album: ['guest.tabPhotographer', 'guest.findButton', 'guest.facesNotice'],
  feed: ['guest.tabPhotographer', 'guest.tabMine'],
  lightbox: ['guest.commentPlaceholder', 'guest.share'],
  consent: ['guest.consentTitle', 'guest.consentCheck', 'guest.takeSelfie'],
  upload: ['guest.keepOpen', 'guest.addMore', 'guest.toAlbum'],
}

/** The photographer's half: photos in a fixed order (by time taken), the cover, the event day. */
async function makeAlbum() {
  const s = await studio({ faces: true, nameA: TITLES.uk })
  await s.me('PUT', '/studio/brand', { studioName: 'Olena Hai', accent: null, fontPair: 'journal', theme: 'light', linkUrl: null, about: null, leadMode: 'FORM' })
  const ids = {}
  for (const [i, name] of PHOTOS.entries()) {
    const taken = `2026:09:12 ${String(15 + Math.floor(i / 6)).padStart(2, '0')}:${String((i % 6) * 10).padStart(2, '0')}:00`
    ids[name] = await s.add(`IMG_${String(i + 1).padStart(4, '0')}.jpg`, await sharp(join(SOURCES, `${name}.jpg`)).resize(2000).withExif({ IFD2: { DateTimeOriginal: taken } }).jpeg({ quality: 86 }).toBuffer())
  }
  await s.settle()
  await s.me('PUT', s.base, { nameB: null, eventDate: EVENT_DAY, coverId: ids[COVER] })
  return { ...s, ids }
}
/** Files a guest picks for the upload screen; byte-unique so the server never calls them duplicates. */
const guestFiles = () => Promise.all(UPLOADS.map(async (name, i) => ({ name: `IMG_${7101 + i}.jpg`, mimeType: 'image/jpeg', buffer: unique(await sharp(join(SOURCES, `${name}.jpg`)).resize(1600).jpeg({ quality: 82 }).toBuffer()) })))

/** Holds the upload in the middle: the first files "arrive", the rest never get an answer. Nothing reaches storage.
 * Files are told apart by size, so the same ones finish on every run whatever order the browser sends them in. */
async function freezeUploads(page, files) {
  const arrive = new Set(files.slice(0, FINISHED_UPLOADS).map((f) => f.buffer.length))
  ok(arrive.size === FINISHED_UPLOADS && new Set(files.map((f) => f.buffer.length)).size === files.length, 'every upload file has its own size')
  await page.route((url) => !url.pathname.startsWith('/api/') && url.origin !== new URL(WEB).origin, (route) => {
    if (route.request().method() !== 'PUT') return route.continue()
    if (arrive.has(route.request().postDataBuffer()?.length)) return route.fulfill({ status: 200, headers: { etag: '"frozen"', 'access-control-allow-origin': '*', 'access-control-expose-headers': 'ETag' } })
  })
  await page.route('**/api/g/*/uploads/*/complete', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }))
  await page.route('**/api/g/*/uploads/status', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }))
}

const settled = (page) => page.waitForFunction(() => [...document.images].filter((i) => { const r = i.getBoundingClientRect(); return r.bottom > 0 && r.top < window.innerHeight && r.width > 0 }).every((i) => i.complete && i.naturalWidth > 0))
const STEPS = {
  album: async () => {},
  feed: async (p) => { await p.getByRole('tablist').evaluate((el) => window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - 8, behavior: 'instant' })); await p.waitForTimeout(600) },
  lightbox: async (p, { link, ids }) => { await p.goto(`${link}?p=${ids[OPEN]}`); await p.locator('.lb').waitFor(); await p.waitForTimeout(900)
    // The dialog focuses Close; a finger never sees that ring, so the picture leaves it out.
    await p.evaluate(() => document.activeElement?.blur()) },
  consent: async (p, { l }) => { await p.getByRole('button', { name: say(l, 'guest.findButton'), exact: true }).first().click(); await p.getByRole('heading', { name: say(l, 'guest.consentTitle') }).waitFor(); await p.getByLabel(say(l, 'guest.consentCheck')).check() },
  upload: async (p, { l, files }) => {
    await freezeUploads(p, files)
    await p.getByTestId('gallery').setInputFiles(files)
    await p.getByRole('dialog', { name: say(l, 'guest.nameTitle') }).getByRole('button', { name: say(l, 'common.done') }).click()
    await p.locator('dialog.up').waitFor(); await p.waitForFunction((n) => document.querySelectorAll('.up-cell:not(.wait)').length >= n, FINISHED_UPLOADS); await p.waitForTimeout(1200)
  },
}

/** Everything a person or a screen reader gets from the page: visible text, labels and placeholders. */
const pageText = (p) => p.evaluate(() => [document.body.innerText, ...[...document.querySelectorAll('[aria-label],[placeholder]')].flatMap((e) => [e.getAttribute('aria-label'), e.getAttribute('placeholder')])].filter(Boolean).join('\n'))
function checkLanguage(text, l, name) {
  for (const key of EXPECT[name]) {
    ok(text.includes(say(l, key)), `${l}/${name} shows "${say(l, key)}"`)
    for (const other of Object.keys(LOCALES).filter((x) => x !== l && say(x, key) !== say(l, key))) if (text.includes(say(other, key))) throw new Error(`FAILED: ${l}/${name} also shows the ${other} text of ${key}`)
  }
  ok(!WEDDING.test(text) && text.includes(TITLES[l]), `${l}/${name} has the title in its language and no wedding words`)
}
async function save(png, dir, name) {
  for (const w of WIDTHS) await sharp(png).resize(w).avif({ quality: w === 390 ? 52 : 46, effort: 7 }).toFile(join(dir, `${name}-${w}.avif`))
  await sharp(png).resize(780).webp({ quality: 72, effort: 6 }).toFile(join(dir, `${name}-780.webp`))
  const size = statSync(join(dir, `${name}-780.avif`)).size; ok(size <= MAX_AVIF_780, `${name}-780.avif is ${Math.round(size / 1024)} KB`)
}
async function shoot(browser, s, l, files) {
  const dir = join(OUT, l); rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true })
  const { link } = await s.album()
  for (const [name, step] of Object.entries(STEPS)) {
    // A new window per screen: the upload queue lives in IndexedDB and would come back on the next page.
    const ctx = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: LOCALES[l].tag, timezoneId: LOCALES[l].zone, reducedMotion: 'reduce' }), p = await ctx.newPage()
    await ctx.addCookies([{ name: 'locale', value: l, url: WEB }]); await p.clock.setFixedTime(NOW)
    // Under `next dev` React runs effect cleanups twice and revokes the upload thumbnails while they are still shown.
    await ctx.addInitScript(() => { URL.revokeObjectURL = () => {} })
    await p.goto(link); await p.getByRole('heading', { level: 1 }).waitFor()
    await p.addStyleTag({ content: 'nextjs-portal{display:none!important}' })
    await step(p, { l, files, link, ids: s.ids }); await settled(p)
    checkLanguage(await pageText(p), l, name)
    await save(await p.screenshot(), dir, name)
    await p.unrouteAll({ behavior: 'ignoreErrors' }); await ctx.close()
  }
}

const s = await makeAlbum(), browser = await chromium.launch()
for (const l of Object.keys(LOCALES)) { await s.me('PUT', s.base, { nameA: TITLES[l] }); await shoot(browser, s, l, await guestFiles()) }
await browser.close()
const total = Object.keys(LOCALES).flatMap((l) => readdirSync(join(OUT, l)).map((f) => statSync(join(OUT, l, f)).size)).reduce((a, b) => a + b, 0)
ok(total <= MAX_DIR, `all screens together are ${Math.round(total / 1024)} KB`)
