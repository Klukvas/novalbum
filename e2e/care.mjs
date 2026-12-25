/** The quiet parts of an album: entry code, review before publishing, reports, "do not process my face", slideshow, keyboard, contrast, account deletion. */
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { variant } from '../scripts/synthetic.mjs'
import { chromium, devices, DIR, ok, person, studio, watch, WEB } from './kit.mjs'

const browser = await chromium.launch(), only = process.argv[2]
const phone = async () => { const c = await browser.newContext({ ...devices['Pixel 7'], locale: 'uk-UA' }), p = await c.newPage(); return { p, bad: watch(p) } }
const login = async (email, password = 'e2e-password-1') => { const c = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'uk-UA' }), p = await c.newPage(); await p.goto(`${WEB}/uk/login`); await p.getByLabel('E-mail').fill(email); await p.getByLabel('Пароль').fill(password); await p.getByRole('button', { name: 'Увійти' }).click(); await p.waitForURL(/studio/); return p }
const shot = (p, n) => p.screenshot({ path: join(DIR, 'shots', `care-${n}.png`) })
const steps = {
  async pin() {
    const s = await studio(), a = await s.album(); await s.me('PUT', `${s.base}/pin`, { pin: '4821' }); const { p, bad } = await phone()
    await p.goto(a.link); const code = p.getByLabel('Код альбому'); await shot(p, 'pin')
    await code.fill('1111'); await p.getByRole('button', { name: 'Відкрити альбом' }).tap(); await p.getByText('Код не підійшов').first().waitFor(); ok(!(await p.getByRole('tablist').count()), 'a wrong code does not open the album')
    await code.fill('4821'); await p.getByRole('button', { name: 'Відкрити альбом' }).tap(); await p.getByRole('tablist').waitFor(); ok(!bad.length, `the right code opens it ${bad}`)
  },
  async review() {
    const s = await studio(), a = await s.album(); await s.me('PUT', s.base, { premoderate: true }); const { p } = await phone(), other = await phone()
    await p.goto(a.link); await p.getByRole('button', { name: 'Додати фото' }).first().tap(); await p.getByTestId('gallery').setInputFiles({ name: 'a.jpg', mimeType: 'image/jpeg', buffer: await variant(901, { edge: 1600 }) }); await p.getByRole('dialog', { name: 'Як вас підписати?' }).getByRole('button', { name: 'Готово' }).tap()
    await s.settle(); for (let i = 0; i < 20 && (await s.me('GET', `${s.base}/photos?filter=pending`)).length < 1; i++) await p.waitForTimeout(500)
    await other.p.goto(a.link); await other.p.getByRole('tab', { name: 'Гості' }).tap(); await other.p.getByText('Станьте першим').waitFor(); ok(true, 'other guests do not see a photo that waits for review')
    const o = await login(s.email); await o.goto(`${WEB}/uk/studio/albums/${s.id}?tab=pending`); await o.locator('.gt').first().waitFor(); await shot(o, 'review')
    const [ph] = (await s.me('GET', `${s.base}/photos?filter=pending`)); await s.me('POST', `${s.base}/moderate`, { target: 'PHOTO', ids: [ph.id], action: 'APPROVE' })
    await other.p.locator('.tile').first().waitFor({ timeout: 40_000 }); ok(true, 'after approval it appears without a reload')
    await other.p.locator('.tile').first().tap(); await other.p.getByRole('button', { name: 'Інші дії' }).or(other.p.locator('.side .icon').last()).first().tap(); await other.p.getByRole('dialog').getByRole('button', { name: 'Поскаржитися' }).tap()
    await other.p.getByText('Тут я, і я проти публікації').tap(); await other.p.getByRole('button', { name: 'Надіслати скаргу' }).tap(); const stay = other.p.getByRole('dialog', { name: 'Як вас підписати?' }).getByRole('button', { name: 'Готово' }); await Promise.race([stay.waitFor().then(() => stay.tap()).catch(() => {}), other.p.getByText('Дякуємо, фотограф це перегляне').waitFor()])
    await other.p.getByText('Дякуємо, фотограф це перегляне').waitFor(); await o.goto(`${WEB}/uk/studio/albums/${s.id}?tab=reports`); await o.getByRole('button', { name: 'Залишити в альбомі' }).first().waitFor(); await shot(o, 'report'); ok(!other.bad.length, `a report reaches the photographer ${other.bad}`)
  },
  async hide() {
    const s = await studio({ faces: true }), a = await s.album(); for (let i = 0; i < 2; i++) await s.add(`p${i}.jpg`, await person(i + 1)); await s.add('other.jpg', await variant(3, { edge: 1500 })); await s.settle(); await new Promise((r) => setTimeout(r, 4000))
    const { p, bad } = await phone(); await p.goto(a.link); await p.locator('.tile').nth(2).waitFor(); await p.getByRole('button', { name: 'Не обробляти моє обличчя' }).tap()
    await p.getByLabel(/Погоджуюсь: моє обличчя/).check(); await p.getByTestId('selfie').setInputFiles({ name: 's.jpg', mimeType: 'image/jpeg', buffer: await person(4) }); await p.getByText(/Приховано/).first().waitFor(); await shot(p, 'hide')
    const fresh = await phone(); await fresh.p.goto(a.link); await fresh.p.locator('.tile').first().waitFor(); ok((await fresh.p.locator('.tile').count()) === 1, 'both photos of the person are hidden for everyone')
    await s.add('p5.jpg', await person(5)); await s.settle(); await new Promise((r) => setTimeout(r, 5000)); await fresh.p.reload(); await fresh.p.locator('.tile').first().waitFor(); await fresh.p.waitForTimeout(800); ok((await fresh.p.locator('.tile').count()) === 1 && !bad.length, `a new photo of the same person stays hidden ${bad}`)
  },
  async live() {
    const s = await studio(), a = await s.album(); await s.add('a.jpg', await variant(5, { edge: 1800 })); await s.settle(); const p = await (await browser.newContext({ viewport: { width: 1920, height: 1080 }, locale: 'uk-UA' })).newPage(), bad = watch(p)
    await p.goto(a.live); await p.locator('.frame img').first().waitFor(); const src = await p.locator('.frame img').first().getAttribute('src'); await s.add('b.jpg', await variant(8, { edge: 1800 }))
    await p.waitForFunction((x) => [...document.querySelectorAll('.frame:not(.out) img')].some((i) => !i.src.endsWith(x)), src, { timeout: 45_000 }); const box = await p.evaluate(() => { const i = document.querySelector('.frame:not(.out) img'), r = i.getBoundingClientRect(); return Math.abs(r.width / r.height - i.naturalWidth / i.naturalHeight) }); await p.waitForTimeout(1300); await shot(p, 'live')
    ok(box < 0.02, 'a new photo joins the running slideshow, nothing is cropped'); await p.keyboard.press('Tab'); ok(!bad.length, `no browser errors ${bad}`)
  },
  async access() {
    const { default: Axe } = await import(createRequire(import.meta.url).resolve('@axe-core/playwright')).catch(() => ({})), demo = JSON.parse((await import('node:fs')).readFileSync('/tmp/qr-album-demo.json')), bad = []
    const scan = async (p, n) => { const r = await new Axe({ page: p }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze(); r.violations.forEach((v) => bad.push(`${n}: ${v.id} ×${v.nodes.length} ${v.nodes[0].target} ${v.nodes[0].failureSummary?.split('\n')[1] ?? ''}`)) }
    for (const theme of ['light', 'dark']) { const c = await browser.newContext({ ...devices['Pixel 7'], locale: 'uk-UA', reducedMotion: 'reduce' }), p = await c.newPage(); await p.goto(demo.link); await p.evaluate((t) => { document.documentElement.dataset.theme = t }, theme); await p.locator('.tile').first().waitFor(); await p.waitForTimeout(400); await scan(p, `album ${theme}`); await p.locator('.tile').first().tap(); await p.locator('.lb').waitFor(); await p.waitForTimeout(600); await scan(p, `photo ${theme}`); if (theme === 'light') { await p.goto(`${WEB}/uk`); await p.waitForTimeout(400); await scan(p, 'landing') } }
    const o = await login(demo.email, demo.password)
    for (const u of ['', '/new', '/brand', '/billing', '/settings', '/leads', '/report', `/albums/${demo.albumId}`, `/albums/${demo.albumId}?tab=settings`]) { await o.goto(`${WEB}/uk/studio${u}`); await o.waitForTimeout(700); await scan(o, `studio${u.replace(demo.albumId, 'id')}`) }
    for (const theme of ['light', 'dark']) { const { p } = await phone(); await p.goto(demo.link); await p.evaluate((t) => { document.documentElement.dataset.theme = t }, theme); await p.getByRole('button', { name: 'Поділитися альбомом' }).first().tap(); await p.waitForTimeout(600); await scan(p, `share ${theme}`); await p.getByRole('button', { name: 'Картка для сторис' }).tap(); await p.locator('.story img').waitFor(); await p.waitForTimeout(500); await scan(p, `story ${theme}`) }
    bad.forEach((b) => console.log('  ', b)); ok(!bad.length, 'axe finds no WCAG 2.2 AA violations')
    const k = await (await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'uk-UA' })).newPage(); await k.goto(demo.link); await k.locator('.tile').nth(2).waitFor(); await k.locator('.tile').nth(2).focus(); const id = await k.evaluate(() => document.activeElement.dataset.id); await k.keyboard.press('Enter'); await k.locator('.lb').waitFor(); await k.waitForTimeout(500); await k.keyboard.press('ArrowRight'); await k.waitForTimeout(500); await k.keyboard.press('ArrowLeft'); await k.waitForTimeout(500); await k.keyboard.press('Escape'); await k.locator('.lb').waitFor({ state: 'detached' }); await k.waitForTimeout(300)
    ok((await k.evaluate(() => document.activeElement.dataset.id)) === id, 'keyboard: open, next, back, Escape; focus returns to the photo')
  },
  async account() {
    const s = await studio(), a = await s.album(), o = await login(s.email); await o.goto(`${WEB}/uk/studio/settings`); await o.getByLabel('Пароль для підтвердження').fill('e2e-password-1'); await shot(o, 'delete'); await o.getByRole('button', { name: 'Видалити акаунт' }).click()
    await o.waitForTimeout(1500); const p2 = /studio/.test(o.url()) ? o : await login(s.email); await p2.goto(`${WEB}/uk/studio`); await p2.getByRole('button', { name: 'Скасувати видалення' }).first().waitFor(); await shot(p2, 'deleting'); const { p } = await phone(), r = await p.goto(a.link); console.log('      album while the account is being deleted:', r.status())
    await p2.getByRole('button', { name: 'Скасувати видалення' }).first().click(); await p2.waitForTimeout(1200); ok((await p.goto(a.link)).status() === 200 && !(await p2.getByRole('button', { name: 'Скасувати видалення' }).count()), 'deletion can be taken back')
  },
}
let failed = 0
await Promise.all(Object.entries(steps).filter(([n]) => !only || n === only).map(async ([n, f]) => { try { await f(); console.log(`${n} passed`) } catch (e) { failed++; console.log(`${n} FAILED: ${String(e).slice(0, 420)}`) } }))
await browser.close(); process.exit(failed ? 1 : 0)
