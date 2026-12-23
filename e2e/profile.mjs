/** Public page of a studio: setup by hand and by keyboard, preview, publication, the page in three widths and both themes, enquiry, removal. */
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { SOURCES } from '../scripts/lib.mjs'
import { chromium, devices, DIR, looker, ok, studio, watch, WEB } from './kit.mjs'

const { shot, seen } = looker('profile'), slug = `olena-hai-${Date.now() % 1e6}`; mkdirSync(join(DIR, 'shots'), { recursive: true })
const s = await studio(), names = ['cover', 'field', 'rings', 'dress', 'bouquet', 'groom', 'hands', 'manor', 'dance', 'table', 'veil', 'kiss', 'arch', 'cake', 'candles', 'walk']
await s.confirm()
const files = names.flatMap((n) => { try { return [[`${n}.jpg`, readFileSync(join(SOURCES, `${n}.jpg`))]] } catch { return [] } })
await Promise.all(files.map(([n, b]) => s.add(n, b, 'image/jpeg'))); const album = await s.settle()
await s.me('PUT', '/studio/brand', { studioName: 'Олена Гай', about: 'Знімаю весілля й родини у Львові та Карпатах. Люблю світло після дощу й людей, які забувають про камеру.', linkUrl: 'https://example.com/olena', fontPair: 'journal', theme: 'light', leadMode: 'FORM' })

const browser = await chromium.launch(), ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'uk-UA' }); await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: WEB })
await ctx.addCookies([...s.me.jar].map(([name, value]) => ({ name, value, url: WEB })))
const page = await ctx.newPage(), bad = watch(page), wide = async (p) => (await p.evaluate(() => document.documentElement.scrollWidth - globalThis.innerWidth)) <= 0
await page.goto(`${WEB}/uk/studio`); await page.getByRole('link', { name: 'Профіль', exact: true }).click(); await page.getByRole('heading', { name: 'Профіль', level: 1 }).waitFor(); await seen(page, '1-empty')
ok(['olena-hai', ''].includes(await page.getByLabel('Адреса сторінки').inputValue()), 'an address made of the name is suggested')
ok(await page.getByRole('switch', { name: /Відкрити сторінку/ }).isDisabled(), 'the page is off and cannot be opened without photos')
await page.getByRole('button', { name: 'Вибрати фото' }).click(); await page.locator('.gt').first().waitFor(); await page.waitForTimeout(500); await seen(page, '2-picker')
await page.locator('.gt .hit').first().click(); await page.locator('.gt .hit').last().click({ modifiers: ['Shift'] }); await page.getByText(`${files.length} з 40`).waitFor(); await page.getByRole('button', { name: 'Готово' }).click()
const order = () => page.locator('.pf-order li img').evaluateAll((l) => l.map((x) => x.alt)), first = await order(); ok(first.length === files.length, `${first.length} photos chosen`)
await page.locator('.pf-order li').nth(1).locator('.p').focus(); await page.keyboard.press('Enter'); await page.waitForTimeout(150); const second = await order(); ok(second[0] === first[1] && second[1] === first[0] && (await page.evaluate(() => document.activeElement?.closest('li')?.querySelector('img')?.alt)) === first[1], 'the keyboard moves a photo and keeps the focus on it')
await page.locator('.pf-order li').nth(3).dragTo(page.locator('.pf-order li').nth(0)); ok((await order())[0] === second[3], 'the mouse drags a photo to the front')
// The landscape cover goes first for the pictures.
for (let i = (await order()).findIndex((x) => x.includes('cover')); i > 0; i--) await page.locator('.pf-order li').nth(i).locator('.p').click()

const field = page.getByLabel('Адреса сторінки'), save = page.getByRole('button', { name: 'Зберегти' }), on = page.getByRole('switch', { name: /Відкрити сторінку/ })
await field.fill('admin'); await save.click(); await page.getByText('Цю адресу ми тримаємо для себе').waitFor(); await field.fill('Олена Гай'); await save.click(); await page.getByText('Лише латинські літери').waitFor(); ok(true, 'reserved and wrong addresses are explained next to the field')
await field.fill(slug); await page.getByLabel('Місто').fill('Львів'); await save.click(); await page.getByText('Збережено').waitFor()
{ const [p] = await Promise.all([ctx.waitForEvent('page'), page.getByRole('link', { name: 'Попередній перегляд' }).click()]); await p.getByText('Цю сторінку бачите лише ви').waitFor(); ok(await p.locator('meta[name=robots][content*=noindex]').count(), 'the draft opens for its owner, not for search'); await shot(p, '3-preview'); await p.close() }
const out = await browser.newContext({ ...devices['Pixel 7'], locale: 'en-US' }), g = await out.newPage(), badGuest = watch(g)
for (const x of ['preview', slug]) { const r = await g.goto(`${WEB}/s/${x}`); ok(r.status() === 404, `/s/${x} is closed to others`) } await g.waitForTimeout(300); await shot(g, '4-closed')
await on.click(); await save.click(); await page.getByRole('alert').getByText(/Підтвердьте, що люди/).waitFor(); ok(true, 'opening asks for the consent of the people pictured')
await page.getByRole('checkbox', { name: /Люди на цих фото/ }).check(); await save.click(); await page.getByText('Сторінка відкрита').waitFor(); await page.waitForTimeout(600); await seen(page, '5-open')
await page.getByRole('button', { name: 'Копіювати посилання' }).click(); const url = await page.evaluate(() => navigator.clipboard.readText()); ok(url === `${WEB}/s/${slug}`, `link ${url}`)

const r = await g.goto(url), html = await r.text(); ok(r.status() === 200, 'the page is open'); ok((await g.locator('html').getAttribute('lang')) === 'uk', 'in the language of the studio, whatever the visitor speaks')
const meta = async (q, a = 'content') => g.locator(q).first().getAttribute(a)
ok((await g.title()).includes('Олена Гай') && (await g.title()).includes('Львів') && (await meta('link[rel=canonical]', 'href')) === url && /^index/.test(await meta('meta[name=robots]')), `title "${await g.title()}", canonical, index`)
ok(/\/p\/[\w-]{24}\/g\.jpg$/.test(await meta('meta[property="og:image"]')) && (await fetch(await meta('meta[property="og:image"]'))).status === 200, 'Open Graph photo loads')
const ld = JSON.parse(await g.locator('script[type="application/ld+json"]').textContent()); ok(ld['@type'] === 'ProfessionalService' && ld.address.addressLocality === 'Львів' && !('aggregateRating' in ld) && !('telephone' in ld), 'structured data holds only what was filled in')
const keys = new Set([...html.matchAll(/\/profile-media\/([^/"\\ ]+)\/|\/media\/([^/"\\ ]+)\//g)].map((m) => m[1] ?? m[2])); ok([...keys].every((k) => k === 'p'), 'every picture address is the profile’s own')
for (const x of [album.token, s.id, 'Леся', 'Максим', s.email].filter(Boolean)) ok(!html.includes(x), 'no trace of the album in the HTML')
ok((html.match(/<img /g) ?? []).length >= files.length, 'all photos are in the HTML')
for (const [w, h] of [[360, 740], [768, 1024], [1440, 900]]) {
  const p = await (await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: w < 700 ? 2 : 1, reducedMotion: 'reduce', locale: 'uk-UA' })).newPage(), wrong = watch(p); await p.goto(url); await p.waitForLoadState('networkidle')
  for (let y = 0; y < 6000; y += 600) { await p.evaluate((t) => globalThis.scrollTo(0, t), y); await p.waitForTimeout(80) } await p.evaluate(() => globalThis.scrollTo(0, 0)); await p.waitForTimeout(300)
  ok(await wide(p), `${w}: nothing sticks out`); await seen(p, `6-page-${w}`); await p.screenshot({ path: join(DIR, 'shots', `profile-6-page-${w}-full.png`), fullPage: true })
  await p.locator('.pf-rows .tile').nth(1).click(); await p.locator('dialog.lb').waitFor(); await p.waitForTimeout(700); ok((await p.locator('.lb-n').innerText()).startsWith('3 '), `${w}: the lightbox opens on the photo`); await seen(p, `7-lightbox-${w}`)
  await p.keyboard.press('ArrowRight'); await p.waitForTimeout(500); ok((await p.locator('.lb-n').innerText()).startsWith('4 '), `${w}: arrow keys work`); await p.keyboard.press('Escape'); await p.waitForTimeout(400); ok(!(await p.locator('dialog.lb').count()), `${w}: Esc closes it`)
  await p.getByRole('button', { name: 'Замовити зйомку' }).first().click(); await p.getByRole('dialog').waitFor(); await p.waitForTimeout(500); await seen(p, `8-enquiry-${w}`); ok(!wrong.length, `${w}: no errors (${wrong})`); await p.context().close()
}
await g.getByRole('button', { name: 'Замовити зйомку' }).first().tap(); await g.getByLabel('Ім’я').fill('Марта'); await g.getByLabel('Телефон або e-mail').fill('marta@example.com'); await g.getByLabel('Повідомлення').fill('Червень, 60 гостей'); await g.getByLabel(/Погоджуюсь передати/).check(); await g.getByRole('button', { name: /Надіслати/ }).tap(); await g.getByRole('dialog').waitFor({ state: 'hidden' })
await page.getByRole('link', { name: /Заявки/ }).click(); await page.getByRole('heading', { name: 'Марта' }).waitFor(); ok(await page.getByText(/зі сторінки профілю/).count(), 'the enquiry says where it came from'); await shot(page, '9-leads')

const a = await out.newPage(); await a.goto(`${WEB}/a/${album.token ?? (await s.album()).token}`); await a.locator('.tile').first().waitFor(); const link = a.locator(`a[href="/s/${slug}"]`).first(); ok((await link.getAttribute('href')) === `/s/${slug}`, 'the album leads to the page'); await link.scrollIntoViewIfNeeded(); await a.waitForTimeout(400); await shot(a, '10-album')
await page.goto(`${WEB}/uk/studio/profile`); for (const w of [360, 768]) { await page.setViewportSize({ width: w, height: 800 }); await page.waitForTimeout(300); ok(await wide(page), `studio ${w}: nothing sticks out`); await seen(page, `11-studio-${w}`); await page.screenshot({ path: join(DIR, 'shots', `profile-11-studio-${w}-full.png`), fullPage: true }) }
await page.setViewportSize({ width: 1440, height: 900 }); const old = await meta('meta[property="og:image"]'); await page.getByRole('switch', { name: /Відкрити сторінку/ }).click(); await save.click(); await page.getByText('Збережено').waitFor()
ok((await g.goto(url)).status() === 404 && (await fetch(old)).status !== 200, 'turned off: the page and its pictures are gone')
ok(!bad.length && !badGuest.filter((x) => !/404/.test(x)).length, `no errors in the console (${[...bad, ...badGuest]})`)
await browser.close(); console.log(`shots: ${join(DIR, 'shots')}`)
