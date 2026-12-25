/** Guest on 4G: 20 photos of 5 MB, the network drops, then the page is closed. Every file must arrive once. */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { unique } from '../scripts/lib.mjs'
import { variant } from '../scripts/synthetic.mjs'
import { chromium, devices, DIR, ok, studio, throttle } from './kit.mjs'

const s = await studio(), { link } = await s.album(), token = link.split('/a/')[1], browser = await chromium.launch()
const base = await Promise.all([0, 1, 2, 3].map((i) => variant(300 + i, { edge: 3600, mb: 5 }))), files = Array.from({ length: 20 }, (_, i) => { const f = join(DIR, `big-${i}.jpg`); writeFileSync(f, unique(base[i % 4])); return f })
const ctx = await browser.newContext({ ...devices['Pixel 7'], locale: 'uk-UA' }), page = await ctx.newPage(), net = await throttle(page, { down: 20, up: 16, latency: 60 }), t0 = Date.now(), t = () => Math.round((Date.now() - t0) / 1000)
const state = () => page.evaluate(async (k) => (await (await fetch(`/api/g/${k}/items?section=uploads`)).json()).items.length, token)
await page.goto(link); await page.getByRole('button', { name: 'Додати фото' }).first().tap(); await page.getByTestId('gallery').setInputFiles(files)
await page.getByRole('dialog', { name: 'Як вас підписати?' }).getByRole('button', { name: 'Готово' }).tap(); await page.locator('.up-cell').first().waitFor()
await page.waitForTimeout(12_000); console.log(`${t()} s  network off`); await net.send('Network.emulateNetworkConditions', { offline: true, downloadThroughput: 0, uploadThroughput: 0, latency: 0 })
await page.waitForTimeout(6000); await page.screenshot({ path: join(DIR, 'shots', 'resume-1-offline.png') })
await net.send('Network.emulateNetworkConditions', { offline: false, downloadThroughput: 2.5e6, uploadThroughput: 2e6, latency: 60 }); console.log(`${t()} s  network on`)
await page.waitForTimeout(9000); const before = await state(); console.log(`${t()} s  page reloaded, ${before} ready`); await page.reload()
await page.waitForTimeout(1500); await page.screenshot({ path: join(DIR, 'shots', 'resume-2-back.png') })
await throttle(page, { down: 20, up: 16, latency: 60 })
for (let i = 0; i < 90 && (await state()) < 20; i++) await page.waitForTimeout(1000)
const a = await s.settle(); await page.screenshot({ path: join(DIR, 'shots', 'resume-3-done.png') })
ok(a.counts.guests === 20, `all 20 photos arrived exactly once after a drop and a reload, ${t()} s`)
await browser.close()
