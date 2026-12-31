/** The third package: cards to print, a template for the next album, access of the couple, an interrupted upload, the guest's limit. */
import { join } from 'node:path'
import { variant } from '../scripts/synthetic.mjs'
import { chromium, devices, DIR, looker, ok, studio, watch, WEB } from './kit.mjs'

const browser = await chromium.launch(), only = process.argv[2], { shot, seen } = looker('comfort')
const login = async (s, o = { viewport: { width: 1440, height: 900 } }, open = (x) => browser.newContext(x)) => { const c = await open({ locale: 'uk-UA', ...o }), p = await c.newPage(); await p.goto(`${WEB}/uk/login`); await p.getByLabel('E-mail').fill(s.email); await p.getByLabel('Пароль', { exact: true }).fill('e2e-password-1'); await p.getByRole('button', { name: 'Увійти' }).click(); await p.waitForURL(/studio/); return { c, p, bad: watch(p) } }
const phone = async () => { const c = await browser.newContext({ ...devices['Pixel 7'], locale: 'uk-UA' }), p = await c.newPage(); return { c, p, bad: watch(p) } }
const steps = {
  async cards() {
    const s = await studio(), { p, bad } = await login(s); await s.me('PUT', '/studio/brand', { studioName: 'Олена Гай', accent: '#2F5D50', fontPair: 'journal', theme: 'light', leadMode: 'FORM' }); await p.goto(`${WEB}/uk/studio/albums/${s.id}`)
    await p.getByRole('button', { name: 'Картки для друку' }).click(); ok(await p.getByLabel('З фото').isDisabled(), 'without a picture the look with a photo waits'); await p.keyboard.press('Escape')
    await s.add('a.jpg', await variant(21, { edge: 2600 })); await s.settle(); await p.reload(); await p.getByRole('button', { name: 'Картки для друку' }).click(); await p.locator('.card-p text').first().waitFor(); await p.waitForTimeout(900); await seen(p, 'cards')
    await p.locator('.card-o').nth(2).click(); await p.getByText('A3, плакат').click(); const [f] = await Promise.all([p.waitForEvent('download'), p.getByRole('link', { name: 'Завантажити PDF' }).click()]); await f.saveAs(join(DIR, 'poster.pdf')); ok(/A3\.pdf$/.test(f.suggestedFilename()), 'the poster is saved')
    await p.reload(); await p.getByRole('button', { name: 'Картки для друку' }).click(); ok(await p.getByLabel('З фото').isChecked(), 'the chosen look is remembered')
    const m = await login(s, { viewport: { width: 360, height: 780 }, hasTouch: true }); await m.p.goto(`${WEB}/uk/studio/albums/${s.id}`); await m.p.getByRole('button', { name: 'Картки для друку' }).click(); await m.p.locator('.card-p text').first().waitFor(); await m.p.waitForTimeout(700); await shot(m.p, 'cards-360'); ok(await m.p.evaluate(() => { const d = document.querySelector('dialog[open]'); return d.scrollWidth <= d.clientWidth }) && !bad.length, `fits 360 ${bad}`)
  },
  async template() {
    const s = await studio(), { p, bad } = await login(s); await s.me('PUT', s.base, { premoderate: true, comments: false }); await p.goto(`${WEB}/uk/studio/albums/${s.id}?tab=settings`); const save = p.getByRole('button', { name: 'Зберегти як шаблон' }); await save.scrollIntoViewIfNeeded(); await save.click(); await p.getByText('Нові альбоми будуть такими самими').waitFor(); await p.getByText('Шаблон від').waitFor(); await seen(p, 'template')
    await s.me('POST', `${s.base}/pass`).then((r) => p.goto(r.url)); await p.getByRole('button', { name: 'Оплатити' }).click(); await p.getByText(/Оплачено до/).waitFor({ timeout: 20_000 })
    await p.goto(`${WEB}/uk/studio/new`); await p.getByText('Налаштування візьмемо з вашого шаблону').waitFor(); await shot(p, 'template-new'); await p.getByLabel('Перше ім’я або назва події').fill('Іван'); await p.getByLabel('Дата').fill('2026-10-01'); await p.getByRole('button', { name: 'Створити альбом' }).click(); await p.getByRole('button', { name: 'Відкрити альбом' }).click(); await p.waitForURL(/albums\/[\w-]+/); const id = p.url().split('/').pop().split('?')[0], b = await s.me('GET', `/studio/albums/${id}`)
    ok(id !== s.id && b.premoderate && !b.comments && !bad.length, `the next album starts with the same settings ${bad}`)
  },
  async couple() {
    const s = await studio(), a = await s.album(), open = async (name) => { const x = await phone(); await x.p.goto(a.invite); if (name) await x.p.getByLabel('Ваше ім’я').fill(name); else await seen(x.p, 'join'); await x.p.getByRole('button', { name: 'Відкрити альбом' }).tap(); await x.p.getByRole('tab', { name: 'Вибір' }).waitFor(); return x.p }
    const one = await open('Леся'), two = await open(null), { p, bad } = await login(s); await p.goto(`${WEB}/uk/studio/albums/${s.id}`); await p.getByRole('button', { name: 'Запросити пару' }).first().click(); await p.getByText('Хто має доступ').waitFor(); await p.waitForTimeout(400); await seen(p, 'couple')
    const row = p.locator('li', { hasText: 'Без імені' }); await row.getByRole('button').click(); await row.getByRole('button').click(); await p.getByText('Доступ прибрано').waitFor(); await two.reload(); await two.getByRole('tablist').waitFor(); await one.reload(); await one.getByRole('tab', { name: 'Вибір' }).waitFor()
    ok(!(await two.getByRole('tab', { name: 'Вибір' }).count()) && (await s.album()).invite !== a.invite && !bad.length, `one is out, the other stays, the link is new ${bad}`)
  },
  async resume() {
    const s = await studio(), { c, p } = await login(s, undefined, chromium.profile), url = `${WEB}/uk/studio/albums/${s.id}`, files = await Promise.all(Array.from({ length: 14 }, async (_, i) => ({ name: `IMG_${i}.jpg`, mimeType: 'image/jpeg', buffer: await variant(400 + i, { edge: 2200 }) })))
    // Two files get through, then the tab is closed.
    let sent = 0; await p.route(/9000\/originals/, async (r) => { if (r.request().method() === 'PUT' && ++sent > 6) return new Promise(() => {}); return r.continue() })
    await p.goto(url); await p.getByTestId('files').setInputFiles(files); await p.getByText(/6 з 14/).waitFor({ timeout: 30_000 }); await p.waitForTimeout(2600)
    const other = await c.newPage(); await other.goto(url); await other.waitForTimeout(1200); ok(!(await other.getByText('Завантаження перервалось').count()), 'a second tab says nothing while the first one works'); await other.close()
    await p.close({ runBeforeUnload: false }); const q = await c.newPage(), bad = watch(q); await q.goto(url); await q.getByText('Завантаження перервалось').waitFor(); ok(await q.getByText('Готово 6 з 14').isVisible(), 'the card says how much is done'); await seen(q, 'resume')
    const [ch] = await Promise.all([q.waitForEvent('filechooser'), q.getByRole('button', { name: 'Вибрати файли' }).click()]); await ch.setFiles(files); await q.getByText(/завантажено/i).first().waitFor(); for (let i = 0; i < 40 && (await s.album()).counts.photographer < 14; i++) await q.waitForTimeout(700)
    ok((await s.album()).counts.photographer === 14, 'choosing the same files adds only what was missing'); await q.reload(); await q.waitForTimeout(1200); ok(!(await q.getByText('Завантаження перервалось').count()) && !bad.length, `afterwards nothing is left to remind of ${bad}`)
    // The browser's own folder handle: one press and no picker.
    const extra = [...(await variant(450, { edge: 1500 }))]
    await q.evaluate(async ({ id, extra }) => {
      const root = await navigator.storage.getDirectory(), dir = await root.getDirectoryHandle('Зйомка', { create: true }), f = await dir.getFileHandle('NEW.jpg', { create: true }), w = await f.createWritable(); await w.write(new Uint8Array(extra)); await w.close()
      const db = await new Promise((ok) => { const r = window.indexedDB.open('studio-uploads', 1); r.onsuccess = () => ok(r.result) }), tx = db.transaction(['runs', 'roots'], 'readwrite'); tx.objectStore('runs').put({ album: id, total: 1, done: 0, at: Date.now() }); tx.objectStore('roots').put([dir], id); await new Promise((ok) => { tx.oncomplete = ok }); db.close()
    }, { id: s.id, extra })
    await q.reload(); await q.getByRole('button', { name: 'Продовжити' }).click(); for (let i = 0; i < 30 && (await s.album()).counts.photographer < 15; i++) await q.waitForTimeout(700); ok((await s.album()).counts.photographer === 15, 'where the browser keeps the folder, one press continues'); await c.close()
  },
  async lightroom() {
    const s = await studio(), { c, p, bad } = await login(s); await c.grantPermissions(['clipboard-read', 'clipboard-write']); await p.goto(`${WEB}/uk/studio/settings#lightroom`)
    const [zip] = await Promise.all([p.waitForEvent('download'), p.getByRole('link', { name: 'Завантажити плагін' }).click()]); ok(zip.suggestedFilename() === 'novalbum-lightroom.zip', 'the plug-in downloads')
    await p.getByRole('button', { name: 'Створити ключ' }).click(); await p.getByRole('button', { name: 'Копіювати ключ' }).click(); await p.getByText('Ключ скопійовано').waitFor(); const key = await p.evaluate(() => navigator.clipboard.readText()), call = () => fetch(`${WEB}/api/lightroom`, { headers: { authorization: `Bearer ${key}` } })
    ok((await call()).status === 200, 'the copied key works'); await p.locator('#lightroom').scrollIntoViewIfNeeded(); await seen(p, 'lightroom'); await p.reload(); await p.getByText('востаннє').waitFor(); ok(!(await p.getByLabel('Ваш ключ').count()), 'the key is shown once')
    await p.setViewportSize({ width: 360, height: 780 }); await p.locator('#lightroom').scrollIntoViewIfNeeded(); await shot(p, 'lightroom-360'); ok(await p.evaluate(() => document.documentElement.scrollWidth <= 360), 'fits 360')
    const off = p.locator('#lightroom li', { hasText: 'Ключ від' }).getByRole('button'); await off.click(); await off.click(); await p.getByText('Ключ від').waitFor({ state: 'detached' }); ok((await call()).status === 401 && !bad.length, `a disconnected key stops at once ${bad}`)
  },
  async limit() {
    const s = await studio(), a = await s.album(); await s.me('PUT', s.base, { videoSeconds: 90 }); const { p, bad } = await phone()
    await p.goto(a.link); await p.getByRole('button', { name: 'Додати фото' }).first().tap(); await p.getByText(/до 90/).waitFor(); await p.waitForTimeout(500); await seen(p, 'limit'); ok(await p.getByText('Можна додати ще 300 файлів').isVisible() && !bad.length, `length and number of files are said in advance ${bad}`)
    await p.route('**/uploads', (r) => new Promise(() => r)); await p.getByTestId('gallery').setInputFiles(Array.from({ length: 303 }, (_, i) => ({ name: `${i}.jpg`, mimeType: 'image/jpeg', buffer: Buffer.from(`x${i}`) }))); await p.getByRole('dialog', { name: 'Як вас підписати?' }).getByLabel('Ім’я', { exact: true }).fill('Оля'); await p.getByRole('dialog', { name: 'Як вас підписати?' }).getByRole('button', { name: 'Готово' }).tap(); await p.getByText('Додаємо перші 300').waitFor(); await shot(p, 'limit-cut'); ok(await p.getByText(/300/).count() > 1, 'more than allowed: the first 300 go, the guest is told')
  },
}
let failed = 0
await Promise.all(Object.entries(steps).filter(([n]) => !only || n === only).map(async ([n, f]) => { try { await f(); console.log(`${n} passed`) } catch (e) { failed++; console.log(`${n} FAILED: ${String(e).slice(0, 700)}`) } }))
await browser.close(); process.exit(failed ? 1 : 0)
