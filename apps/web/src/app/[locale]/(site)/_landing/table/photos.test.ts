// The hero's table photos: the manifest written by `node scripts/site-pictures.mjs --tables` is complete and current,
// and at every table shape the card lies on the clear area marked for its photo.
// From the repo root: node 'apps/web/src/app/[locale]/(site)/_landing/table/photos.test.ts'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { ASPECT, cardIn, clearIn, cropFor, LADDER, widthsFor, within, type CropKind, type Rect, type Size } from './crop.ts'
import { CARD_FIT, CARD_MARGIN, SCENES } from './scenes.ts'

interface File { width: number; file: string; bytes: number }
interface Cut { crop: Rect; avif: File[]; webp: File[] }
type Entry = { source: Size & { name: string } } & Record<CropKind, Cut>

const RERUN = 'run node scripts/site-pictures.mjs --tables'
const manifest = JSON.parse(readFileSync(new URL('./photos.json', import.meta.url), 'utf-8')) as Record<string, Entry>
const PUBLIC = new URL('../../../../../../public/demo/tables/', import.meta.url)
const FIT = { share: CARD_FIT.maxShare, ratio: CARD_FIT.ratio, margin: CARD_MARGIN }
const KINDS: readonly CropKind[] = ['phone', 'wide']
/** From a 900 px phone-like column to a 2560 px desktop: the tables the hero can show. */
const TABLES = { '3:4': 3 / 4, '1:1': 1, '7:6': 7 / 6, '4:3': 4 / 3, '16:10': 16 / 10, '2:1': 2 }
/** The first table is the one file a phone fetches before the page has loaded (docs/QA.md). */
const FIRST_PHONE_BUDGET = 45 * 1024

const entry = (id: string): Entry => {
  const e = manifest[id]
  if (!e) throw new Error(`photos.json has no ${id}: ${RERUN}`)
  return e
}

test('the manifest lists every scene, and every file it names is in public/demo/tables', () => {
  assert.deepEqual(Object.keys(manifest).sort(), SCENES.map((s) => s.id).sort(), RERUN)
  for (const s of SCENES) for (const kind of KINDS) for (const f of [...entry(s.id)[kind].avif, ...entry(s.id)[kind].webp]) {
    assert.ok(existsSync(new URL(f.file, PUBLIC)), `${f.file} is missing: ${RERUN}`)
    assert.match(f.file, new RegExp(`^${s.id}-${kind}-${f.width}-[0-9a-f]{8}\\.(avif|webp)$`))
  }
})

test('the manifest matches the crops and widths crop.ts gives today', () => {
  for (const s of SCENES) for (const kind of KINDS) {
    const e = entry(s.id), cut = e[kind]
    assert.deepEqual(cut.crop, cropFor(kind, e.source, s.clear, FIT), `${s.id} ${kind}: ${RERUN}`)
    assert.deepEqual(cut.avif.map((f) => f.width), widthsFor(cut.crop.width, LADDER[kind].avif), `${s.id} ${kind}`)
    assert.deepEqual(cut.webp.map((f) => f.width), [Math.min(LADDER[kind].webp, cut.crop.width)], `${s.id} ${kind}`)
  }
})

test('each crop stays inside its source and keeps its shape', () => {
  for (const s of SCENES) for (const kind of KINDS) {
    const { source } = entry(s.id), { crop } = entry(s.id)[kind]
    assert.ok(crop.left >= 0 && crop.top >= 0 && crop.left + crop.width <= source.width && crop.top + crop.height <= source.height, `${s.id} ${kind}`)
    const aspect = crop.width / crop.height
    if (kind === 'phone') assert.ok(Math.abs(aspect - ASPECT.phone) < 0.01, `${s.id} phone is ${aspect.toFixed(3)}`)
    else assert.ok(aspect >= ASPECT.phone - 0.01 && aspect <= ASPECT.wideMax + 0.01, `${s.id} wide is ${aspect.toFixed(3)}`)
  }
})

/** The part of the crop a table of `aspect` shows under `object-fit: cover`, centred. */
function shown(crop: Rect, aspect: number): Rect {
  const width = Math.min(crop.width, crop.height * aspect), height = Math.min(crop.height, crop.width / aspect)
  return { left: crop.left + (crop.width - width) / 2, top: crop.top + (crop.height - height) / 2, width, height }
}

/** The card lies turned by --tbl-turn (tokens.css): its upright bounding box, with the margin, must stay on the clear area. */
const TURN = Number(/--tbl-turn:(-?[\d.]+)deg/.exec(readFileSync(new URL('../../../../tokens.css', import.meta.url), 'utf-8'))?.[1] ?? 0)
function turned(fit: typeof FIT, deg: number) {
  const a = (Math.abs(deg) * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), w = 1, h = 1 / fit.ratio
  const bw = w * c + h * s, bh = h * c + w * s
  return { ...fit, share: fit.share * bw, ratio: bw / bh }
}

test('the card, turned as it lies, and its margin stay on the clear area at every table shape', () => {
  assert.ok(Math.abs(TURN) <= 2.5, `the card turns ${TURN}°, at most 2.5°`)
  const fit = turned(FIT, TURN)
  for (const s of SCENES) for (const kind of KINDS) for (const [name, aspect] of Object.entries(TABLES)) {
    // Phones only ever show the 4:3 crop on a 4:3 table; the wide crop covers every shape from 900 px.
    if (kind === 'phone' && aspect !== 4 / 3) continue
    const { source } = entry(s.id), view = shown(entry(s.id)[kind].crop, aspect)
    assert.ok(within(cardIn(view, fit), clearIn(source, s.clear)), `${s.id} ${kind}: the card leaves the clear area on a ${name} table`)
  }
})

test('the first table on a phone stays within its budget', () => {
  const first = SCENES[0]
  assert.ok(first)
  for (const f of entry(first.id).phone.avif) assert.ok(f.bytes <= FIRST_PHONE_BUDGET, `${f.file} is ${Math.round(f.bytes / 1024)} KB`)
})

test('site.css sizes the card by the same share of the table', () => {
  const css = readFileSync(new URL('../../site.css', import.meta.url), 'utf-8')
  const sizes = [...css.matchAll(/--card-w:(?:round\(down,)?min\((\d+)cqh,(\d+)px\)/g)]
  assert.ok(sizes.length >= 2, 'site.css sets --card-w in the plain and the rounded rule')
  for (const [, cqh] of sizes) assert.equal(Number(cqh) / 100, CARD_FIT.maxShare)
})
