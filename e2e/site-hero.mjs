/**
 * Evidence for the landing hero's tables: frames of one change, the five tables side by side, a recording of a full
 * cycle, a check that the card never moves (only its paper takes the next table's light), and the card's QR code read
 * from a screenshot.
 *   node e2e/site-hero.mjs [locale]          default uk; APP_URL (default localhost:3000), HERO_OUT (default <tmp>/qr-album-e2e/site-hero)
 * Needs the web app, and services/faces/.venv (OpenCV) for the QR check. Writes frames-{390,1440}/NN.png,
 * sheet-{360,768,1440}.png, qr-*.png, cycle-1440.webm and card-check.json.
 * Frames are taken with every animation of the change paused through the Web Animations API and moved by currentTime,
 * so they are the same on every run; the recording runs on the real clock.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
import { chromium, DIR, ok, WEB } from './kit.mjs'

const LOCALE = process.argv[2] ?? 'uk', OUT = process.env.HERO_OUT ?? join(DIR, 'site-hero')
const SIZES = [{ width: 390, height: 844, scale: 2 }, { width: 1440, height: 900, scale: 1 }]
const SHEETS = [{ width: 360, height: 780, scale: 2 }, { width: 768, height: 1024, scale: 1 }, { width: 1440, height: 900, scale: 1 }]
/** The smallest the card gets on a desktop screen, the common laptop and a large screen must read. A phone's own screen
 * is only reported: nobody scans the phone they are holding. */
const QR_SIZES = [{ width: 1100, height: 700, scale: 1 }, { width: 1440, height: 900, scale: 1 }, { width: 1920, height: 1080, scale: 1 }, { width: 360, height: 780, scale: 2, report: true }]
// Read the way a phone does, with the same independent decoder as apps/api/test/studio.test.ts.
const PYTHON = join(import.meta.dirname, '../services/faces/.venv/bin/python')
const READ_QR = 'import sys, cv2\nprint(cv2.QRCodeDetectorAruco().detectAndDecode(cv2.imread(sys.argv[1]))[0])'
const FRAMES = 12, INSET = 2
/** The paper's tint crossfades with the photo (light.ts): the most a card pixel may change between two tables' light.
 * A move or a jump of the card changes edges and text by far more; the code's dark modules may change only by the one
 * level the compositor rounds once the fade runs on the GPU. */
const TINT = 16, DARK = 80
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

/** Starts the change to the next table from its button and, once the photo has decoded and its fade begun, pauses
 * everything moving inside the hero's table. The button stops autoplay, so no timed change can cut in. Also says
 * whether the new photo was whole at the first frame of its fade. */
const startPaused = (page) => page.evaluate(async () => {
  const wrap = document.querySelector('.site-tbl-wrap'), picks = [...wrap.querySelectorAll('.site-tbl-pick')]
  const now = picks.findIndex((b) => b.getAttribute('aria-pressed') === 'true')
  picks[(now + 1) % picks.length].click()
  const fading = () => document.getAnimations().find((a) => a.effect?.target?.matches?.('[data-scene]'))
  for (let waited = 0; !fading() && waited < 3000; waited += 10) await new Promise((r) => setTimeout(r, 10))
  const moving = document.getAnimations().filter((a) => wrap.contains(a.effect?.target ?? null))
  for (const a of moving) a.pause()
  window.heroChange = moving
  const img = fading()?.effect.target.querySelector('img')
  return { whole: Boolean(img?.complete && img.naturalWidth > 0), ends: moving.map((a) => { const t = a.effect.getComputedTiming(); return t.delay + t.activeDuration }) }
})

async function frames(size) {
  const { ctx, page } = await open(size)
  await page.waitForSelector('.site-tbl-pick')
  const { whole, ends } = await startPaused(page)
  ok(ends.length >= 1, `${size.width}: the change runs ${ends.length} animations, paused`)
  ok(whole, `${size.width}: the new photo is whole at the first frame of its fade`)
  const total = Math.max(...ends), dir = join(OUT, `frames-${size.width}`), box = await cardBox(page, size.scale), cards = [], places = []
  rmSync(dir, { recursive: true, force: true }); mkdirSync(dir)
  // The code is the layer over the tint, so its dark modules keep their exact pixels; printed text takes the tint.
  const code = await page.evaluate(() => ['.site-tbl-card', '.site-tbl-qr'].map((s) => document.querySelector(s).getBoundingClientRect().toJSON()))
  for (let i = 0; i < FRAMES; i++) {
    const at = Math.round((total * i) / (FRAMES - 1))
    await page.evaluate((t) => { for (const a of window.heroChange) a.currentTime = t }, at)
    const shot = await page.locator('.site-tbl').screenshot({ animations: 'allow' })
    writeFileSync(join(dir, `${String(i + 1).padStart(2, '0')}-${at}ms.png`), shot)
    cards.push(await sharp(shot).extract(box).removeAlpha().raw().toBuffer())
    places.push(JSON.stringify(await cardBox(page, size.scale)))
  }
  ok(places.every((p) => p === places[0]), `${size.width}: the card's place is the same in all ${FRAMES} frames`)
  await page.evaluate(() => { for (const a of window.heroChange) a.finish() })
  await ctx.close()
  const most = cards.map((c) => { let m = 0; for (let k = 0; k < c.length; k++) m = Math.max(m, Math.abs(c[k] - cards[0][k])); return m })
  const qx0 = Math.round((code[1].left - code[0].left - INSET) * size.scale), qy0 = Math.round((code[1].top - code[0].top - INSET) * size.scale), qs = Math.round(code[1].width * size.scale)
  const inCode = (k) => { const p = Math.floor(k / 3), x = p % box.width, y = Math.floor(p / box.width); return x >= qx0 && x < qx0 + qs && y >= qy0 && y < qy0 + qs }
  const ink = cards.map((c) => { let n = 0; for (let k = 0; k < c.length; k++) if (cards[0][k] < DARK && inCode(k) && Math.abs(c[k] - cards[0][k]) > 1) n++; return n })
  ok(most.every((m) => m <= TINT), `${size.width}: card pixels within ${TINT} levels of the first frame in all ${FRAMES} frames inside a ${INSET}px inset (${box.width}×${box.height} device px), most ${Math.max(...most)}`)
  ok(ink.every((n) => n === 0), `${size.width}: the code's dark modules (darker than ${DARK}) unchanged in all ${FRAMES} frames, within the compositor's 1 level of rounding`)
  return { width: size.width, frames: FRAMES, changeMs: total, card: box, mostLevels: most, inkChanged: ink }
}

/** Every table at rest, laid straight into place, side by side. */
async function sheet(size) {
  const { ctx, page } = await open(size, { reducedMotion: 'reduce' })
  const ids = await page.$$eval('[data-scene]', (layers) => layers.map((l) => l.dataset.scene)), shots = []
  for (const id of ids) {
    await page.evaluate(async (on) => {
      for (const l of document.querySelectorAll('[data-scene],[data-light]')) l.toggleAttribute('data-on', (l.dataset.scene ?? l.dataset.light) === on)
      // A hidden table keeps its addresses in data-* until the island arms it (table.tsx); this does the same.
      const layer = document.querySelector(`[data-scene="${on}"]`)
      for (const el of layer.querySelectorAll('[data-srcset]')) { el.srcset = el.dataset.srcset; delete el.dataset.srcset }
      for (const img of layer.querySelectorAll('img[data-src]')) { img.src = img.dataset.src; delete img.dataset.src }
      await layer.querySelector('img').decode()
    }, id)
    shots.push(await page.locator('.site-tbl').screenshot())
  }
  await ctx.close()
  const { width, height } = await sharp(shots[0]).metadata(), cols = size.width < 600 ? 3 : 2, rows = Math.ceil(shots.length / cols), gap = 20
  const file = join(OUT, `sheet-${size.width}.png`)
  await sharp({ create: { width: cols * width + (cols + 1) * gap, height: rows * height + (rows + 1) * gap, channels: 3, background: '#808080' } })
    .composite(shots.map((input, i) => ({ input, left: gap + (i % cols) * (width + gap), top: gap + Math.floor(i / cols) * (height + gap) }))).png().toFile(file)
  ok(shots.length === ids.length, `${size.width}: contact sheet of ${ids.join(', ')}`)
}

/** The card's code read back from a screenshot of the card on its first table, at each size. */
async function qrReads() {
  ok(existsSync(PYTHON), `OpenCV in services/faces/.venv reads the card's QR code${existsSync(PYTHON) ? '' : ': missing, set it up (docs/RUNBOOK.md)'}`)
  const reads = []
  for (const size of QR_SIZES) {
    const { ctx, page } = await open(size, { reducedMotion: 'reduce' })
    const expected = await page.evaluate(() => {
      const link = document.querySelector('a.site-tbl-card')
      return link ? new URL(link.getAttribute('href'), location.href).pathname : location.pathname
    })
    // Read on every table: each one gives the paper its own tint and shadow.
    for (const id of await page.$$eval('[data-scene]', (layers) => layers.map((l) => l.dataset.scene))) {
      await page.evaluate(async (on) => {
        for (const l of document.querySelectorAll('[data-scene],[data-light]')) l.toggleAttribute('data-on', (l.dataset.scene ?? l.dataset.light) === on)
        const layer = document.querySelector(`[data-scene="${on}"]`)
        for (const el of layer.querySelectorAll('[data-srcset]')) { el.srcset = el.dataset.srcset; delete el.dataset.srcset }
        for (const img of layer.querySelectorAll('img[data-src]')) { img.src = img.dataset.src; delete img.dataset.src }
        await layer.querySelector('img').decode()
      }, id)
      const file = join(OUT, `qr-${size.width}x${size.height}@${size.scale}-${id}.png`)
      await page.locator('.site-tbl-card').screenshot({ path: file })
      const text = execFileSync(PYTHON, ['-c', READ_QR, file]).toString().trim(), line = `${size.width}×${size.height}@${size.scale}x ${id}: the card's code reads ${text || 'nothing'}`
      if (size.report) console.log(`  --  ${line} (reported, not checked)`)
      else ok(text.endsWith(expected), line)
      reads.push({ size: `${size.width}x${size.height}@${size.scale}`, scene: id, text, checked: !size.report })
    }
    await ctx.close()
  }
  return reads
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
for (const size of SIZES) checks.push(await frames(size))
for (const size of SHEETS) await sheet(size)
const qr = await qrReads()
await recording()
writeFileSync(join(OUT, 'card-check.json'), JSON.stringify({ locale: LOCALE, web: WEB, checks, qr }, null, 2))
console.log(`  out ${OUT}`)
await browser.close()
