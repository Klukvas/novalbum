/** LCP, CLS and INP on a throttled phone, cold cache.
 *   node e2e/vitals.mjs <album link> [runs]   an album
 *   node e2e/vitals.mjs home [runs]           the home page in uk, pl and en (APP_URL, default localhost:3000): LCP with
 *                                             its element (the h1 or the first table photo), and CLS across ~20 s of the hero's
 *                                             table changes and a scroll to the end */
import { chromium, devices, WEB } from './kit.mjs'
const [, , link, runs = '3'] = process.argv, browser = await chromium.launch()

/** Pixel 7, 1.6 Mbit/s with 150 ms latency, CPU 4×, a fresh context per run; observers for LCP, CLS and INP. */
async function phone(locale) {
  const ctx = await browser.newContext({ ...devices['Pixel 7'], locale }), page = await ctx.newPage(), c = await ctx.newCDPSession(page)
  await c.send('Network.enable'); await c.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 1.6e6 / 8, uploadThroughput: 0.75e6 / 8 }); await c.send('Emulation.setCPUThrottlingRate', { rate: 4 })
  await page.addInitScript(() => { window.v = { lcp: 0, el: '', cls: 0, inp: [] }; new PerformanceObserver((l) => { for (const e of l.getEntries()) { window.v.lcp = e.startTime; window.v.el = (e.element?.tagName ?? '') + ' ' + (e.url ?? '').split('/').pop() } }).observe({ type: 'largest-contentful-paint', buffered: true }); new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.v.cls += e.value }).observe({ type: 'layout-shift', buffered: true }); new PerformanceObserver((l) => { for (const e of l.getEntries()) if (e.interactionId) window.v.inp.push([e.name, Math.round(e.duration)]) }).observe({ type: 'event', durationThreshold: 16, buffered: true }) })
  return { ctx, page }
}

async function album() {
  const out = []
  for (let i = 0; i < Number(runs); i++) {
    const { ctx, page } = await phone('uk-UA')
    const res = await page.goto(link, { waitUntil: 'load' }); await page.waitForTimeout(2500); const lcp = await page.evaluate(() => [window.v.lcp, window.v.el])
    for (let k = 0; k < 6; k++) { await page.mouse.wheel(0, 1400); await page.waitForTimeout(500) }
    await page.locator('.tile').nth(6).scrollIntoViewIfNeeded().catch(() => {}); const tile = page.locator('.tile:visible'); await tile.nth(Math.min(5, (await tile.count()) - 1)).tap(); await page.waitForTimeout(1500)
    await page.keyboard.press('ArrowRight'); await page.waitForTimeout(800); await page.keyboard.press('ArrowRight'); await page.waitForTimeout(800); await page.goBack(); await page.waitForTimeout(800)
    for (const n of ['Гості', 'Фотограф']) { await page.getByRole('tab', { name: n }).tap(); await page.waitForTimeout(900) }
    const v = await page.evaluate(() => window.v), worst = v.inp.sort((a, b) => b[1] - a[1])[0]
    out.push({ status: res.status(), lcp: Math.round(lcp[0]), el: lcp[1], cls: Math.round(v.cls * 1000) / 1000, inp: worst?.[1] ?? 0, on: worst?.[0] }); console.log(JSON.stringify(out.at(-1))); await ctx.close()
  }
  return out
}

// ~20 s of the hero changing tables: the first change comes 2 s after load with the table in view, then one every ~3.6 s.
const AUTOPLAY_MS = 20_000
const HOME = { uk: 'uk-UA', pl: 'pl-PL', en: 'en-GB' }

async function home() {
  const out = []
  for (const [l, locale] of Object.entries(HOME)) for (let i = 0; i < Number(runs); i++) {
    const { ctx, page } = await phone(locale)
    const res = await page.goto(`${WEB}/${l}`, { waitUntil: 'load' }); await page.waitForTimeout(2500); const lcp = await page.evaluate(() => [window.v.lcp, window.v.el])
    // Bring the table at least half into view so it plays, then let it run.
    await page.locator('.site-tbl').scrollIntoViewIfNeeded()
    await page.evaluate(() => { window.laid = 0; new window.MutationObserver((m) => { window.laid += m.filter((r) => r.target.hasAttribute('data-on')).length }).observe(document.querySelector('.site-tbl'), { subtree: true, attributeFilter: ['data-on'] }) })
    await page.waitForTimeout(AUTOPLAY_MS); const changes = await page.evaluate(() => window.laid)
    for (let k = 0; k < 40 && !(await page.evaluate(() => window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2)); k++) { await page.mouse.wheel(0, 1400); await page.waitForTimeout(400) }
    await page.waitForTimeout(800)
    const v = await page.evaluate(() => window.v), worst = v.inp.sort((a, b) => b[1] - a[1])[0]
    out.push({ locale: l, status: res.status(), lcp: Math.round(lcp[0]), el: lcp[1].trim(), cls: Math.round(v.cls * 1000) / 1000, inp: worst?.[1] ?? 0, changes }); console.log(JSON.stringify(out.at(-1))); await ctx.close()
  }
  return out
}

const out = link === 'home' ? await home() : await album()
const med = (k) => out.map((x) => x[k]).sort((a, b) => a - b)[Math.floor(out.length / 2)]
const worst = link === 'home' ? { worst: { lcp: Math.max(...out.map((x) => x.lcp)), cls: Math.max(...out.map((x) => x.cls)) } } : {}
console.log(JSON.stringify({ median: { lcp: med('lcp'), cls: med('cls'), inp: med('inp') }, ...worst })); await browser.close()
