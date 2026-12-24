/**
 * Phone-sized copies of the pictures on the landing page and in the blog: AVIF for browsers that take it, WebP as the fallback (lib/pic.tsx).
 * Run after changing a picture: node scripts/site-pictures.mjs [name ...]
 * Names limit the run to those pictures (party, not party.jpg), so the others are not encoded again and stay byte-identical in git.
 */
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'

const dir = join(import.meta.dirname, '../apps/web/public/demo')
const AVIF_WIDTHS = [640, 960, 1200]
// Only these widths are referenced by the WebP srcset in lib/pic.tsx.
const WEBP_WIDTHS = [640, 1200]

const names = process.argv.slice(2).map((n) => n.replace(/\.jpg$/, ''))
const missing = names.filter((n) => !existsSync(join(dir, `${n}.jpg`)))
if (missing.length) throw new Error(`No such picture in ${dir}: ${missing.join(', ')}`)
const files = names.length ? names.map((n) => `${n}.jpg`) : readdirSync(dir).filter((x) => x.endsWith('.jpg') && x !== 'cover.jpg')

const write = async (file, width, format) => {
  const out = file.replace('.jpg', `-${width}.${format}`), image = sharp(join(dir, file)).resize(width)
  const { size } = await (format === 'avif' ? image.avif({ quality: 50, effort: 7 }) : image.webp({ quality: 72, effort: 6 })).toFile(join(dir, out))
  console.log(out, `${Math.round(size / 1024)} KB`)
}
for (const file of files) {
  for (const w of AVIF_WIDTHS) await write(file, w, 'avif')
  for (const w of WEBP_WIDTHS) await write(file, w, 'webp')
}
