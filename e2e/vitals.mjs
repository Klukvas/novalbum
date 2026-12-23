/** LCP, CLS and INP of an album on a throttled phone, cold cache: node e2e/vitals.mjs <album link> [runs] */
import { chromium, devices } from './kit.mjs'
const [, , link, runs = '3'] = process.argv, browser = await chromium.launch(), out = []
for (let i = 0; i < Number(runs); i++) {
  const ctx = await browser.newContext({ ...devices['Pixel 7'], locale: 'uk-UA' }), page = await ctx.newPage(), c = await ctx.newCDPSession(page)
  await c.send('Network.enable'); await c.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 1.6e6 / 8, uploadThroughput: 0.75e6 / 8 }); await c.send('Emulation.setCPUThrottlingRate', { rate: 4 })
  await page.addInitScript(() => { window.v = { lcp: 0, el: '', cls: 0, inp: [] }; new PerformanceObserver((l) => { for (const e of l.getEntries()) { v.lcp = e.startTime; v.el = (e.element?.tagName ?? '') + ' ' + (e.url ?? '').split('/').pop() } }).observe({ type: 'largest-contentful-paint', buffered: true }); new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) v.cls += e.value }).observe({ type: 'layout-shift', buffered: true }); new PerformanceObserver((l) => { for (const e of l.getEntries()) if (e.interactionId) v.inp.push([e.name, Math.round(e.duration)]) }).observe({ type: 'event', durationThreshold: 16, buffered: true }) })
  const res = await page.goto(link, { waitUntil: 'load' }); await page.waitForTimeout(2500); const lcp = await page.evaluate(() => [v.lcp, v.el])
  for (let k = 0; k < 6; k++) { await page.mouse.wheel(0, 1400); await page.waitForTimeout(500) }
  await page.locator('.tile').nth(6).scrollIntoViewIfNeeded().catch(() => {}); const tile = page.locator('.tile:visible'); await tile.nth(Math.min(5, (await tile.count()) - 1)).tap(); await page.waitForTimeout(1500)
  await page.keyboard.press('ArrowRight'); await page.waitForTimeout(800); await page.keyboard.press('ArrowRight'); await page.waitForTimeout(800); await page.goBack(); await page.waitForTimeout(800)
  for (const n of ['Гості', 'Фотограф']) { await page.getByRole('tab', { name: n }).tap(); await page.waitForTimeout(900) }
  const v = await page.evaluate(() => window.v), worst = v.inp.sort((a, b) => b[1] - a[1])[0]
  out.push({ status: res.status(), lcp: Math.round(lcp[0]), el: lcp[1], cls: Math.round(v.cls * 1000) / 1000, inp: worst?.[1] ?? 0, on: worst?.[0] }); console.log(JSON.stringify(out.at(-1))); await ctx.close()
}
const med = (k) => out.map((x) => x[k]).sort((a, b) => a - b)[Math.floor(out.length / 2)]
console.log(JSON.stringify({ median: { lcp: med('lcp'), cls: med('cls'), inp: med('inp') } })); await browser.close()
