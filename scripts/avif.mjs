/** Is AVIF affordable for the grid? Encodes 12 grid previews (1080 px) as WebP and AVIF, one at a time. */
import sharp from 'sharp'
import { variant } from './synthetic.mjs'
const src = await Promise.all(Array.from({ length: 12 }, (_, i) => variant(i, { edge: 2600 }).then((b) => sharp(b).resize(1080, 1080, { fit: 'inside' }).raw().toBuffer({ resolveWithObject: true }))))
for (const [name, f] of [['webp q78 effort 3', (s) => s.webp({ quality: 78, effort: 3 })], ['avif q55 effort 2', (s) => s.avif({ quality: 55, effort: 2 })], ['avif q55 effort 4', (s) => s.avif({ quality: 55, effort: 4 })]]) {
  const t = performance.now(); let n = 0; for (const { data, info } of src) n += (await f(sharp(data, { raw: { width: info.width, height: info.height, channels: info.channels } })).toBuffer()).length
  console.log(name, `${Math.round((performance.now() - t) / src.length)} ms`, `${Math.round(n / src.length / 1000)} KB`)
}
