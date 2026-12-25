/**
 * Phone-sized copies of the pictures on the landing page and in the blog: AVIF for browsers that take it, WebP as the fallback (lib/pic.tsx).
 * Run after changing a picture: node scripts/site-pictures.mjs [name ...]
 * Names limit the run to those pictures (party, not party.jpg), so the others are not encoded again and stay byte-identical in git.
 * `node scripts/site-pictures.mjs --thumbs` writes only the square tiles of the face grid (THUMB in lib/pic.tsx) to public/demo/thumbs.
 */
import { existsSync, mkdirSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'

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

const args = process.argv.slice(2)
if (args.includes('--thumbs')) await writeThumbs()
else await writePhotos(args.map((n) => n.replace(/\.jpg$/, '')))
