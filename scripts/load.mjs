/**
 * Processing load test: N heavy JPEGs through the public API, face search on.
 *   node scripts/synthetic.mjs --out /tmp/heavy --count 48 --edge 6000 --mb 12
 *   node scripts/load.mjs --from /tmp/heavy --count 1500
 * --mbps 300 makes files arrive at the speed of a studio uplink instead of all at once.
 * Files repeat with a unique comment segment, so every upload is a separate original of full size.
 * The album is deleted at the end; pass --keep to keep it.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import pg from 'pg'
import { arg, client, pool, unique, upload } from './lib.mjs'

const from = arg('from', '/tmp/heavy'), count = arg('count', 1500), keep = arg('keep', false), parallel = arg('parallel', 4), mbps = arg('mbps', 0)
const db = new pg.Client({ connectionString: process.env.DATABASE_URL ?? 'postgresql://app:app@127.0.0.1:5433/app' }); await db.connect()
const files = readdirSync(from).filter((f) => f.endsWith('.jpg')).map((f) => readFileSync(join(from, f))), me = client()
await me('POST', '/auth/register', { email: `load-${Date.now()}@example.com`, password: 'load-password-1', studio: 'Load', locale: 'en', country: 'UA' })
const { url } = await me('POST', '/studio/billing/checkout', { planId: 'start', interval: 'month' }); await me('POST', '/fake-billing/pay', { id: new URL(url).searchParams.get('id') })
for (let i = 0; i < 20 && (await me('GET', '/auth/me')).plan.id !== 'start'; i++) await new Promise((r) => setTimeout(r, 500))
const { id } = await me('POST', '/studio/albums', { nameA: 'Load', nameB: 'Test', eventDate: '2026-06-20', locale: 'en' }), base = `/studio/albums/${id}`
await me('PUT', `${base}/faces`, { enabled: true, coupleAgreed: true, guestsNotified: true })
const arrived = new Map(), t0 = Date.now(), at = () => Math.round((Date.now() - t0) / 1000), out = { count, mbps, bytes: 0 }
let uploading = true
const watch = (async () => { for (;;) {
  const { rows: [r] } = await db.query(`select count(*) filter (where status='READY')::int ready, count(*) filter (where "hasLarge")::int large, count(*) filter (where "facesDone")::int faces, count(*) filter (where status='FAILED')::int failed from "Photo" where "albumId"=$1`, [id])
  console.log(`${at()} s  arrived ${arrived.size}  preview ${r.ready}  large ${r.large}  faces ${r.faces}  failed ${r.failed}`)
  if (!uploading && !out.previewS && r.ready + r.failed >= count) out.previewS = at()
  if (!uploading && r.large + r.failed >= count && r.faces + r.failed >= count) { out.failed = r.failed; out.allS = at(); return }
  if (at() > 2400) throw new Error('too slow'); await new Promise((r) => setTimeout(r, 5000))
} })()
await pool(Array.from({ length: count }, (_, i) => i), parallel, async (i) => { const bytes = unique(files[i % files.length]); out.bytes += bytes.length; if (mbps) await new Promise((r) => setTimeout(r, Math.max(0, t0 + (out.bytes * 8) / (mbps * 1000) - Date.now()))); const p = await upload(me, base, { name: `DSC_${String(i + 1).padStart(4, '0')}.jpg`, bytes }); arrived.set(p, Date.now()) })
uploading = false; out.uploadS = at(); await watch
const { rows } = await db.query('select id, "readyAt" from "Photo" where "albumId"=$1 and "readyAt" is not null', [id]), wait = rows.map((r) => (r.readyAt - arrived.get(r.id)) / 1000).sort((a, b) => a - b), q = (p) => Math.round(wait[Math.min(wait.length - 1, Math.floor(wait.length * p))] * 10) / 10
Object.assign(out, { gb: Math.round(out.bytes / 1e8) / 10, previewWait: { p50: q(0.5), p95: q(0.95), max: q(1) }, faces: (await db.query('select count(*)::int n from "Face" where "albumId"=$1', [id])).rows[0].n })
if (!keep) { const d = Date.now(); await me('DELETE', base, { confirm: 'Load & Test' }).catch(async () => me('DELETE', base)); for (;;) { const { rowCount } = await db.query('select 1 from "Album" where id=$1', [id]); if (!rowCount) break; await new Promise((r) => setTimeout(r, 2000)) } out.deletedS = Math.round((Date.now() - d) / 1000) }
console.log(JSON.stringify(out)); writeFileSync('/tmp/qr-album-load.json', JSON.stringify(out)); await db.end()
