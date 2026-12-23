/** Phone-sized AVIF copies of the pictures on the landing page and in the blog. Run after changing a picture: node scripts/site-pictures.mjs */
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
const dir = join(import.meta.dirname, '../apps/web/public/demo')
for (const f of readdirSync(dir).filter((x) => x.endsWith('.jpg') && x !== 'cover.jpg')) for (const w of [640, 960, 1200]) { const { size } = await sharp(join(dir, f)).resize(w).avif({ quality: 50, effort: 7 }).toFile(join(dir, f.replace('.jpg', `-${w}.avif`))); console.log(f, w, `${Math.round(size / 1024)} KB`) }
