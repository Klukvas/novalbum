/**
 * Evidence for the landing hero's tables: frames of one change, the five tables side by side, a recording of a full
 * cycle, and a check that the card never moves.
 *   node e2e/site-hero.mjs [locale]          default uk; APP_URL (default localhost:3000), HERO_OUT (default <tmp>/qr-album-e2e/site-hero)
 * Needs only the web app. Writes frames-{390,1440}/NN.png, sheet-{390,1440}.png, cycle-1440.webm and card-check.json.
 * Frames are taken with every animation of the change paused through the Web Animations API and moved by currentTime,
 * so they are the same on every run; the recording runs on the real clock.
 */
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
import { chromium, DIR, ok, WEB } from './kit.mjs'

const LOCALE = process.argv[2] ?? 'uk', OUT = process.env.HERO_OUT ?? join(DIR, 'site-hero')
const SIZES = [{ width: 390, height: 844, scale: 2 }, { width: 1440, height: 900, scale: 1 }]
const FRAMES = 12, INSET = 2
// First change 2 s after load with the table in view, then five tables of 0.62 s change and 3 s rest, and a margin.
const CYCLE_MS = 2000 + 5 * 3620 + 1500
// The cookie note is fixed to the bottom of the screen; the evidence is about the table.
const QUIET = '.site-note{display:none!important}'

mkdirSync(OUT, { recursive: true })
const browser = await chromium.launch()

async function open(size, options = {}) {
  const ctx = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: size.scale, ...options }), page = await ctx.newPage()
  await page.goto(`${WEB}/${LOCALE}`, { waitUntil: 'load' })
  await page.addStyleTag({ content: QUIET })
  await page.evaluate(() => document.fonts.ready)
  await page.locator('.site-tbl').scrollIntoViewIfNeeded()
  return { ctx, page }
}

/** The card's place inside the table's screenshot, in device pixels, less the inset on every side. */
async function cardBox(page, scale) {
  const [table, card] = await page.evaluate(() => ['.site-tbl', '.site-tbl-card'].map((s) => document.querySelector(s).getBoundingClientRect().toJSON()))
  const px = (v) => Math.round(v * scale)
  return { left: px(card.left - table.left + INSET), top: px(card.top - table.top + INSET), width: px(card.width - 2 * INSET), height: px(card.height - 2 * INSET) }
}

/** Starts the change to the next table from its button and pauses everything it set moving inside the hero's table.
 * The button stops autoplay, so no timed change can cut in while the frames are taken. */
const startPaused = (page) => page.evaluate(() => {
  const wrap = document.querySelector('.site-tbl-wrap'), picks = [...wrap.querySelectorAll('.site-tbl-pick')]
  const now = picks.findIndex((b) => b.getAttribute('aria-pressed') === 'true')
  picks[(now + 1) % picks.length].click()
  const moving = document.getAnimations().filter((a) => wrap.contains(a.effect?.target ?? null))
  for (const a of moving) a.pause()
  window.heroChange = moving
  return moving.map((a) => { const t = a.effect.getComputedTiming(); return t.delay + t.activeDuration })
})

async function frames(size) {
  const { ctx, page } = await open(size)
  await page.waitForSelector('.site-tbl-pick')
  const ends = await startPaused(page)
  ok(ends.length >= 2, `${size.width}: the change runs ${ends.length} animations, paused`)
  const total = Math.max(...ends), dir = join(OUT, `frames-${size.width}`), box = await cardBox(page, size.scale), cards = []
  rmSync(dir, { recursive: true, force: true }); mkdirSync(dir)
  for (let i = 0; i < FRAMES; i++) {
    const at = Math.round((total * i) / (FRAMES - 1))
    await page.evaluate((t) => { for (const a of window.heroChange) a.currentTime = t }, at)
    const shot = await page.locator('.site-tbl').screenshot({ animations: 'allow' })
    writeFileSync(join(dir, `${String(i + 1).padStart(2, '0')}-${at}ms.png`), shot)
    cards.push(await sharp(shot).extract(box).raw().toBuffer())
  }
  await page.evaluate(() => { for (const a of window.heroChange) a.finish() })
  await ctx.close()
  const changed = cards.map((c) => { let n = 0; for (let k = 0; k < c.length; k++) if (c[k] !== cards[0][k]) n++; return n })
  ok(changed.every((n) => n === 0), `${size.width}: card pixels identical in all ${FRAMES} frames inside a ${INSET}px inset (${box.width}×${box.height} device px)`)
  return { width: size.width, frames: FRAMES, changeMs: total, card: box, differingBytes: changed }
}

/** Every table at rest, laid straight into place, side by side. */
async function sheet(size) {
  const { ctx, page } = await open(size, { reducedMotion: 'reduce' })
  const ids = await page.$$eval('[data-scene]', (layers) => layers.map((l) => l.dataset.scene)), shots = []
  for (const id of ids) {
    await page.evaluate((on) => { for (const l of document.querySelectorAll('[data-scene]')) l.toggleAttribute('data-on', l.dataset.scene === on) }, id)
    shots.push(await page.locator('.site-tbl').screenshot())
  }
  await ctx.close()
  const { width, height } = await sharp(shots[0]).metadata(), cols = size.width < 600 ? 3 : 2, rows = Math.ceil(shots.length / cols), gap = 20
  const file = join(OUT, `sheet-${size.width}.png`)
  await sharp({ create: { width: cols * width + (cols + 1) * gap, height: rows * height + (rows + 1) * gap, channels: 3, background: '#808080' } })
    .composite(shots.map((input, i) => ({ input, left: gap + (i % cols) * (width + gap), top: gap + Math.floor(i / cols) * (height + gap) }))).png().toFile(file)
  ok(shots.length === ids.length, `${size.width}: contact sheet of ${ids.join(', ')}`)
}

/** One full round of the tables on the real clock. */
async function recording() {
  const size = SIZES[1], { ctx, page } = await open(size, { recordVideo: { dir: OUT, size: { width: size.width, height: size.height } } })
  await page.waitForTimeout(CYCLE_MS)
  const video = page.video()
  await ctx.close()
  const file = join(OUT, 'cycle-1440.webm')
  renameSync(await video.path(), file)
  ok(true, `recorded ${CYCLE_MS / 1000} s at 1440`)
}

const checks = []
for (const size of SIZES) { checks.push(await frames(size)); await sheet(size) }
await recording()
writeFileSync(join(OUT, 'card-check.json'), JSON.stringify({ locale: LOCALE, web: WEB, checks }, null, 2))
console.log(`  out ${OUT}`)
await browser.close()
