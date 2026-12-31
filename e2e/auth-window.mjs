/** Sign-in and sign-up in a window over the public site: the links stay links, the window keeps what is typed, the server rules are the same. */
import { chromium, ok, studio, WEB } from './kit.mjs'

const browser = await chromium.launch(), ctx = (o = {}) => browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'uk-UA', ...o })
const win = (p) => p.locator('dialog#auth-window[open]'), start = (p) => p.locator('main a[href$="/register"]').first(), signIn = (p) => p.locator('header a.site-signin')
const taken = await studio()

{ // Opens over the page, keyboard and focus, the e-mail travels between the forms.
  const c = await ctx(), p = await c.newPage(), sent = []; p.on('request', (r) => { if (/\/api\/auth\/(login|register)$/.test(r.url())) sent.push(r.url()) })
  await p.goto(`${WEB}/uk`); await signIn(p).focus(); await p.keyboard.press('Enter'); await win(p).waitFor()
  ok(p.url() === `${WEB}/uk`, 'sign-in opens over the landing, the address stays')
  await p.keyboard.press('Escape'); await p.waitForTimeout(300); ok(await p.evaluate(() => document.activeElement?.classList.contains('site-signin')), 'Escape closes and focus returns to the link')
  await signIn(p).click(); await win(p).getByLabel('E-mail').fill(taken.email); await win(p).getByLabel('Пароль').fill('not the password'); await win(p).getByRole('button', { name: 'Увійти' }).dblclick()
  await win(p).getByRole('alert').waitFor(); ok(sent.length === 1 && (await win(p).getByLabel('E-mail').inputValue()) === taken.email, 'a wrong password is announced, sent once, the e-mail stays')
  await p.mouse.click(10, 450); await p.waitForTimeout(400); ok(await win(p).count(), 'a click beside a filled window does not close it')
  await win(p).getByRole('link', { name: 'Створити новий акаунт' }).click(); await win(p).getByRole('radio').first().waitFor()
  ok((await win(p).getByLabel('E-mail').inputValue()) === taken.email && !(await win(p).getByRole('radio', { checked: true }).count()), 'to sign-up: the e-mail comes along, nothing is chosen')
  await win(p).getByRole('radio', { name: 'Я фотограф' }).check(); await win(p).getByLabel('Ваше ім’я або студія').fill('Студія Верес'); await win(p).getByLabel('Пароль').fill('e2e-password-1')
  await win(p).getByRole('button', { name: 'Створити акаунт' }).click(); await win(p).getByRole('alert').waitFor()
  ok(/уже є/.test(await win(p).getByRole('alert').innerText()) && (await win(p).getByLabel('Ваше ім’я або студія').inputValue()) === 'Студія Верес', 'a taken e-mail is announced, the typed name stays')
  await win(p).getByLabel('E-mail').fill(`window-${Date.now()}@example.com`); await win(p).getByRole('button', { name: 'Створити акаунт' }).dblclick(); await p.waitForURL(/\/uk\/studio$/)
  ok(sent.length === 3, `a double click on sign-up sends once (${sent.length - 1} sign-up requests)`)
  await p.getByRole('heading', { name: 'Перший альбом займе хвилину' }).waitFor(); ok((await p.evaluate(async () => (await (await fetch('/api/auth/me')).json()).kind)) === 'PHOTOGRAPHER', 'the studio opens calmly and the account keeps the choice')
  await c.close()
}
{ // The links stay links.
  const c = await ctx(), p = await c.newPage(); await p.goto(`${WEB}/uk`)
  const [tab] = await Promise.all([c.waitForEvent('page'), start(p).click({ modifiers: [process.platform === 'darwin' ? 'Meta' : 'Control'] })]); await tab.waitForURL(/\/uk\/register$/)
  ok(/\/uk\/register$/.test(tab.url()) && !(await win(p).count()), 'a modified click opens the page in a new tab')
  const own = p.locator('main a[href$="/register?for=event"]').first(); await own.scrollIntoViewIfNeeded(); await own.click(); await win(p).waitFor()
  ok(!(await win(p).getByRole('radio').count()) && (await win(p).getByLabel('Від кого альбом').count()), 'an own-event link opens the window with the choice made')
  await c.close()
  const n = await ctx({ javaScriptEnabled: false }), q = await n.newPage(); await q.goto(`${WEB}/uk`); await start(q).click(); await q.waitForURL(/\/uk\/register$/); ok(true, 'without JavaScript the link opens the page'); await n.close()
}
{ // A phone by touch: the handle is the only close control a finger has. A filled window closes by a tap on it, not by a drag or a tap beside it.
  const c = await ctx({ viewport: { width: 390, height: 844 }, hasTouch: true }), p = await c.newPage(), cdp = await c.newCDPSession(p), email = `touch-${Date.now()}@example.com`
  const drag = async (x, y, dy) => { const touch = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints }); await touch('touchStart', [{ x, y }]); for (let i = 1; i <= 12; i++) { await p.waitForTimeout(20); await touch('touchMove', [{ x, y: y + (dy * i) / 12 }]) } await touch('touchEnd', []) }
  const grab = async () => { const b = await win(p).locator('.grab').boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2] }
  const still = async () => { await p.waitForTimeout(600); return !!(await win(p).count()) }
  await p.goto(`${WEB}/uk`); await start(p).tap(); await win(p).waitFor(); await win(p).getByLabel('E-mail').fill(email); await p.waitForTimeout(800)
  await p.touchscreen.tap(195, ((await win(p).boundingBox()).y) / 2); ok(await still(), 'phone: a tap beside a filled window does not close it')
  await drag(...(await grab()), 300); ok(await still(), 'phone: a drag down of a filled window does not close it')
  await p.touchscreen.tap(...(await grab())); ok(await win(p).waitFor({ state: 'hidden', timeout: 3000 }).then(() => true, () => false), 'phone: a tap on the handle closes a filled window')
  await p.waitForTimeout(400); await start(p).tap(); await win(p).waitFor()
  ok((await win(p).getByLabel('E-mail').inputValue()) === email, 'phone: the typed e-mail comes back on the next opening')
  await c.close()
}
await browser.close()
