/** Face search under load: node scripts/search-load.mjs --name big [--searches 100] [--parallel 5] */
import { readFileSync } from 'node:fs'
import sharp from 'sharp'
import { API, arg, client, ORIGIN, pool, sources } from './lib.mjs'

const { token } = JSON.parse(readFileSync(`/tmp/qr-album-${arg('name', 'big')}.json`)), n = arg('searches', 100), parallel = arg('parallel', 5), took = [], found = []
let faceless = 0
const people = sources().filter((f) => /found-|selfie-a|groom|musician/.test(f)), selfies = await Promise.all(people.map((f) => sharp(f).resize(640, 640, { fit: 'inside' }).jpeg({ quality: 82 }).toBuffer()))
await pool(Array.from({ length: Math.ceil(n / 8) }, (_, i) => i), parallel, async (k) => {
  const g = client(); await g('POST', `/g/${token}/session`, { name: null })
  for (let i = 0; i < 8; i++) {
    const t = performance.now(), res = await fetch(`${API}/g/${token}/faces/search`, { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'image/jpeg', 'x-biometric-consent': 'yes', cookie: [...g.jar].map(([a, b]) => `${a}=${b}`).join('; '), 'x-forwarded-for': `10.9.${k}.1` }, body: selfies[(k * 8 + i) % selfies.length] }), d = await res.json()
    // Some sources are wide shots where the face is too small for a selfie: the search answers early, so they are not counted.
    if (d.error === 'no_face') { faceless++; continue }
    if (!res.ok) throw new Error(`${res.status} ${JSON.stringify(d)}`)
    took.push(performance.now() - t); found.push(d.count ?? d.found ?? 0)
  }
})
took.sort((a, b) => a - b); const q = (p) => Math.round(took[Math.floor((took.length - 1) * p)])
console.log(JSON.stringify({ searches: took.length, parallel, faceless, p50: q(0.5), p95: q(0.95), max: q(1), found: found.reduce((a, b) => a + b, 0) }))
