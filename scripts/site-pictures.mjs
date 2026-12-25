/**
 * Phone-sized copies of the pictures on the landing page and in the blog: AVIF for browsers that take it, WebP as the fallback (lib/pic.tsx).
 * Run after changing a picture: node scripts/site-pictures.mjs [name ...]
 * Names limit the run to those pictures (party, not party.jpg), so the others are not encoded again and stay byte-identical in git.
 * `node scripts/site-pictures.mjs --thumbs` writes only the square tiles of the face grid (THUMB in lib/pic.tsx) to public/demo/thumbs.
 * `node scripts/site-pictures.mjs --tables` cuts the hero's table photos (design/synthetic-photos/tables) into public/demo/tables
 * and writes their list to _landing/table/photos.json. A `<id>-2x.png|jpg` source is taken over `<id>.jpg|png` when present.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
import { cropFor, LADDER, widthsFor } from '../apps/web/src/app/[locale]/(site)/_landing/table/crop.ts'
import { CARD_FIT, CARD_MARGIN, SCENES } from '../apps/web/src/app/[locale]/(site)/_landing/table/scenes.ts'

const dir = join(import.meta.dirname, '../apps/web/public/demo')
const AVIF_WIDTHS = [640, 960, 1200]
// Only these widths are referenced by the WebP srcset in lib/pic.tsx.
const WEBP_WIDTHS = [640, 1200]

const THUMB_SOURCE = join(import.meta.dirname, '../design/synthetic-photos')
const THUMB_DIR = join(dir, 'thumbs')
const THUMB_AVIF_WIDTHS = [240, 480]
const THUMB_WEBP_WIDTHS = [240]
/** The face grid (faces-grid.tsx): the same synthetic person, the selfie she searches with, and photos without her.
 * Each was looked at for wedding cues; found-6 has them, and flash-party shows a woman too like her to read as "not her". */
const THUMBS = ['found-1', 'found-2', 'found-3', 'found-4', 'found-5', 'found-7', 'selfie-a', 'candles', 'glasses', 'phone-table', 'table-detail', 'table', 'field']

/** Where attention cropping cut a face: portraits keep their top, and the selfie is a crop of the face alone (a 72 px circle). */
const THUMB_CROP = { 'found-5': { position: 'north' }, 'found-7': { position: 'north' }, 'selfie-a': { extract: { left: 216, top: 90, width: 420, height: 420 } } }

const encode = (image, format, avifQuality = 50) => format === 'avif' ? image.avif({ quality: avifQuality, effort: 7 }) : image.webp({ quality: 72, effort: 6 })
// The 480 px tiles are only taken by 2x screens, where a lower quality does not show and keeps the grid under 120 KB.
const THUMB_AVIF_QUALITY = { 240: 50, 480: 36 }

const writeThumbs = async () => {
  mkdirSync(THUMB_DIR, { recursive: true })
  const jobs = THUMBS.flatMap((name) => [...THUMB_AVIF_WIDTHS.map((w) => [name, w, 'avif']), ...THUMB_WEBP_WIDTHS.map((w) => [name, w, 'webp'])])
  for (const [name, width, format] of jobs) {
    // Attention cropping keeps the face inside the square, which a centre crop of a portrait often cuts.
    const { extract, position = sharp.strategy.attention } = THUMB_CROP[name] ?? {}, source = sharp(join(THUMB_SOURCE, `${name}.jpg`))
    const image = (extract ? source.extract(extract) : source).resize(width, width, { fit: 'cover', position })
    const out = `${name}-${width}.${format}`, { size } = await encode(image, format, THUMB_AVIF_QUALITY[width]).toFile(join(THUMB_DIR, out))
    console.log(`thumbs/${out}`, `${(size / 1024).toFixed(1)} KB`)
  }
}

const writePhotos = async (names) => {
  const missing = names.filter((n) => !existsSync(join(dir, `${n}.jpg`)))
  if (missing.length) throw new Error(`No such picture in ${dir}: ${missing.join(', ')}`)
  const files = names.length ? names.map((n) => `${n}.jpg`) : readdirSync(dir).filter((x) => x.endsWith('.jpg') && x !== 'cover.jpg')
  const write = async (file, width, format) => {
    const out = file.replace('.jpg', `-${width}.${format}`)
    const { size } = await encode(sharp(join(dir, file)).resize(width), format).toFile(join(dir, out))
    console.log(out, `${Math.round(size / 1024)} KB`)
  }
  for (const file of files) {
    for (const w of AVIF_WIDTHS) await write(file, w, 'avif')
    for (const w of WEBP_WIDTHS) await write(file, w, 'webp')
  }
}

const TABLE_SOURCE = join(THUMB_SOURCE, 'tables')
const TABLE_DIR = join(dir, 'tables')
const TABLE_MANIFEST = join(import.meta.dirname, '../apps/web/src/app/[locale]/(site)/_landing/table/photos.json')
const TABLE_FIT = { share: CARD_FIT.maxShare, ratio: CARD_FIT.ratio, margin: CARD_MARGIN }
// Above 720 px only 2x screens take a file, where a lower quality does not show.
const tableAvifQuality = (width) => (width <= 720 ? 50 : 40)
/** Two sources of one table must show the same picture: a `-2x` of another shape would move the clear area. */
const ASPECT_TOLERANCE = 0.005

/** The best source of a table: the `-2x` file when there is one, else the 1x file. */
async function tableSource(id) {
  const find = (stem) => ['png', 'jpg'].map((ext) => `${stem}.${ext}`).find((f) => existsSync(join(TABLE_SOURCE, f)))
  const big = find(`${id}-2x`), small = find(id), name = big ?? small
  if (!name) throw new Error(`No source for the ${id} table in ${TABLE_SOURCE}`)
  const size = async (f) => { const { width, height } = await sharp(join(TABLE_SOURCE, f)).metadata(); return { width, height } }
  const source = await size(name)
  if (big && small) {
    const other = await size(small), drift = Math.abs(source.width / source.height / (other.width / other.height) - 1)
    if (drift > ASPECT_TOLERANCE) throw new Error(`${big} and ${small} differ in shape by ${(drift * 100).toFixed(1)} %: the clear area in scenes.ts would no longer match`)
  }
  return { name, ...source }
}

/** One encoded file named by its content, so /demo/tables can be cached for good and a swap is a new name. */
async function writeTableFile(id, kind, crop, width, format) {
  const image = sharp(join(TABLE_SOURCE, crop.source)).extract(crop.rect).resize(width)
  const data = await (format === 'avif' ? image.avif({ quality: tableAvifQuality(width), effort: 7 }) : image.webp({ quality: 72, effort: 6 })).toBuffer()
  const file = `${id}-${kind}-${width}-${createHash('sha256').update(data).digest('hex').slice(0, 8)}.${format}`
  writeFileSync(join(TABLE_DIR, file), data)
  console.log(`tables/${file}`, `${(data.length / 1024).toFixed(1)} KB`)
  return { width, file, bytes: data.length }
}

async function writeTables() {
  mkdirSync(TABLE_DIR, { recursive: true })
  const manifest = {}
  for (const scene of SCENES) {
    const source = await tableSource(scene.id), entry = { source }
    for (const kind of ['phone', 'wide']) {
      const rect = cropFor(kind, source, scene.clear, TABLE_FIT), crop = { source: source.name, rect }, ladder = LADDER[kind], avif = [], webp = []
      for (const w of widthsFor(rect.width, ladder.avif)) avif.push(await writeTableFile(scene.id, kind, crop, w, 'avif'))
      webp.push(await writeTableFile(scene.id, kind, crop, Math.min(ladder.webp, rect.width), 'webp'))
      entry[kind] = { crop: rect, avif, webp }
    }
    manifest[scene.id] = entry
  }
  // Files of earlier runs are dropped, so the folder holds exactly what the manifest lists.
  const kept = new Set(Object.values(manifest).flatMap((e) => ['phone', 'wide'].flatMap((k) => [...e[k].avif, ...e[k].webp].map((f) => f.file))))
  for (const f of readdirSync(TABLE_DIR)) if (!kept.has(f)) rmSync(join(TABLE_DIR, f))
  writeFileSync(TABLE_MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`)
  console.log(`${kept.size} files, manifest ${TABLE_MANIFEST}`)
}

const args = process.argv.slice(2)
if (args.includes('--thumbs')) await writeThumbs()
else if (args.includes('--tables')) await writeTables()
else await writePhotos(args.map((n) => n.replace(/\.jpg$/, '')))
