import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { client, SOURCES, sources, upload } from '../scripts/lib.mjs'
import { variant } from '../scripts/synthetic.mjs'

const SOURCES_FILES = sources()
const pw = createRequire(import.meta.url)('playwright')
export const devices = pw.devices
/** INSECURE_TLS=1 is for the local rehearsal with a self-signed certificate only. */
export const chromium = { launch: async () => { const b = await pw.chromium.launch(), make = b.newContext.bind(b); if (process.env.INSECURE_TLS) b.newContext = (o) => make({ ...o, ignoreHTTPSErrors: true }); return b },
  // A usual window with a profile on disk. The others are private windows, where Chromium crashes on a remembered folder.
  profile: (o) => pw.chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), 'qr-album-profile-')), { ...o, ignoreHTTPSErrors: !!process.env.INSECURE_TLS }) }
export const WEB = process.env.APP_URL ?? 'http://localhost:3000'
export const DIR = join(tmpdir(), 'qr-album-e2e'); mkdirSync(join(DIR, 'shots'), { recursive: true })
export const ok = (cond, text) => { if (!cond) throw new Error(`FAILED: ${text}`); console.log(`  ok  ${text}`) }
/** Photographer with one album, made through the API. */
export async function studio({ faces = false, country = 'UA', nameA = 'Леся', nameB = 'Максим' } = {}) {
  const me = client(), email = `e2e-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`
  await me('POST', '/auth/register', { email, password: 'e2e-password-1', studio: 'Олена Гай', locale: 'uk', country })
  // The confirmation link from the local mail box.
  const confirm = async () => { for (let i = 0; i < 20; i++) { const box = await (await fetch(`http://127.0.0.1:8025/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`)).json(); for (const m of box.messages) { const token = /verify\?token=([\w-]+)/.exec((await (await fetch(`http://127.0.0.1:8025/api/v1/message/${m.ID}`)).json()).Text)?.[1]; if (token) return me('POST', '/auth/verify', { token }) } await new Promise((r) => setTimeout(r, 500)) } throw new Error('no confirmation letter') }
  const { id } = await me('POST', '/studio/albums', { nameA, nameB, eventDate: '2026-06-20', locale: 'uk' })
  if (faces) await me('PUT', `/studio/albums/${id}/faces`, { enabled: true, coupleAgreed: true, guestsNotified: true })
  const settle = async () => { for (let i = 0; i < 120; i++) { const a = await me('GET', `/studio/albums/${id}`); if (!a.counts.processing) return a; await new Promise((r) => setTimeout(r, 1000)) } throw new Error('processing did not finish') }
  return { me, id, email, confirm, base: `/studio/albums/${id}`, settle, add: (name, bytes, mime) => upload(me, `/studio/albums/${id}`, { name, bytes, mime }), album: () => me('GET', `/studio/albums/${id}`) }
}
/** The same generated person under other light, size and crop. */
export const person = (i, name = 'found-4') => sharp(join(SOURCES, `${name}.jpg`)).resize(1500 - i * 90).modulate({ brightness: 1 - i * 0.06 }).rotate(i % 2 ? 3 : 0, { background: '#445' }).jpeg({ quality: 90 - i * 5 }).toBuffer()
/** A guest's pictures without the person the search looks for, and without two generated look-alikes that score 0.47 and 0.45 against them (threshold 0.45, see docs/QA.md). */
const SKIP = SOURCES_FILES.flatMap((f, i) => (/(found-4|found-1|veil)\.jpg$/.test(f) ? [i] : [])), others = (n) => { const out = []; for (let i = 900 + (Date.now() % 1000) * 50; out.length < n; i++) if (!SKIP.includes((i * 17) % SOURCES_FILES.length)) out.push(i); return out }
/** Files a phone would send: JPEG, HEIC, PNG, WebP and a video. */
export async function phoneFiles(n = 10) {
  const out = [], ids = others(n)
  for (let i = 0; i < n - 3; i++) { const f = join(DIR, `IMG_${2000 + i}.jpg`); writeFileSync(f, await variant(ids[i], { edge: 2600 })); out.push(f) }
  const png = join(DIR, 'shot.png'), webp = join(DIR, 'shared.webp'), heic = join(DIR, 'IMG_3001.HEIC'), mp4 = join(DIR, 'IMG_3002.MOV')
  await sharp(await variant(ids[n - 3], { edge: 1200 })).png().toFile(png); await sharp(await variant(ids[n - 2], { edge: 1600 })).webp().toFile(webp)
  const src = join(DIR, 'src.png'); await sharp(await variant(ids[n - 1], { edge: 1600 })).png().toFile(src)
  execFileSync('heif-enc', ['-q', '80', '-o', heic, src], { stdio: 'ignore' })
  execFileSync('ffmpeg', ['-y', '-loop', '1', '-i', src, '-f', 'lavfi', '-i', `sine=frequency=${300 + (Date.now() % 500)}`, '-t', '6', '-vf', "scale=1080:-2,zoompan=z='1+0.02*sin(on/20)':d=1:s=1080x720:fps=30", '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', mp4], { stdio: 'ignore' })
  return [...out, png, webp, heic, mp4]
}
export async function throttle(page, { down = 9, up = 5, latency = 85 } = {}) { const c = await page.context().newCDPSession(page); await c.send('Network.enable'); await c.send('Network.emulateNetworkConditions', { offline: false, downloadThroughput: (down * 1e6) / 8, uploadThroughput: (up * 1e6) / 8, latency }); return c }
export function watch(page) { const bad = []; page.on('pageerror', (e) => bad.push(String(e))); page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) bad.push(m.text()) }); return bad }

/** `shot` is a picture for the eye, `seen` also scans both themes for WCAG 2.2 AA. */
export function looker(prefix) {
  const shot = (p, n) => p.screenshot({ path: join(DIR, 'shots', `${prefix}-${n}.png`) })
  const seen = async (p, n) => { const { default: Axe } = await import(createRequire(import.meta.url).resolve('@axe-core/playwright')); await shot(p, n); for (const theme of ['light', 'dark']) { await p.evaluate((t) => { document.documentElement.dataset.theme = t }, theme); await p.waitForTimeout(400); if (theme === 'dark') await shot(p, `${n}-dark`); const r = await new Axe({ page: p }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze(); if (r.violations.length) throw new Error(`axe ${n} ${theme}: ${r.violations.map((v) => `${v.id} ${v.nodes[0].target} ${v.nodes[0].failureSummary}`).join('; ')}`) } await p.evaluate(() => { document.documentElement.dataset.theme = 'light' }) }
  return { shot, seen }
}
