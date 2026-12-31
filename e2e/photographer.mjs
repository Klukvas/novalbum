/** Photographer path in the browser: sign up in the window, the calm start, one form to the QR card, plan, uploads, enquiry, couple's picks, archive. */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { variant } from '../scripts/synthetic.mjs'
import { chromium, devices, DIR, ok, watch, WEB } from './kit.mjs'

const browser = await chromium.launch(), ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'uk-UA', acceptDownloads: true }), page = await ctx.newPage(), bad = watch(page), t0 = Date.now()
await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: WEB })
const shot = (n) => page.screenshot({ path: join(DIR, 'shots', `studio-${n}.png`) }), files = []
for (let i = 0; i < 24; i++) { const f = join(DIR, `DSC_${String(i + 1).padStart(4, '0')}.jpg`); writeFileSync(f, await variant(7000 + i, { edge: 2600 })); files.push(f) }

await page.goto(`${WEB}/uk`); await page.getByRole('link', { name: 'Створити альбом' }).first().click()
// Sign-up opens in a window over the landing: one question first, then the form; the studio opens calmly, without steps.
const win = page.getByRole('dialog'); await win.getByRole('radio', { name: 'Я фотограф' }).check()
await win.getByLabel('Ваше ім’я або студія').fill('Студія Верес'); await win.getByLabel('E-mail').fill(`studio-${Date.now()}@example.com`); await win.getByLabel('Пароль').fill('e2e-password-1'); await shot('0-window'); await win.getByRole('button', { name: 'Створити акаунт' }).click()
await page.waitForURL(/\/uk\/studio$/); await page.getByText('Додайте логотип, його побачать гості').waitFor(); await shot('1-start'); await page.getByRole('main').getByRole('link', { name: 'Створити альбом' }).click()
await page.getByLabel('Перше ім’я або назва події').fill('Соломія'); await page.getByLabel('Друге ім’я').fill('Данило'); await page.getByLabel('Дата').fill('2026-09-14'); await shot('2-event'); await page.getByRole('button', { name: 'Створити альбом' }).click()
await page.getByRole('heading', { name: 'QR готовий' }).waitFor(); await page.waitForTimeout(600); await shot('3-qr')
await page.getByRole('button', { name: 'Картки для друку' }).click(); const [pdf] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Завантажити PDF' }).click()]); await pdf.saveAs(join(DIR, 'card.pdf')); await page.keyboard.press('Escape')
await page.getByRole('button', { name: 'Копіювати посилання' }).click(); const link = await page.evaluate(() => navigator.clipboard.readText())
ok(/\/a\/[\w-]{16}$/.test(link) && Date.now() - t0 < 300_000, `sign-up to QR card in ${Math.round((Date.now() - t0) / 1000)} s of clicking`)
await page.getByRole('button', { name: 'Відкрити альбом' }).click(); await page.getByRole('button', { name: 'Завантажити фото' }).first().waitFor()
await page.getByTestId('files').setInputFiles(files); await page.getByTestId('upbar').getByText(/Завантажено 2[34] файл/).waitFor({ timeout: 60_000 })
await page.waitForFunction(() => [...document.querySelectorAll('.gt img')].length >= 15, null, { timeout: 60_000 }); await page.waitForTimeout(4500); await shot('4-album'); ok(await page.getByRole('tab', { name: /Фотограф 24/ }).count(), '24 files uploaded')

await page.getByRole('link', { name: 'Підписка' }).click(); await page.getByRole('button', { name: 'Вибрати Pro' }).click(); await page.getByRole('button', { name: 'Оплатити' }).click(); await page.getByText(/Тариф Pro/).first().waitFor({ timeout: 20_000 }); await shot('5-plan'); ok(true, 'plan changes to Pro after the signed webhook')

const guest = await browser.newContext({ ...devices['Pixel 7'], locale: 'uk-UA' }), g = await guest.newPage(); await g.goto(link)
await g.getByRole('button', { name: 'Меню альбому' }).tap(); await g.getByRole('dialog', { name: 'Меню альбому' }).getByRole('button', { name: 'Замовити зйомку' }).tap(); await g.getByLabel('Ім’я').fill('Марта'); await g.getByLabel('Телефон або e-mail').fill('+380 67 000 00 00'); await g.getByLabel('Повідомлення').fill('Львів, 60 гостей'); await g.getByLabel(/Погоджуюсь передати/).check(); await g.getByRole('button', { name: 'Надіслати заявку' }).tap(); await g.getByText(/Заявку надіслано/).waitFor()
await page.getByRole('link', { name: /Заявки/ }).click(); await page.getByRole('heading', { name: 'Марта' }).waitFor(); await page.getByLabel('Стан заявки').selectOption('IN_PROGRESS'); await page.waitForTimeout(400); await shot('6-leads'); ok(true, 'the enquiry arrives and can be moved')
await page.getByLabel('Стан заявки').selectOption('WON'); await page.getByLabel('Сума').fill('25 000'); await page.getByLabel('Сума').blur(); await page.getByText('Збережено').waitFor(); await page.getByRole('link', { name: 'Звіт' }).click(); await page.getByText(/Договорів на/).waitFor(); await page.waitForTimeout(400); await shot('6-report')
ok(/25\s000/.test(await page.getByText(/Договорів на/).innerText()) && /Соломія і Данило/.test(await page.locator('.rep tbody').innerText()), 'the contract reaches the report with its sum')
await page.goto(`${WEB}/uk/studio/billing`); await page.locator('.refer').getByRole('button', { name: 'Копіювати посилання' }).click(); await page.waitForTimeout(200)
{ const f = await (await browser.newContext({ locale: 'uk-UA' })).newPage(); await f.goto(await page.evaluate(() => navigator.clipboard.readText())); await f.getByText('Вас запрошує Студія Верес').waitFor(); await f.getByLabel('Ваше ім’я або студія').fill('Колега'); await f.getByLabel('E-mail').fill(`friend-${Date.now()}@example.com`); await f.getByLabel('Пароль').fill('e2e-password-1'); await f.getByRole('button', { name: 'Створити акаунт' }).click(); await f.waitForURL(/\/studio$/); await page.reload(); await page.getByText('Зареєструвалися: 1. Оплатили: 0.').waitFor(); ok(true, 'an invited colleague signs up and is counted') }

await page.goto(`${WEB}/uk/studio`); await page.getByRole('link', { name: /Соломія і Данило/ }).first().click(); await page.getByRole('button', { name: 'Запросити пару' }).first().click(); await page.getByRole('dialog').getByRole('button', { name: 'Копіювати посилання' }).click(); await page.waitForTimeout(300)
const invite = await page.evaluate(() => navigator.clipboard.readText()), couple = await browser.newContext({ ...devices['iPhone 15'], defaultBrowserType: undefined, locale: 'uk-UA' }), c = await couple.newPage()
await c.goto(invite); await c.getByRole('button', { name: 'Відкрити альбом' }).tap(); await c.locator('.tile').first().waitFor(); await c.locator('.tile').first().tap(); await c.getByRole('button', { name: 'У вибір' }).tap(); await c.getByLabel('Побажання до кадру').fill('Для друку'); await c.getByLabel('Побажання до кадру').blur(); await c.waitForTimeout(400); await c.screenshot({ path: join(DIR, 'shots', 'couple-1-pick.png') })
await c.getByRole('button', { name: 'Наступне фото' }).or(c.locator('.stage')).first().evaluate((el) => el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))); await c.waitForTimeout(600); await c.getByRole('button', { name: 'У вибір' }).tap(); await c.waitForTimeout(400)
await c.goBack(); await c.getByRole('tab', { name: 'Вибір' }).tap(); await c.getByRole('button', { name: 'Надіслати фотографу' }).tap(); await c.getByRole('button', { name: /Надіслати\?/ }).tap(); await c.getByText('Вибір надіслано фотографу').first().waitFor(); await c.waitForTimeout(400); await c.screenshot({ path: join(DIR, 'shots', 'couple-2-sent.png') })
await page.reload(); await page.getByRole('tab', { name: /Вибір пари 2/ }).click(); await page.getByText('Для друку', { exact: true }).waitFor(); await page.waitForTimeout(500); await shot('7-selection')
const [txt] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Список для Lightroom' }).click()]); const list = (await import('node:fs')).readFileSync(await txt.path(), 'utf8'); ok(/^DSC_\d{4}, DSC_\d{4}$/.test(list), `Lightroom list: ${list}`)

await page.getByRole('tab', { name: 'Налаштування' }).click(); const [zip] = await Promise.all([ctx.waitForEvent('page'), page.getByRole('button', { name: 'Завантажити оригінали архівом' }).click()]); await zip.getByRole('heading', { name: 'Архів готовий' }).waitFor({ timeout: 40_000 }); ok(true, 'archive of originals is ready')
ok(!bad.length, `no browser errors ${bad.join(' | ')}`); await browser.close(); console.log('photographer path passed')
