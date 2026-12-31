// "Вигляд QR-коду": the sheet in uk at 360, 768 and 1440, pl and en at 360 and 1440. Picks a look by keyboard, keeps the
// code in sight while choosing (never two codes at once on phones), names a caption character that cannot print, warns
// about a light colour and asks in the sheet about leaving unsaved, saves, and finds the look in qr.svg,
// on the printed cards (all five designs) and on the live screen. In uk at 1440 it downloads SVG and PNG by clicking and
// decodes them; a host account with a long title gets the sheet too. Screenshots go to QR_SHOTS (default DIR/shots).
import { mkdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import sharp from 'sharp'
import { client } from '../scripts/lib.mjs'
import { variant } from '../scripts/synthetic.mjs'
import { chromium, DIR, ok, studio, watch, WEB } from './kit.mjs'

const jsQR = createRequire(new URL('../apps/api/package.json', import.meta.url))('jsqr')
const SHOTS = process.env.QR_SHOTS ?? join(DIR, 'shots'); mkdirSync(SHOTS, { recursive: true })
const L = {
  uk: { title: 'Вигляд QR-коду', navy: 'Синій', plain: 'Звичайний', save: 'Зберегти', cards: 'Картки для друку', round: 'Кругла серединка', stay: 'Повернутися до вибору', go: 'Вийти без збереження', sure: 'Зміни зникнуть. Вийти?' },
  pl: { title: 'Wygląd kodu QR', navy: 'Granatowy', plain: 'Zwykły', save: 'Zapisz', cards: 'Karty do druku', round: 'Okrągły środek', stay: 'Wróć do wyboru', go: 'Wyjdź bez zapisywania', sure: 'Zmiany przepadną. Wyjść?' },
  en: { title: 'QR code look', navy: 'Navy', plain: 'Plain', save: 'Save', cards: 'Cards to print', round: 'Round centre', stay: 'Back to choosing', go: 'Leave without saving', sure: 'The changes will be lost. Leave?' },
}
const NAVY = '#1F3A68', RUNS = (process.env.QR_RUNS ?? 'uk:360,uk:768,uk:1440,pl:360,pl:1440,en:360,en:1440').split(',').map((r) => r.split(':'))
const decode = async (png) => { const { data, info } = await sharp(png).flatten({ background: '#FFFFFF' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true }); return jsQR(new Uint8ClampedArray(data), info.width, info.height)?.data }
const browser = await chromium.launch()

/** Opens a button that phones keep behind the QR button of the album header. */
async function press(page, name) {
  const b = page.getByRole('button', { name })
  if (!(await b.locator('visible=true').count())) await page.locator('.st-qr').click()
  await b.locator('visible=true').first().click()
}
/** Click the visible tile, as a person does; the radio itself is visually hidden. */
const tap = (sheet, name) => sheet.locator('label', { hasText: name }).click()
/** Leaves with changes the way the sheet asks: its own two-step Confirm, pressed twice with the settle time between. */
async function discard(page, sheet, T) {
  await page.keyboard.press('Escape'); await sheet.getByRole('button', { name: T.go }).click(); await page.waitForTimeout(900)
  await sheet.getByRole('button', { name: T.sure }).click(); await sheet.waitFor({ state: 'hidden', timeout: 5000 })
}
/** Phones, right after the sheet opens and before any scroll: the card's code has its size and the small copy is off. */
async function noMini(page, sheet, what) {
  const code = sheet.locator('.ql-preview [data-qr]'); await code.waitFor()
  await page.waitForFunction(() => (document.querySelector('dialog[open] .ql-preview [data-qr]')?.getBoundingClientRect().height ?? 0) > 0)
  await page.evaluate(() => new Promise((r) => globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(r))))
  const mini = sheet.locator('.ql-mini'), on = await mini.evaluate((e) => e.classList.contains('on')), seen = await mini.locator('visible=true').count()
  ok(!on && !seen, `${what} at open the small code is off (on: ${on}, visible: ${seen})`)
}
/** Phones: scrolls the sheet 20 px at a time to the end and back. At each step neither code may share the sheet's visible
 * area (below its sticky handle) with the other, even in part; the small code must show at some step, as a strip right
 * under the handle, which stays on top (what is drawn at its centre is the handle itself). */
async function sweep(page, sheet, tag) {
  const look = () => sheet.evaluate((d) => {
    const r = d.getBoundingClientRect(), g = d.querySelector(':scope > .grab'), top = Math.max(r.top + d.clientTop, g?.getBoundingClientRect().bottom ?? 0), bottom = r.top + d.clientTop + d.clientHeight
    const inside = (b) => !!b && b.height > 0 && b.bottom > top + 0.5 && b.top < bottom - 0.5
    const card = d.querySelector('.ql-preview [data-qr]')?.getBoundingClientRect(), strip = d.querySelector('.ql-mini > div'), s = strip && d.ownerDocument.defaultView.getComputedStyle(strip)
    const shown = !!s && s.visibility === 'visible' && +s.opacity > 0
    const gb = g?.getBoundingClientRect(), handle = !gb || gb.height === 0 || d.ownerDocument.elementFromPoint(gb.left + gb.width / 2, gb.top + gb.height / 2) === g
    return { card: inside(card), mini: shown && inside(strip.querySelector('svg').getBoundingClientRect()), edge: strip ? Math.abs(strip.getBoundingClientRect().top - top) : 99, handle, y: d.scrollTop }
  })
  const max = await sheet.evaluate((d) => d.scrollHeight - d.clientHeight), ys = []
  for (let y = 0; y < max; y += 20) ys.push(y)
  ys.push(max); for (let i = ys.length - 2; i >= 0; i--) ys.push(ys[i])
  const both = [], off = [], hidden = []; let shown = 0
  for (const y of ys) {
    await sheet.evaluate((d, y) => { d.scrollTop = y }, y); await page.waitForTimeout(260)
    const v = await look()
    if (v.card && v.mini) both.push(v.y)
    if (v.mini) {
      if (!shown++) await page.screenshot({ path: join(SHOTS, `strip-${tag}.png`) })
      if (v.edge > 2) off.push(`${v.y}:${v.edge.toFixed(0)}`)
      if (!v.handle) hidden.push(v.y)
    }
  }
  ok(shown > 0 && !both.length && !off.length && !hidden.length, `${tag} 20 px down and back (${ys.length} steps): small code in ${shown}, both codes at [${both.join(' ')}], strip off the handle's bottom edge at [${off.join(' ')}], handle covered at [${hidden.join(' ')}]`)
}
/** The same at the other phone sizes, each in a fresh page that opens the sheet and checks before any scroll. */
async function phones(s, l, what) {
  for (const [width, height] of [[360, 780], [390, 844]]) {
    const ctx = await browser.newContext({ viewport: { width, height }, locale: l }), page = await ctx.newPage()
    await ctx.request.post(`${WEB}/api/auth/login`, { headers: { origin: WEB }, data: { email: s.email, password: 'e2e-password-1' } })
    await page.goto(`${WEB}/${l}/studio/albums/${s.id}`); await page.waitForLoadState('networkidle')
    await press(page, L[l].title); const sheet = page.locator('dialog[open]'); await sheet.getByRole('heading', { name: L[l].title }).waitFor()
    await noMini(page, sheet, `${l}-${width}x${height} ${what}`)
    if (what === 'fresh album') await sweep(page, sheet, `${l}-${width}x${height}`)
    await ctx.close()
  }
}
/** True when what is drawn at the centre of the element's part inside the sheet is the element: neither the strip nor
 * the handle over it. A visually hidden radio is shown by the tile next to it. */
const clear = (loc) => loc.evaluate((a) => {
  const d = a.closest('dialog'), e = a.classList.contains('sr') ? a.nextElementSibling : a, b = e.getBoundingClientRect(), r = d.getBoundingClientRect()
  const top = Math.max(b.top, r.top + d.clientTop), bottom = Math.min(b.bottom, r.top + d.clientTop + d.clientHeight)
  const hit = bottom > top ? d.ownerDocument.elementFromPoint((b.left + b.right) / 2, (top + bottom) / 2) : null
  return !!hit && d.contains(hit) && !hit.closest('.ql-mini') && (a.classList.contains('grab') ? hit === a : !hit.closest('.grab'))
})
/** Phones at 360x640 with the strip on: Tab once round the sheet and Shift+Tab back, from its last control; no focused
 * control is under the strip or the handle. Then, from the end of the sheet, Tab reaches the handle with the strip still
 * on, the handle is what is drawn there (what a finger reaches), and pressing it closes the unchanged sheet. */
async function keys(page, sheet, tag) {
  await sheet.evaluate((d) => { d.scrollTop = d.scrollHeight }); await page.waitForTimeout(300)
  const png = sheet.getByRole('link', { name: 'PNG' }); await png.focus(); await page.waitForTimeout(300)
  const start = await sheet.locator('.ql-mini.on').count(), covered = [], seen = new Set(); let on = 0, grab = 0
  for (const key of ['Tab', 'Shift+Tab']) {
    for (let i = 0; i < 80; i++) {
      await page.keyboard.press(key); await page.waitForTimeout(300)
      const f = sheet.locator('*:focus'); if (!(await f.count())) continue
      const v = await f.evaluate((a) => ({ name: a.getAttribute('aria-label') || a.textContent.trim().slice(0, 16) || `${a.tagName}${a.name ? `[${a.name}]` : ''}`, grab: a.classList.contains('grab'), png: !!a.href?.endsWith('qr.png'), on: !!a.closest('dialog').querySelector('.ql-mini.on') }))
      seen.add(v.name); if (v.on) on++; if (v.grab) grab++
      if (!(await clear(f))) { covered.push(`${key}:${v.name}`); if (covered.length === 1) await page.screenshot({ path: join(SHOTS, `focus-covered-${tag}.png`) }) }
      if (v.png) break
    }
  }
  ok(start && on && grab === 2 && seen.size >= 8 && !covered.length, `${tag} Tab round and back with the strip on: ${seen.size} controls, ${on} with the strip on, handle ${grab}x, covered [${covered.join(' ')}]`)
  await png.focus(); await page.waitForTimeout(300); const handle = sheet.locator('.grab')
  for (let i = 0; i < 4 && !(await handle.evaluate((e) => e === e.ownerDocument.activeElement)); i++) { await page.keyboard.press('Tab'); await page.waitForTimeout(300) }
  const reached = await handle.evaluate((e) => e === e.ownerDocument.activeElement), stripOn = await sheet.locator('.ql-mini.on').count(), drawn = await clear(handle)
  await page.keyboard.press('Enter'); const closed = await sheet.waitFor({ state: 'hidden', timeout: 3000 }).then(() => true, () => false)
  ok(reached && stripOn && drawn && closed, `${tag} with the strip on the handle is on top (focused: ${reached}, strip: ${!!stripOn}, drawn: ${drawn}) and closes the unchanged sheet (${closed})`)
}
/** Phones by touch at 360x640 and 390x844, where the handle is the only close control a finger has. An unchanged sheet closes
 * by a tap on the handle, a drag of it down and a tap beside the sheet, also with the small code on; a changed one asks in
 * the sheet each time, stays in its place with the choice kept and the question in sight, and the same gesture with the
 * question open does not leave; a short drag, by finger or by mouse, does nothing. */
async function touch(s, l) {
  const T = L[l]
  for (const [width, height] of [[360, 640], [390, 844]]) {
    const tag = `${l}-${width}x${height} touch`, ctx = await browser.newContext({ viewport: { width, height }, locale: l, hasTouch: true }), page = await ctx.newPage(), bad = watch(page), cdp = await ctx.newCDPSession(page)
    await ctx.request.post(`${WEB}/api/auth/login`, { headers: { origin: WEB }, data: { email: s.email, password: 'e2e-password-1' } })
    await page.goto(`${WEB}/${l}/studio/albums/${s.id}`); await page.waitForLoadState('networkidle')
    const sheet = page.locator('dialog[open]'), stay = sheet.getByRole('button', { name: T.stay })
    const drag = async (dy, ms = 240, x0, y0) => {
      const [x, y] = x0 === undefined ? await grab() : [x0, y0], touch = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints })
      await touch('touchStart', [{ x, y }]); for (let i = 1; i <= 12; i++) { await page.waitForTimeout(ms / 12); await touch('touchMove', [{ x, y: y + (dy * i) / 12 }]) } await touch('touchEnd', [])
    }
    const grab = async () => { const b = await page.locator('dialog[open] > .grab').boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2] }
    const gestures = {
      'a tap on the handle': async () => page.touchscreen.tap(...(await grab())),
      'a drag down': () => drag(280),
      'a tap beside it': async () => page.touchscreen.tap(width / 2, (await sheet.boundingBox()).y / 2),
    }
    // Past the double-click guard: a tap within CONFIRM_DELAY of opening is the end of the opening double click.
    const open = async (strip) => {
      await press(page, T.title); await sheet.getByRole('heading', { name: T.title }).waitFor()
      if (strip) { await sheet.locator('.ql-colour input').scrollIntoViewIfNeeded(); await page.waitForTimeout(400); ok(await sheet.locator('.ql-mini.on').count(), `${tag} the small code is on`) }
      await page.waitForTimeout(800)
    }
    const closed = () => sheet.waitFor({ state: 'hidden', timeout: 3000 }).then(() => true, () => false)
    for (const strip of [false, true]) for (const [name, act] of Object.entries(gestures)) {
      await open(strip); await act()
      ok(await closed(), `${tag} unchanged${strip ? ', small code on,' : ''} closes by ${name}`); await page.waitForTimeout(500)
    }
    await open(false)
    await drag(30, 500); await page.waitForTimeout(500)
    ok((await sheet.count()) && !(await stay.count()), `${tag} a short finger drag does nothing`)
    await tap(sheet, T.navy); await page.waitForTimeout(300)
    { const [x, y] = await grab(); await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x, y + 15, { steps: 4 }); await page.mouse.move(x, y + 30, { steps: 4 }); await page.waitForTimeout(300); await page.mouse.up() }
    await page.waitForTimeout(500); ok((await sheet.count()) && !(await stay.count()), `${tag} changed: a short mouse drag on the handle does not ask`)
    for (const [name, act] of Object.entries(gestures)) {
      await act(); await stay.waitFor({ timeout: 3000 }); await page.waitForTimeout(500)
      const place = await sheet.evaluate((d) => d.ownerDocument.defaultView.getComputedStyle(d).transform)
      ok((await sheet.count()) && (await sheet.getByLabel(T.navy).isChecked()) && place === 'none' && (await clear(stay)) && (await clear(sheet.getByRole('button', { name: T.go }))), `${tag} changed: ${name} asks, the sheet stays in place (${place}) with the choice and the question in sight`)
      await act(); await page.waitForTimeout(600)
      ok((await sheet.count()) && (await stay.count()) && (await sheet.getByLabel(T.navy).isChecked()), `${tag} changed: ${name} with the question open does not leave`)
      await stay.click(); await page.waitForTimeout(300)
    }
    ok(!bad.length, `${tag} no console errors ${bad.join(' ')}`)
    await ctx.close()
  }
}
async function openSheet(page, l) { await press(page, L[l].title); const s = page.locator('dialog[open]'); await s.getByRole('heading', { name: L[l].title }).waitFor(); await page.waitForTimeout(300); return s }

for (const [l, w] of RUNS) {
  const width = +w, tag = `${l}-${width}`, T = L[l]
  const s = await studio(); await s.add('cover.jpg', await variant(5, { edge: 1500 })); await s.settle()
  const ctx = await browser.newContext({ viewport: { width, height: width === 360 ? 640 : 900 }, locale: l }), page = await ctx.newPage(), bad = watch(page)
  await ctx.request.post(`${WEB}/api/auth/login`, { headers: { origin: WEB }, data: { email: s.email, password: 'e2e-password-1' } })
  const api = (method, path, data) => ctx.request.fetch(`${WEB}/api${path}`, { method, data, headers: { origin: WEB } })
  await page.goto(`${WEB}/${l}/studio/albums/${s.id}`); await page.waitForLoadState('networkidle')
  if (width === 360) await phones(s, l, 'fresh album')
  if (width === 360) await touch(s, l)
  let sheet = await openSheet(page, l)
  if (width === 360) { await noMini(page, sheet, `${tag} fresh album`); await keys(page, sheet, tag); sheet = await openSheet(page, l); await noMini(page, sheet, `${tag} reopened`) }
  await page.screenshot({ path: join(SHOTS, `sheet-${tag}.png`) })

  // Ready-made looks are pictures of the album's own code, one line of name each; dots and corners carry a drawing.
  const looks = sheet.locator('.ql-looks label')
  ok((await looks.count()) === 6 && (await sheet.locator('.ql-looks label svg path').count()) >= 6, `${tag} looks are pictures of the code`)
  const lines = await looks.evaluateAll((ls) => ls.map((x) => { const t = [...x.querySelector('span').childNodes].find((n) => n.nodeType === 3); const r = document.createRange(); r.selectNodeContents(t); return new Set([...r.getClientRects()].map((c) => Math.round(c.top))).size }))
  ok(lines.every((n) => n === 1), `${tag} every look name on one line ${lines}`)
  ok((await sheet.locator('.ql-opts svg').count()) === 6, `${tag} dots and corners show their shape`)
  ok(await sheet.getByText(T.round, { exact: true }).isVisible(), `${tag} corner choice named "${T.round}"`)

  // Radio groups move with the arrow keys; every choice redraws the card without a request.
  const asked = []; page.on('request', (r) => { if (r.url().includes('/qr')) asked.push(r.url()) })
  await sheet.getByLabel(T.navy).focus(); await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowLeft')
  ok(await sheet.getByLabel(T.navy).isChecked(), `${tag} look chosen by keyboard`)
  ok(!asked.length, `${tag} choosing asks nothing`)
  const chosen = sheet.locator('.ql-looks input:checked + span')
  ok((await chosen.evaluate((e) => e.ownerDocument.defaultView.getComputedStyle(e).backgroundColor)).match(/rgba?\(0, 0, 0, 0\)|transparent/) && (await chosen.locator('.ql-tick').evaluate((e) => e.ownerDocument.defaultView.getComputedStyle(e).opacity)) === '1', `${tag} chosen look: ring and tick, no filled tile`)
  const opt = await sheet.locator('.ql-opts label').first().boundingBox(); ok(opt && opt.height >= 44, `${tag} 44 px options`)
  await page.screenshot({ path: join(SHOTS, `navy-${tag}.png`) })

  // Scrolled down to the colour the code is still in sight: the small copy on phones, the card itself on wide screens.
  const colour = sheet.locator('.ql-colour input'); await colour.scrollIntoViewIfNeeded(); await page.waitForTimeout(400)
  const cb = await colour.boundingBox()
  if (width < 768) {
    const mini = await sheet.locator('.ql-mini.on > div').boundingBox()
    ok(mini && mini.height >= 140 && cb.y >= mini.y + mini.height, `${tag} small code shown above the colour, nothing covered`)
  } else {
    const card = await sheet.locator('.ql-preview').boundingBox(), vh = page.viewportSize().height
    ok(card && card.y >= 0 && card.y + card.height * 0.75 <= vh && card.x + card.width <= cb.x, `${tag} card stays beside the choices`)
  }
  await page.screenshot({ path: join(SHOTS, `colours-${tag}.png`) })
  if (width < 768) { await sweep(page, sheet, tag); await colour.scrollIntoViewIfNeeded(); await page.waitForTimeout(300) }
  await colour.fill('#ffee88'); ok(await sheet.getByRole('status').isVisible(), `${tag} too light a colour is said`)
  await page.screenshot({ path: join(SHOTS, `light-${tag}.png`) })
  if (width === 360) {
    // With the keyboard open there are about 380 px left; the field being typed in must not slide under the small code.
    await page.setViewportSize({ width: 360, height: 380 }); const cap = sheet.locator('input.input'); await cap.focus(); await page.keyboard.type('Наше свято'); await page.waitForTimeout(400)
    const c = await cap.boundingBox(), mini = await sheet.locator('.ql-mini > div').boundingBox(), on = await sheet.locator('.ql-mini.on').count()
    ok(c.y + c.height <= 380 && (!on || c.y >= mini.y + mini.height), `${tag} caption in sight with the keyboard open`)
    await page.screenshot({ path: join(SHOTS, `keyboard-${tag}.png`) }); await page.setViewportSize({ width: 360, height: 640 })
    await cap.fill('')
  }
  // A character the print has no outline for: said in one sentence naming it, kept as typed, not saved.
  { const cap = sheet.locator('input.input'); await cap.fill('Свято 🎉')
    const alert = sheet.locator('#ql-char'); ok(await alert.isVisible() && (await alert.textContent()).includes('🎉') && (await cap.inputValue()) === 'Свято 🎉' && (await sheet.getByRole('button', { name: T.save }).isDisabled()), `${tag} emoji in the caption is named and not saved`)
    if (width < 768) ok((await clear(cap)) && (await clear(alert)), `${tag} caption and its error in sight, nothing over them`)
    if (tag === 'uk-1440' || tag === 'uk-360') await page.screenshot({ path: join(SHOTS, `emoji-${tag}.png`) })
    await cap.fill('') }
  await tap(sheet, T.navy)

  // Leaving with a change asks inside the sheet, no browser dialog; "stay" keeps the sheet and the choice.
  let native = 0; page.on('dialog', (d) => { native++; void d.dismiss() })
  await page.keyboard.press('Escape'); await sheet.getByRole('button', { name: T.stay }).waitFor({ timeout: 3000 })
  ok(await sheet.getByRole('button', { name: T.go }).isVisible(), `${tag} leaving unsaved asks in the sheet`)
  if (width < 768) await page.waitForTimeout(300)
  if (width < 768) ok((await clear(sheet.getByRole('button', { name: T.stay }))) && (await clear(sheet.getByRole('button', { name: T.go }))) && (await clear(sheet.locator('.ql-leave > p'))), `${tag} the leave question is in sight, nothing over it`)
  if (tag === 'uk-1440' || tag === 'uk-360') await page.screenshot({ path: join(SHOTS, `leave-${tag}.png`) })
  await sheet.getByRole('button', { name: T.stay }).click(); await page.waitForTimeout(200)
  ok(await sheet.isVisible() && (await sheet.getByLabel(T.navy).isChecked()) && !(await sheet.getByRole('button', { name: T.go }).count()) && !native, `${tag} staying keeps the choice, no native dialog`)
  if (width < 768) { await sheet.getByRole('button', { name: T.save }).focus(); await page.waitForTimeout(300); ok((await clear(sheet.getByRole('button', { name: T.save }))) && (await clear(sheet.getByRole('link', { name: 'SVG' }))), `${tag} the save row is in sight, nothing over it`) }
  await sheet.getByRole('button', { name: T.save }).click(); await sheet.waitFor({ state: 'detached', timeout: 15000 }).catch(() => {}); await page.waitForTimeout(800)
  ok((await (await api('GET', `/studio/albums/${s.id}/qr.svg`)).text()).includes(NAVY), `${tag} saved look is in qr.svg`)
  await page.screenshot({ path: join(SHOTS, `saved-${tag}.png`) })
  if (width === 360) await phones(s, l, 'saved look')
  sheet = await openSheet(page, l); if (width === 360) await noMini(page, sheet, `${tag} saved look`)
  await tap(sheet, T.plain); await discard(page, sheet, T)
  ok((await (await api('GET', `/studio/albums/${s.id}/qr.svg`)).text()).includes(NAVY), `${tag} leaving without saving keeps the saved look`)

  if (tag === 'uk-1440') {
    // The plain code by clicking, both files read back as the album's link.
    const album = await s.album(); sheet = await openSheet(page, l)
    for (const kind of ['SVG', 'PNG']) {
      const [file] = await Promise.all([page.waitForEvent('download'), sheet.getByRole('link', { name: kind }).click()])
      const bytes = readFileSync(await file.path()), png = kind === 'SVG' ? await sharp(bytes, { density: 300 }).png().toBuffer() : bytes
      ok((await decode(png)) === album.qrLink, `${tag} downloaded ${kind} (${file.suggestedFilename()}, ${bytes.length} B) reads as the link`)
    }
    await page.keyboard.press('Escape'); await sheet.waitFor({ state: 'hidden' })
  }

  // The printed cards: all five designs show the saved look.
  await press(page, T.cards); const cards = page.locator('dialog[open]'); await cards.locator('.card-p').first().waitFor(); await page.waitForTimeout(1200)
  ok((await cards.locator(`.card-p path[fill="${NAVY}"]`).count()) === 5, `${tag} five printed designs carry the look`)
  await page.screenshot({ path: join(SHOTS, `printed-${tag}.png`) })
  if (l === 'uk') for (const [i, d] of ['journal', 'classic', 'photo', 'colour', 'table'].entries()) await cards.locator('.card-p').nth(i).screenshot({ path: join(SHOTS, `printed-${d}-${width}.png`) })
  await page.keyboard.press('Escape')

  // The live screen draws the same look; the feed adds only the resolved style and a logo address.
  const album = await s.album(), feed = await (await api('GET', `/live/${album.live.split('/live/')[1]}?mode=all`)).json()
  ok(feed.qr && Object.keys(feed.qr).sort().join() === 'logo,style' && feed.qr.style.colour === NAVY && feed.qr.logo === null, `${tag} live feed carries the look ${JSON.stringify(feed.qr)}`)
  await page.goto(album.live.replace(/^https?:\/\/[^/]+/, WEB)); await page.locator('.live .qr svg path').first().waitFor({ timeout: 20000 }); await page.waitForTimeout(800)
  ok((await page.locator(`.live .qr path[fill="${NAVY}"]`).count()) === 1, `${tag} live screen shows the look`)
  await page.screenshot({ path: join(SHOTS, `live-${tag}.png`) })
  ok(!bad.length, `${tag} no console errors ${bad.join(' ')}`)
  await ctx.close()
}

{
  // A host (own event, no studio logo) and a long title: the sheet fits, no logo choice, a plain album stays plain on live.
  const me = client(), email = `ql-host-${Date.now()}@example.com`
  await me('POST', '/auth/register', { email, password: 'e2e-password-1', studio: 'Олександра', locale: 'uk', country: 'UA', kind: 'EVENT' })
  const { id } = await me('POST', '/studio/albums', { nameA: 'Олександра-Вікторія Ковальчук-Шевченко', nameB: 'Максиміліан Костянтинович', eventDate: '2026-06-20', locale: 'uk' })
  const ctx = await browser.newContext({ viewport: { width: 360, height: 640 }, locale: 'uk' }), page = await ctx.newPage(), bad = watch(page)
  await ctx.request.post(`${WEB}/api/auth/login`, { headers: { origin: WEB }, data: { email, password: 'e2e-password-1' } })
  const album = await me('GET', `/studio/albums/${id}`), feed = await me('GET', `/live/${album.live.split('/live/')[1]}?mode=all`)
  ok(feed.qr === null, 'host: an album without a look has none on the live feed')
  await page.goto(album.live.replace(/^https?:\/\/[^/]+/, WEB)); await page.locator('.live .big-qr svg').waitFor({ timeout: 20000 })
  ok((await page.locator('.live .big-qr svg').innerHTML()).includes('fill="#ffffff"'), 'host: plain live code is the old drawing')
  await page.goto(`${WEB}/uk/studio/albums/${id}`); await page.waitForLoadState('networkidle')
  const sheet = await openSheet(page, 'uk')
  ok(!(await sheet.getByLabel('Логотип').count()), 'host: no logo choice without a logo')
  ok(await sheet.evaluate((d) => d.scrollWidth <= d.clientWidth), 'host: long title, nothing wider than the sheet')
  await page.screenshot({ path: join(SHOTS, 'host-long-uk-360.png') })
  await tap(sheet, 'Ініціали'); await sheet.getByRole('button', { name: 'Зберегти' }).click(); await sheet.waitFor({ state: 'detached', timeout: 15000 })
  ok((await (await ctx.request.get(`${WEB}/api/studio/albums/${id}/qr.svg`)).text()).includes('<path'), 'host: initials saved')
  ok(!bad.length, `host: no console errors ${bad.join(' ')}`)
  await ctx.close()
}
await browser.close()
