/** The second package: a voice wish, moving a shoot in from a link, paying for one event, hosts without a photographer.
 * The move step serves its own ZIP, so the API and the worker have to run with IMPORT_ALLOW_LOCAL=true. */
import { createRequire } from 'node:module'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { variant } from '../scripts/synthetic.mjs'
import { devices, looker, ok, person, studio, watch, WEB } from './kit.mjs'

const raw = createRequire(import.meta.url)('playwright'), only = process.argv[2]
const browser = await raw.chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'], env: { ...process.env, LC_ALL: 'C.UTF-8' } })
const phone = async (o = {}) => { const c = await browser.newContext({ ...devices['Pixel 7'], locale: 'uk-UA', ...o }), p = await c.newPage(); return { c, p, bad: watch(p) } }
const desk = async () => { const c = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'uk-UA' }), p = await c.newPage(); return { p, bad: watch(p) } }
const login = async (s) => { const d = await desk(); await d.p.goto(`${WEB}/uk/login`); await d.p.getByLabel('E-mail').fill(s.email); await d.p.getByLabel('Пароль', { exact: true }).fill('e2e-password-1'); await d.p.getByRole('button', { name: 'Увійти' }).click(); await d.p.waitForURL(/studio/); return d }
const { shot, seen } = looker('event')
const flat = (p) => p.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)
const steps = {
  async wishSelection() {
    const s = await studio(), a = await s.album()
    await s.add('photo.jpg', await variant(21, { edge: 800 })); await s.settle()
    const { c, p, bad } = await phone({ viewport: { width: 360, height: 800 } })
    await c.request.post(`${WEB}/api/g/${a.token}/session`, { data: { name: 'Оля' } })
    await p.goto(a.link)
    const menu = p.getByRole('button', { name: 'Меню альбому' })
    await menu.click(); await p.getByRole('button', { name: 'Вибрати кілька' }).click()
    const tile = p.locator('.tile[aria-pressed]')
    await tile.click()
    await menu.click(); await p.getByRole('dialog').getByRole('button', { name: 'Голосове побажання' }).click()
    await p.getByRole('dialog').getByRole('button', { name: 'Записати', exact: true }).waitFor({ timeout: 5000 })
    await p.keyboard.press('Escape'); await p.getByRole('dialog').waitFor({ state: 'hidden' })
    ok(await tile.getAttribute('aria-pressed') === 'true' && await flat(p) && !bad.length, `opening a wish from the menu preserves the selection ${bad}`)
    await c.close()
  },
  async wishOffline() {
    const s = await studio(), a = await s.album()
    const menu = (p) => p.getByRole('button', { name: 'Меню альбому' })
    const choose = async (p) => { await menu(p).click(); await p.getByRole('button', { name: 'Голосове побажання' }).click() }
    const record = (p) => p.getByRole('dialog').getByRole('button', { name: 'Записати', exact: true })
    // Discover the built recorder independently of its filename and the lightbox warm-up.
    const probe = await phone(), scripts = []
    probe.p.on('response', (r) => { if (r.request().resourceType() === 'script') scripts.push(r) })
    await probe.c.request.post(`${WEB}/api/g/${a.token}/session`, { data: { name: 'Ірина' } })
    await probe.p.goto(a.link); await choose(probe.p); await record(probe.p).waitFor()
    const chunks = (await Promise.all(scripts.map(async (r) => (await r.text()).includes('MediaRecorder') ? r.url() : null))).filter(Boolean)
    ok(chunks.length === 1, 'identified the recorder chunk'); await probe.c.close()
    const { c, p, bad } = await phone({ permissions: ['microphone'], reducedMotion: 'reduce', viewport: { width: 360, height: 800 } })
    await p.addInitScript(() => {
      const media = navigator.mediaDevices, get = media.getUserMedia.bind(media)
      media.getUserMedia = async (o) => { const stream = await get(o); window.tracks = stream.getTracks(); return stream }
    })
    let requests = 0, offline = true
    const release = Promise.withResolvers()
    await p.route(chunks[0], async (r) => { requests++; if (offline) return r.abort(); await release.promise; await r.continue() })
    await p.goto(a.link); await p.getByRole('tablist').waitFor()
    ok(requests === 0, 'closed recorder makes no request')
    const who = p.getByRole('dialog', { name: 'Як вас підписати?' })
    await choose(p); await who.waitFor(); await p.keyboard.press('Escape'); await who.waitFor({ state: 'hidden' })
    ok(requests === 0, 'canceling identity skips the recorder')
    await choose(p); await who.getByLabel('Ім’я', { exact: true }).fill('Оля'); await who.getByRole('button', { name: 'Готово' }).click()
    await p.getByText('Немає зв’язку. Перевірте інтернет і спробуйте ще раз.').waitFor()
    ok(requests > 0 && await p.locator('[role=tablist]').isVisible(), 'offline error stays in the album')
    offline = false
    const retry = p.waitForRequest(chunks[0], { timeout: 5000 })
    await p.getByRole('button', { name: 'Спробувати ще раз' }).click(); await retry
    await menu(p).click()
    const loaded = p.waitForResponse(chunks[0]); release.resolve(); await (await loaded).finished()
    // The menu becomes hidden before its native close event reaches React. Wait before reopening it.
    await p.getByRole('dialog', { name: 'Меню альбому' }).evaluate((d) => {
      d.addEventListener('close', () => { window.menuClosed = true }, { once: true })
    })
    await p.keyboard.press('Escape'); await p.waitForFunction(() => window.menuClosed, null, { timeout: 3000 })
    ok(!(await record(p).isVisible()), 'late import leaves the newer sheet in control')
    await menu(p).focus(); await p.keyboard.press('Enter'); await p.getByRole('button', { name: 'Голосове побажання' }).press('Enter')
    await record(p).click(); await p.getByRole('button', { name: 'Зупинити запис' }).waitFor()
    await p.keyboard.press('Escape'); await p.waitForFunction(() => window.tracks?.every((t) => t.readyState === 'ended'))
    ok(await menu(p).evaluate((b) => document.activeElement === b) && await flat(p) && !bad.length, `retry records, Escape stops the mic and restores focus ${bad}`)
    await c.close()
  },
  async wish() {
    const s = await studio(), a = await s.album(); await s.add('a.jpg', await variant(21, { edge: 1500 })); await s.settle()
    const { c, p, bad } = await phone({ permissions: ['microphone'] }); await p.goto(a.link)
    await p.getByRole('button', { name: 'Додати фото' }).first().tap(); await shot(p, 'pick'); await p.getByRole('button', { name: 'Голосове побажання' }).tap()
    await p.getByRole('dialog', { name: 'Як вас підписати?' }).getByLabel('Ім’я', { exact: true }).fill('Оля'); await p.getByRole('dialog', { name: 'Як вас підписати?' }).getByRole('button', { name: 'Готово' }).tap()
    const rec = p.getByRole('button', { name: 'Записати', exact: true }); await rec.waitFor(); await p.waitForTimeout(500); await seen(p, 'rec-0'); await rec.tap()
    const stop = p.getByRole('button', { name: 'Зупинити запис' }); await stop.waitFor(); await p.waitForTimeout(3500); await shot(p, 'rec-1'); await stop.tap()
    await p.getByRole('button', { name: 'Слухати' }).first().tap(); await p.getByRole('button', { name: 'Пауза' }).waitFor(); await shot(p, 'rec-2')
    await p.getByRole('button', { name: 'Надіслати' }).tap(); await p.getByText('Побажання надіслано').waitFor(); await p.getByRole('button', { name: 'Слухати' }).first().waitFor({ timeout: 20_000 }); await p.waitForTimeout(900); await seen(p, 'rec-3')
    ok(!bad.length && (await flat(p)), `a guest records, listens and sends ${bad}`)
    const other = await phone(); await other.p.goto(a.link); await other.p.getByRole('tablist').waitFor(); ok(!(await other.p.getByRole('tab', { name: 'Побажання' }).count()), 'other guests have no tab with wishes')
    const pair = await phone(); await pair.p.goto(a.invite); await pair.p.getByRole('button', { name: 'Відкрити альбом' }).tap()
    const tab = pair.p.getByRole('tab', { name: 'Побажання' })
    await tab.tap(); await pair.p.getByText('Оля').waitFor(); await pair.p.getByRole('button', { name: 'Слухати' }).tap(); await pair.p.getByRole('button', { name: 'Пауза' }).waitFor(); await pair.p.waitForTimeout(700)
    ok((await pair.p.evaluate(() => document.querySelector('.voice audio').currentTime)) > 0.2, 'the couple hears it: the private file plays in the page'); await seen(pair.p, 'pair')
    const [file] = await Promise.all([pair.p.waitForEvent('download'), pair.p.getByRole('link', { name: 'Завантажити всі' }).tap()]); ok(/\.zip$/.test(file.suggestedFilename()), `all voices in one archive ${file.suggestedFilename()}`)
    ok(!pair.bad.length, `no browser errors for the couple ${pair.bad}`); await c.close()
  },
  async denied() {
    const s = await studio(), a = await s.album(), { p } = await phone(); await p.addInitScript(() => { navigator.mediaDevices.getUserMedia = () => Promise.reject(new window.DOMException('no', 'NotAllowedError')) }); await p.goto(a.link)
    await p.getByRole('button', { name: 'Додати фото' }).first().tap(); await p.getByRole('button', { name: 'Голосове побажання' }).tap(); await p.getByRole('dialog', { name: 'Як вас підписати?' }).getByLabel('Ім’я', { exact: true }).fill('Оля'); await p.getByRole('dialog', { name: 'Як вас підписати?' }).getByRole('button', { name: 'Готово' }).tap()
    await p.getByRole('button', { name: 'Записати', exact: true }).tap(); await p.getByText('Браузер не дає доступу до мікрофона').waitFor(); await seen(p, 'denied'); ok(await p.getByRole('button', { name: 'Додати готовий запис' }).isVisible(), 'without a microphone there is a way to add a file')
  },
  async move() {
    const { execFileSync } = await import('node:child_process'), { mkdtempSync, writeFileSync, readFileSync } = await import('node:fs'), { tmpdir } = await import('node:os'), dir = mkdtempSync(join(tmpdir(), 'mv-'))
    const names = await Promise.all(Array.from({ length: 12 }, async (_, i) => { const f = join(dir, `IMG_${i}.jpg`); writeFileSync(f, i ? await variant(300 + i, { edge: 2200 }) : await person(1)); return f })); writeFileSync(join(dir, 'DSC_1.NEF'), 'raw')
    execFileSync('python3', ['-c', 'import sys,zipfile\nz=zipfile.ZipFile(sys.argv[1],"w")\nfor f in sys.argv[2:]: z.write(f,"Весілля/"+f.split("/")[-1])\nz.close()', join(dir, 'a.zip'), ...names, join(dir, 'DSC_1.NEF')])
    const zip = readFileSync(join(dir, 'a.zip')), web = createServer((q, r) => { if (q.url === '/page') return r.writeHead(200, { 'content-type': 'text/html' }).end('<html>'); r.writeHead(200, { 'content-type': 'application/zip', 'content-length': zip.length }); let i = 0; const step = () => { if (i >= zip.length) return r.end(); r.write(zip.subarray(i, (i += Math.ceil(zip.length / 6)))); setTimeout(step, 1000) }; step() }); await new Promise((r) => web.listen(0, r))
    const at = `http://127.0.0.1:${web.address().port}`, s = await studio(), { p, bad } = await login(s); await p.goto(`${WEB}/uk/studio/albums/${s.id}`)
    await p.getByRole('button', { name: 'Перенести за посиланням' }).first().click(); await p.getByLabel('Посилання', { exact: true }).fill('щось не те'); await p.getByRole('button', { name: 'Почати' }).click(); await p.getByText('Вставте посилання повністю').waitFor(); await seen(p, 'move-0')
    await p.getByLabel('Посилання', { exact: true }).fill(`${at}/page`); await p.getByRole('button', { name: 'Почати' }).click(); await p.getByText('Перенесення не завершилось').waitFor({ timeout: 20_000 }); await p.waitForTimeout(500); await seen(p, 'move-1')
    await p.getByRole('button', { name: 'Спробувати ще раз' }).click(); await p.getByLabel('Посилання', { exact: true }).fill(`${at}/a.zip`); await p.getByRole('button', { name: 'Почати' }).click(); await p.getByText('Завантажуємо архів').waitFor({ timeout: 20_000 }); await shot(p, 'move-2')
    await p.getByText('Фото перенесено').waitFor({ timeout: 40_000 }); await p.getByRole('button', { name: 'Показати, які саме' }).click(); await p.getByText('DSC_1.NEF').waitFor(); await p.locator('.gt').nth(11).waitFor({ timeout: 40_000 }); await p.waitForTimeout(1500); await seen(p, 'move-3')
    ok((await p.locator('.gt').count()) === 12 && !bad.length, `12 photos moved in, the unsuitable file is named ${bad}`); web.close()
  },
  async pass() {
    const s = await studio(), { p, bad } = await login(s); await p.goto(`${WEB}/uk/studio/albums/${s.id}`); await p.getByRole('button', { name: /Оплатити/ }).waitFor(); await seen(p, 'pass-0')
    await p.getByRole('button', { name: /Оплатити/ }).click(); await p.waitForURL(/fake-checkout/); await p.getByRole('button', { name: 'Оплатити' }).click(); await p.getByText(/Оплачено до/).waitFor({ timeout: 20_000 }); await p.waitForTimeout(500); await shot(p, 'pass-1')
    ok(!/paid/.test(p.url()) && !bad.length, `one event is paid, the page shows the term ${bad}`)
    await p.goto(`${WEB}/uk/studio/new`); await p.waitForTimeout(600); await shot(p, 'pass-2'); ok((await s.me('POST', '/studio/albums', { nameA: 'Ще', eventDate: '2026-08-01', locale: 'uk' })).id, 'the free album is available again')
    await p.goto(`${WEB}/uk/studio/billing`); await p.getByText('Знімаєте рідко?').waitFor(); await p.getByText('Знімаєте рідко?').scrollIntoViewIfNeeded(); await seen(p, 'billing')
  },
  async hosts() {
    const { p, bad } = await phone(); await p.goto(`${WEB}/uk`); const card = p.locator('.once').getByRole('link'); await card.scrollIntoViewIfNeeded(); await p.waitForTimeout(500); await seen(p, 'landing'); await card.tap(); await p.getByText('Альбом для вашої події').waitFor(); await seen(p, 'own')
    await p.getByLabel('Від кого альбом').fill('Леся і Тарас'); await p.getByLabel('E-mail').fill(`own-${Date.now()}@example.com`); await p.getByLabel('Пароль', { exact: true }).fill('e2e-password-1'); for (const b of await p.getByRole('checkbox').all()) await b.check(); await p.locator('form button').last().tap(); await p.waitForURL(/studio/)
    const id = await p.evaluate(async () => (await (await fetch('/api/studio/albums', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ nameA: 'Леся', nameB: 'Тарас', eventDate: '2026-08-01', locale: 'uk' }) })).json()).id), link = await p.evaluate(async (x) => (await (await fetch(`/api/studio/albums/${x}`)).json()).link, id)
    await p.goto(`${WEB}/uk/studio/albums/${id}`); await p.waitForTimeout(800); await shot(p, 'own-album'); ok(await flat(p), 'the album page fits the phone')
    const g = await phone(); await g.p.goto(link); await g.p.getByRole('tablist').waitFor(); await g.p.waitForTimeout(600); await seen(g.p, 'own-guest'); ok(!(await g.p.getByRole('tab', { name: 'Фотограф' }).count()) && !(await g.p.locator('.lead').count()), `no photographer, no enquiry button ${bad}`)
  },
}
if (only && !Object.hasOwn(steps, only)) { await browser.close(); throw new Error(`Unknown event step: ${only}`) }
let failed = 0
await Promise.all(Object.entries(steps).filter(([n]) => !only || n === only).map(async ([n, f]) => { try { await f(); console.log(`${n} passed`) } catch (e) { failed++; console.log(`${n} FAILED: ${String(e).slice(0, 700)}`) } }))
await browser.close(); process.exit(failed ? 1 : 0)
