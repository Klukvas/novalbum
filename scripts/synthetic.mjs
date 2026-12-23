/**
 * Synthetic wedding photos for tests. Every picture derives from the generated images in design/synthetic-photos,
 * so nobody real appears in them.
 *   node scripts/synthetic.mjs --out /tmp/album --count 3000 --edge 1800
 *   node scripts/synthetic.mjs --out /tmp/heavy --count 48 --edge 6000 --mb 12
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
import { arg, pool, sources } from './lib.mjs'

const files = sources()
/** Deterministic variant i: another crop, mirror and light, so the album does not look like copies. */
export async function variant(i, { edge = 1800, mb = 0, start = Date.UTC(2026, 5, 20, 11) } = {}) {
  const src = files[(i * 17) % files.length], round = Math.floor(i / files.length), meta = await sharp(src).metadata()
  const rnd = (n) => { const x = Math.sin(i * 127.1 + n * 311.7) * 43758.5453; return x - Math.floor(x) }
  let img = sharp(src)
  if (round) {
    const zoom = 0.7 + rnd(1) * 0.28, w = Math.round(meta.width * zoom), h = Math.round(meta.height * zoom)
    img = img.extract({ left: Math.floor(rnd(2) * (meta.width - w)), top: Math.floor(rnd(3) * (meta.height - h)), width: w, height: h })
    if (rnd(4) > 0.5) img = img.flop()
    img = img.modulate({ brightness: 0.9 + rnd(5) * 0.2, saturation: rnd(6) > 0.88 ? 0 : 0.8 + rnd(6) * 0.35 })
  }
  img = img.resize({ width: edge, height: edge, fit: 'inside' })
  if (mb) { // sensor grain, because upscaled pictures compress far better than camera files
    const { data, info } = await img.removeAlpha().raw().toBuffer({ resolveWithObject: true })
    let s = (i + 1) * 2654435761 >>> 0
    for (let k = 0; k < data.length; k++) { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; const v = data[k] + ((s & 15) - 8); data[k] = v < 0 ? 0 : v > 255 ? 255 : v }
    img = sharp(data, { raw: info })
  }
  const at = new Date(start + i * 14_000).toISOString().slice(0, 19).replaceAll('-', ':').replace('T', ' ')
  const save = (q) => img.clone().withExif({ IFD0: { Make: 'Synthetic', Model: 'Generator' }, IFD2: { DateTimeOriginal: at } }).jpeg({ quality: q, chromaSubsampling: mb ? '4:4:4' : '4:2:0' }).toBuffer()
  if (!mb) return save(84)
  let best = await save(88)
  for (let lo = 40, hi = 99, n = 0; n < 5; n++) { const q = Math.round((lo + hi) / 2); best = await save(q); if (Math.abs(best.length - mb * 1e6) < 0.6e6) break; if (best.length > mb * 1e6) hi = q; else lo = q }
  return best
}
if (import.meta.filename === process.argv[1]) {
  const out = arg('out', '/tmp/synthetic'), count = arg('count', 60), edge = arg('edge', 1800), mb = arg('mb', 0)
  mkdirSync(out, { recursive: true })
  await pool(Array.from({ length: count }, (_, i) => i), 4, async (i) => writeFileSync(join(out, `IMG_${String(i + 1).padStart(4, '0')}.jpg`), await variant(i, { edge, mb })))
  console.log(`${count} photos in ${out}`)
}
