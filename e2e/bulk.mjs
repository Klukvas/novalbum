/** Photographer drops 1500 files; typing must stay responsive, a reload must continue, the count must match. */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { unique, pool } from '../scripts/lib.mjs'
import { variant } from '../scripts/synthetic.mjs'
import { chromium, DIR, ok, studio, WEB } from './kit.mjs'

const N = Number(process.argv[2] ?? 1500), s = await studio(), dir = join(DIR, 'bulk'); mkdirSync(dir, { recursive: true })
const base = []; await pool(Array.from({ length: 60 }, (_, i) => i), 4, async (i) => { base[i] = await variant(i, { edge: 1500 }) })
const files = Array.from({ length: N }, (_, i) => { const f = join(dir, `DSC_${String(i + 1).padStart(5, '0')}.jpg`); writeFileSync(f, unique(base[i % 60])); return f })
const browser = await chromium.launch(), ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'uk-UA' }), page = await ctx.newPage()
await ctx.addInitScript(() => { window.__d = []; new PerformanceObserver((l) => { for (const e of l.getEntries()) if (/^(keydown|pointerdown|pointerup|click|keyup)$/.test(e.name)) window.__d.push([e.name, Math.round(e.duration), Math.round(e.processingStart - e.startTime)]) }).observe({ type: 'event', durationThreshold: 16, buffered: true }) })
await page.goto(`${WEB}/uk/login`); await page.getByLabel('E-mail').fill(s.email); await page.getByLabel('Пароль').fill('e2e-password-1'); await page.getByRole('button', { name: 'Увійти' }).click(); await page.waitForURL(/studio/)
await page.goto(`${WEB}/uk/studio/albums/${s.id}`); await page.getByRole('button', { name: 'Завантажити фото' }).first().waitFor()
const t0 = Date.now(), t = () => Math.round((Date.now() - t0) / 1000)
await page.getByTestId('files').setInputFiles(files); await page.getByTestId('upbar').waitFor()
const type = async () => { await page.getByRole('tab', { name: 'Налаштування' }).click(); const f = page.getByLabel('Перше ім’я або назва події'); await f.click(); for (const k of 'Марічка Соломія Богдан') await page.keyboard.type(k, { delay: 60 }); await page.getByRole('tab', { name: 'Фотограф' }).click(); await page.mouse.wheel(0, 1500); await page.waitForTimeout(300) }
await type(); await page.waitForTimeout(2000); await type()
let d = await page.evaluate(() => window.__d)
const mid = await s.album(); console.log(`${t()} s  ${mid.counts.photographer + mid.counts.processing} on the server, page reloads`); page.on('dialog', (x) => x.accept()); await page.reload()
await page.getByTestId('files').waitFor({ state: 'attached' }); await page.waitForTimeout(1500); await page.screenshot({ path: join(DIR, 'shots', 'bulk-1-back.png') })
await page.getByTestId('files').setInputFiles(files); await page.waitForTimeout(3000); await type(); d = d.concat(await page.evaluate(() => window.__d))
for (let i = 0; i < 240; i++) { const a = await s.album(); if (a.counts.photographer + a.counts.processing >= N && !/з 1500/.test(await page.getByTestId('upbar').innerText())) break; await page.waitForTimeout(1000) }
console.log(`${t()} s  ${(await page.getByTestId('upbar').innerText()).replace(/\s+/g, ' ')}`); await page.screenshot({ path: join(DIR, 'shots', 'bulk-2-done.png') })
const a = await s.album(), dur = d.map((x) => x[1]).sort((x, y) => x - y), delay = d.map((x) => x[2]).sort((x, y) => x - y), q = (v, p) => v[Math.floor((v.length - 1) * p)] ?? 0
console.log(JSON.stringify({ files: N, seconds: t(), events: d.length, inputDelay: { p95: q(delay, 0.95), max: q(delay, 1) }, interaction: { p95: q(dur, 0.95), max: q(dur, 1) } }))
ok(a.counts.photographer + a.counts.processing === N, `the album has exactly ${N} files after a reload`); ok(q(delay, 1) < 100, 'input delay stays under 100 ms')
await browser.close()
