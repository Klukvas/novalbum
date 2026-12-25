/** Guest path on an emulated phone over 4G: open, upload, react, comment, reply, find yourself, download. */
import { chromium, devices, DIR, ok, person, phoneFiles, studio, throttle, watch } from './kit.mjs'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/** Ready-made guest names as the album shows them in Ukrainian. */
const NICKNAMES = Object.values(JSON.parse(readFileSync(join(import.meta.dirname, '../apps/web/messages/uk.json'), 'utf8')).guest.nick)

const only = process.argv[2]
const s = await studio({ faces: true })
await s.add('IMG_0001.jpg', await person(0)); await s.add('IMG_0002.jpg', await person(2)); await s.add('IMG_0003.jpg', await person(3, 'groom'))
const { link } = await s.settle(), browser = await chromium.launch()

for (const [label, device] of [['android', devices['Pixel 7']], ['iphone', devices['iPhone 15']]]) {
  if (only && only !== label) continue
  console.log(label)
  const { defaultBrowserType: _, ...d } = device, ctx = await browser.newContext({ ...d, locale: 'uk-UA' }), page = await ctx.newPage(), bad = watch(page)
  // The system share window cannot be driven, so the test only records what the page hands to it.
  await page.addInitScript(() => { navigator.canShare = () => true; navigator.share = async (d) => { window.shared = d } })
  await throttle(page)
  const shot = (n) => page.screenshot({ path: join(DIR, 'shots', `${label}-${n}.png`) }), files = await phoneFiles(10)
  await page.goto(link); await page.getByRole('heading', { level: 1 }).waitFor()
  ok(!(await page.locator('dialog[open]').count()), 'album opens without a dialog or sign-in')
  await page.getByRole('button', { name: 'Додати фото' }).first().tap(); await page.waitForTimeout(400); await shot('1-pick')
  await page.getByTestId('gallery').setInputFiles(files)
  const step = page.getByRole('dialog', { name: 'Як вас підписати?' }), field = step.getByLabel('Ім’я', { exact: true }); await field.waitFor()
  const first = await field.inputValue(); ok(NICKNAMES.includes(first), `the name field comes filled with a ready-made name (${first})`)
  await step.getByRole('button', { name: 'Інше ім’я' }).tap(); const second = await field.inputValue(); ok(second !== first && NICKNAMES.includes(second), `"another name" picks a different one (${second})`)
  const done = step.getByRole('button', { name: 'Готово' }); ok(await done.isEnabled(), 'Done works without typing'); await shot('2-name'); await done.tap()
  await page.locator('.up-cell').first().waitFor(); await page.waitForTimeout(1200); await shot('3-uploading')
  await page.getByRole('heading', { name: 'Готово' }).waitFor({ timeout: 90_000 }); await shot('4-uploaded')
  ok((await page.locator('.up .msg').count()) === 0, `${files.length} files uploaded without errors, HEIC and MOV included`)
  await page.getByRole('button', { name: 'До альбому' }).tap()
  await s.settle(); await page.getByRole('tab', { name: 'Гості' }).tap()
  await page.waitForFunction((n) => document.querySelectorAll('.tile').length >= n, 3); await page.waitForTimeout(700); await shot('5-guests')
  const mine = await page.evaluate(async (u) => (await (await fetch(u)).json()).items, `/api/g/${link.split('/a/')[1]}/items?section=uploads`)
  ok(mine.length === files.length && mine.filter((i) => i.v).length === 1, `server kept all ${files.length}, one of them a video`)

  await page.getByRole('tab', { name: 'Фотограф' }).tap(); await page.locator('.tile').first().tap(); await page.locator('.lb').waitFor(); await page.waitForTimeout(600)
  await page.getByRole('button', { name: 'Додати в обране' }).or(page.getByRole('button', { name: 'В обране' })).tap()
  const text = `Яке світло, ${label}`
  await page.getByPlaceholder('Написати коментар').fill(text); await page.getByRole('button', { name: 'Надіслати', exact: true }).tap(); await page.getByText(text).waitFor()
  ok(!(await step.count()), 'the comment goes out without asking for a name again')
  await page.locator('.talk > div', { hasText: text }).getByRole('button', { name: 'Відповісти' }).first().tap()
  await page.getByPlaceholder('Написати коментар').fill('І люди чудові'); await page.getByRole('button', { name: 'Надіслати', exact: true }).tap(); await page.locator('.reply', { hasText: 'І люди чудові' }).last().waitFor(); await page.waitForTimeout(400); await shot('6-lightbox')
  ok(await page.getByRole('button', { name: 'Прибрати з обраного' }).getAttribute('aria-pressed') === 'true', 'heart, comment and reply are saved')
  await page.locator('.side').getByRole('button', { name: 'Поділитися' }).tap(); const to = page.getByRole('dialog', { name: 'Поділитися фото' }), href1 = async (n) => decodeURIComponent(await to.getByRole('link', { name: n }).getAttribute('href')); await page.waitForTimeout(400); await shot('6-share')
  const [tg, vb, wa] = [await href1('Telegram'), await href1('Viber'), await href1('WhatsApp')]; ok(tg.startsWith('https://t.me/share/url?url=') && vb.startsWith('viber://forward?text=') && wa.startsWith('https://wa.me/?text=') && [tg, vb, wa].every((h) => h.includes(`${link}?p=`)), 'Telegram, Viber and WhatsApp get the link to this photo')
  await to.getByRole('button', { name: 'Картка для сторис' }).tap(); const card = page.getByRole('dialog', { name: 'Картка для сторис' }); await card.locator('img').waitFor({ timeout: 20_000 }); await page.waitForTimeout(400); await shot('6-story'); await card.getByRole('button', { name: 'Надіслати' }).tap()
  const story = await page.waitForFunction(async () => { const [f] = window.shared?.files ?? []; if (!f) return; const b = await window.createImageBitmap(f); return { w: b.width, h: b.height, type: f.type, size: f.size } }).then((h) => h.jsonValue()); ok(story.w === 1080 && story.h === 1920 && story.type === 'image/jpeg' && story.size > 60_000, `the story card is a ${story.w}×${story.h} JPEG, ${Math.round(story.size / 1000)} KB`)
  await page.waitForTimeout(400); await page.goBack(); await page.waitForTimeout(500); ok(!(await page.locator('.lb').count()) && page.url().startsWith(link), 'Back closes the photo, not the album')

  await page.getByRole('tab', { name: 'Мої фото' }).tap(); await page.getByRole('button', { name: 'Знайти себе' }).tap()
  ok(!(await page.getByLabel(/Погоджуюсь на обробку/).isChecked()) && await page.getByRole('button', { name: 'Зробити селфі' }).isDisabled(), 'consent is not ticked in advance and the camera waits for it')
  await page.getByLabel(/Погоджуюсь на обробку/).check(); await shot('7-consent')
  await page.getByTestId('selfie').setInputFiles({ name: 'selfie.jpg', mimeType: 'image/jpeg', buffer: await person(1) })
  await page.locator('.big').waitFor({ timeout: 15_000 }); await page.waitForTimeout(500); await shot('8-found'); const n = (await page.locator('.big').innerText()).trim(); ok(n === '2', `the search finds exactly the two photos of this person (${n})`)

  await page.getByRole('button', { name: /Завантажити всі 2/ }).tap(); await page.getByRole('button', { name: 'Зібрати архів' }).tap()
  await page.getByRole('heading', { name: 'Архів готовий' }).waitFor({ timeout: 40_000 }); await shot('9-archive')
  const href = await page.locator('a.btn').getAttribute('href'), zip = Buffer.from(await (await fetch(href)).arrayBuffer())
  ok(zip.readUInt32LE(0) === 0x04034b50 && zip.length > 50_000, `the archive downloads (${Math.round(zip.length / 1000)} KB)`)
  await page.goto(link); await page.getByRole('tab', { name: 'Мої фото' }).tap()
  await page.getByRole('button', { name: 'Надіслати фото' }).tap(); await page.locator('.tile').first().tap(); await page.locator('.dock').getByRole('button', { name: 'Надіслати' }).tap(); const files2 = page.getByRole('dialog', { name: '1 фото' }).getByRole('button', { name: 'Надіслати' }); await files2.tap({ timeout: 20_000 })
  ok(await page.waitForFunction(() => window.shared?.files?.[0]?.name === 'photo-1.jpg' && window.shared.files.length === 1), 'a found photo goes to the messenger as a file')
  await page.waitForTimeout(400); await page.locator('.tile').first().tap(); await page.locator('.lb').waitFor(); await page.waitForTimeout(500); await page.locator('.side').getByRole('button', { name: 'Інші дії' }).or(page.locator('.side .acts .icon').last()).first().tap(); const no = page.getByRole('dialog').getByRole('button', { name: 'Це не я' }); await no.waitFor(); await page.waitForTimeout(400); await shot('10-not-me'); await no.tap(); await page.getByRole('button', { name: 'Прибрати з моїх фото?' }).tap()
  await page.getByText('Прибрано з ваших фото').waitFor(); await page.goto(link); await page.getByRole('tab', { name: 'Мої фото' }).tap(); await page.locator('.big').waitFor(); ok((await page.locator('.big').innerText()).trim() === '1', '"not me" takes one photo out of the results for good')
  await page.getByRole('button', { name: 'Забути мене' }).tap(); await page.getByRole('heading', { name: 'Знайдіть себе' }).waitFor()
  await page.reload(); await page.getByRole('tab', { name: 'Мої фото' }).tap(); await page.getByRole('heading', { name: 'Знайдіть себе' }).waitFor(); ok(!(await page.locator('.big').count()), 'the search result can be deleted and stays deleted')
  ok(!bad.length, `no browser errors ${bad.join(' | ')}`)
  await ctx.close()
}
await browser.close(); console.log('guest path passed')
