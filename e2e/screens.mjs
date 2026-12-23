/** Empty states and key screens at 360, 768 and 1440 into docs/screens. Fails on sideways scroll or browser errors. */
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
import { chromium, ok, person, studio, watch, WEB } from './kit.mjs'

const out = join(import.meta.dirname, '../docs/screens'); mkdirSync(out, { recursive: true })
const demo = JSON.parse(readFileSync('/tmp/qr-album-demo.json')), e = await studio({ faces: true }), ea = await e.album(), browser = await chromium.launch(), wrong = []
const login = async (p, email, password) => { await p.goto(`${WEB}/uk/login`); await p.getByLabel('E-mail').fill(email); await p.getByLabel('Пароль').fill(password); await p.getByRole('button', { name: 'Увійти' }).click(); await p.waitForURL(/studio/) }
const tab = (name) => (p) => p.getByRole('tab', { name }).first().click()
const guest = [
  ['empty-photographer', ea.link], ['empty-guests', ea.link, tab('Гості')], ['empty-favourites', ea.link, tab('Обране')],
  ['empty-mine', ea.link, async (p) => { await tab('Мої фото')(p); await p.getByRole('button', { name: 'Знайти себе' }).click(); await p.getByLabel(/Погоджуюсь на обробку/).check(); await p.getByTestId('selfie').setInputFiles({ name: 's.jpg', mimeType: 'image/jpeg', buffer: await person(1) }); await p.getByText('Вас поки не знайшли').first().waitFor() }],
  ['album', demo.link], ['album-guests', demo.link, tab('Гості')], ['lightbox', demo.link, async (p) => { await p.locator('.tile').first().click(); await p.locator('.lb').waitFor(); await p.waitForTimeout(700) }],
  ['face-consent', demo.link, async (p) => { await tab('Мої фото')(p); await p.getByRole('button', { name: 'Знайти себе' }).click() }],
  ['lead', demo.link, async (p) => { await p.getByRole('button', { name: 'Меню альбому' }).click(); await p.getByRole('dialog', { name: 'Меню альбому' }).getByRole('button', { name: 'Замовити зйомку' }).click() }],
  ['share', demo.link, (p) => p.getByRole('button', { name: 'Поділитися альбомом' }).first().click()],
  ['story', demo.link, async (p) => { await p.getByRole('button', { name: 'Поділитися альбомом' }).first().click(); await p.getByRole('button', { name: 'Картка для сторис' }).click(); await p.locator('.story img').waitFor() }],
  ['download', demo.link, async (p) => { await p.getByRole('button', { name: 'Меню альбому' }).click(); await p.getByRole('dialog', { name: 'Меню альбому' }).getByRole('button', { name: /Завантажити/ }).first().click() }],
  ['live', demo.live], ['landing', `${WEB}/uk`], ['landing-pl', `${WEB}/pl`], ['landing-en', `${WEB}/en`], ['not-found', `${WEB}/a/unknown-album-00`],
]
const couple = [['empty-selection', ea.link, tab('Вибір')]]
const mine = (base) => [['studio-albums', `${base}`], ['studio-new', `${base}/new`], ['studio-brand', `${base}/brand`], ['studio-report', `${base}/report`], ['studio-leads', `${base}/leads`], ['studio-billing', `${base}/billing`], ['studio-settings', `${base}/settings`]]
const shoot = async (w, list, before) => {
  const ctx = await browser.newContext({ viewport: { width: w, height: w === 1440 ? 900 : w === 768 ? 1024 : 780 }, deviceScaleFactor: w === 1440 ? 1 : 2, locale: 'uk-UA', hasTouch: w < 1000 }), p = await ctx.newPage(), bad = watch(p)
  await before?.(p)
  for (const [name, url, act] of list) {
    try {
      await p.goto(url); await p.waitForLoadState('load'); await act?.(p); await p.waitForTimeout(900)
      const wide = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth); if (wide > 0) wrong.push(`${name} ${w}: ${wide}px too wide`)
      await sharp(await p.screenshot()).jpeg({ quality: 80 }).toFile(join(out, `${name}-${w}.jpg`))
    } catch (err) { wrong.push(`${name} ${w}: ${String(err).slice(0, 160)}`) }
  }
  if (bad.length) wrong.push(`${w}: ${bad.slice(0, 3).join(' | ')}`); await ctx.close()
}
const S = `${WEB}/uk/studio`
for (const w of [360, 768, 1440]) await Promise.all([
  shoot(w, guest), shoot(w, couple, async (p) => { await p.goto(ea.invite); await p.getByRole('button', { name: 'Відкрити альбом' }).click(); await p.waitForURL(/\/a\/[\w-]+$/) }),
  shoot(w, [...mine(S), ['studio-album', `${S}/albums/${demo.albumId}`], ['studio-album-settings', `${S}/albums/${demo.albumId}?tab=settings`]], (p) => login(p, demo.email, demo.password)),
  shoot(w, [['studio-empty-album', `${S}/albums/${e.id}`], ['studio-empty-leads', `${S}/leads`]], (p) => login(p, e.email, 'e2e-password-1')),
])
await browser.close(); wrong.forEach((x) => console.log(x)); ok(!wrong.length, 'every screen fits its width and has no errors')
