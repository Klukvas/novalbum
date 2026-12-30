import { chromium, ok, person, studio, WEB } from './kit.mjs'

async function countryChange(browser, touch) {
  const owner = await studio({ faces: true }), page = await browser.newPage({ viewport: { width: 360, height: 800 }, hasTouch: touch, reducedMotion: touch ? 'reduce' : 'no-preference' })
  await page.request.post(`${WEB}/api/auth/login`, { headers: { origin: WEB }, data: { email: owner.email, password: 'e2e-password-1' } })
  const puts = []
  page.on('request', (r) => { if (r.method() === 'PUT') puts.push([new URL(r.url()).pathname, r.postDataJSON()]) })
  const country = page.locator('select[name=country]'), sheet = page.locator('dialog[open]'), digest = page.locator('.switch').nth(1)
  for (const [locale, width] of [['en', 768], ['pl', 1440]]) {
    await page.setViewportSize({ width, height: 800 })
    await page.goto(`${WEB}/${locale}/studio/settings`)
    await country.focus()
    await country.selectOption('PL')
    await sheet.waitFor()
    await page.evaluate(() => document.fonts.ready)
    await sheet.locator('.btn').first().hover()
    ok(await sheet.evaluate((d) => d.querySelector('p').getBoundingClientRect().right <= d.querySelector('.sheet-x').getBoundingClientRect().left && !!d.querySelector('.danger svg')), `${locale} warning clears the close button and Save has an icon`)
    await page.keyboard.press('Escape')
    await sheet.waitFor({ state: 'hidden' })
    ok(await country.evaluate((el) => el === document.activeElement), 'Escape returns focus to country')
  }
  await page.goto(`${WEB}/en/studio/settings`)
  await page.setViewportSize({ width: 360, height: 800 })
  await page.evaluate(() => document.fonts.ready)
  // Put the daily summary row directly under the centres of both buttons.
  const row = await digest.boundingBox(), toggle = digest.getByRole('switch'), before = await toggle.isChecked()
  await page.setViewportSize({ width: 360, height: Math.round(row.y + row.height / 2 + 48) })
  for (const action of ['Cancel', 'Save']) {
    await country.selectOption('PL')
    const button = sheet.getByRole('button', { name: action, exact: true })
    await button.click({ trial: true })
    const box = await button.boundingBox(), x = box.x + box.width / 2, y = box.y + box.height / 2
    const press = () => touch ? page.touchscreen.tap(x, y) : page.mouse.click(x, y)
    await press()
    await page.waitForTimeout(touch ? 160 : 125)
    await press()
    await sheet.waitFor({ state: 'hidden' })
    await page.waitForTimeout(350)
    const expected = action === 'Save' ? [['/api/auth/me', { country: 'PL' }]] : []
    ok(JSON.stringify(puts) === JSON.stringify(expected) && await toggle.isChecked() === before, `double ${touch ? 'tap' : 'click'} on ${action} preserves the daily summary`)
  }
  await page.close()
}

const s = await studio()
const first = await s.add('first.jpg', await person(0))
const id = await s.add('chosen.jpg', await person(1))
await s.settle()
await s.me('PUT', s.base, { coverId: id })
const { token, link, cover } = await s.album(), browser = await chromium.launch()
try {
  for (const touch of [false, true]) await countryChange(browser, touch)
  const portraits = await studio({ faces: true })
  const portrait = await portraits.add('portrait.jpg', await person(0))
  await portraits.settle()
  const album = await portraits.album()
  const search = async (name, found) => {
    const guest = await browser.newPage({ locale: 'uk-UA', reducedMotion: 'reduce' })
    await guest.goto(`${album.link}?tab=mine`)
    await guest.getByRole('button', { name: 'Знайти себе' }).click()
    await guest.getByLabel(/Погоджуюсь на обробку/).check()
    const result = guest.waitForResponse((r) => r.url().endsWith('/faces/search'))
    await guest.getByTestId('selfie').setInputFiles({ name: 'selfie.jpg', mimeType: 'image/jpeg', buffer: await person(1, name) })
    ok((await (await result).json()).found === found, `first search returns ${found}`)
    const shown = found ? guest.locator(`#feed .tile[data-id="${portrait}"]`) : guest.getByRole('heading', { name: 'Вас поки не знайшли' })
    await shown.waitFor({ timeout: 5000 })
    ok(await guest.locator('#feed .tile').count() === found, 'the first search is shown without reloading')
    return guest
  }
  await (await search('groom', 0)).close()
  const guest = await search('found-4', 1)
  const selfie = async (button) => {
    await guest.getByRole('button', { name: button }).click()
    await guest.getByLabel(/Погоджуюсь на обробку/).check()
    await guest.getByTestId('selfie').setInputFiles({ name: 'selfie.jpg', mimeType: 'image/jpeg', buffer: await person(1) })
  }
  // Deliver a complete POST response even after cancellation, as if it was already buffered.
  await guest.evaluate(() => {
    const send = window.fetch
    window.fetch = async (url, options) => {
      const response = await send(url, options)
      if (!String(url).endsWith('/faces/search')) return response
      window.fetch = send
      const body = await response.text()
      window.searchSignal = options.signal
      await new Promise((resolve) => { window.releaseSearch = resolve })
      return new window.Response(body, { status: response.status })
    }
  })
  await selfie('Спробувати інше селфі')
  await guest.waitForFunction(() => !!window.releaseSearch)
  await guest.keyboard.press('Escape')
  ok(await guest.evaluate(() => window.searchSignal?.aborted), 'closing the sheet aborts the search POST')

  const holdList = async (page, section, coverId) => {
    let resume, snapshot
    const pending = new Promise((resolve) => { snapshot = resolve })
    const paused = new Promise((resolve) => { resume = resolve })
    await page.route(`**/items?section=${section}`, async (route) => {
      const response = await route.fetch()
      snapshot((await response.json()).items.some((item) => item.id === portrait))
      await paused
      await route.fulfill({ response, headers: { ...response.headers(), 'x-held': 'yes' } })
    }, { times: 1 })
    await portraits.me('PUT', portraits.base, { coverId })
    await page.evaluate(() => document.dispatchEvent(new window.Event('visibilitychange')))
    ok(await pending, `the pending ${section} response contains the portrait`)
    return async () => {
      const delivered = page.waitForResponse((r) => r.headers()['x-held'] === 'yes')
      resume()
      await (await delivered).finished()
      await page.evaluate(() => new Promise((resolve) => window.requestAnimationFrame(() => window.requestAnimationFrame(resolve))))
    }
  }
  const forgotten = await holdList(guest, 'mine', portrait)
  await guest.getByRole('button', { name: 'Забути мене' }).click()
  await guest.getByText('Результат пошуку видалено').waitFor()
  await guest.evaluate(() => window.releaseSearch())
  await forgotten()
  ok(await guest.getByRole('heading', { name: 'Знайдіть себе' }).isVisible() && !await guest.locator('#feed .tile').count(), 'a delayed result stays forgotten')
  await selfie('Знайти себе')
  const match = guest.locator(`#feed .tile[data-id="${portrait}"]`)
  await match.waitFor({ timeout: 5000 })
  ok(await match.isVisible(), 'a fresh search works after forgetting')
  const rejected = await holdList(guest, 'mine', null)
  await match.click()
  await guest.locator('.side .acts .icon').last().click()
  await guest.getByRole('dialog').getByRole('button', { name: 'Це не я' }).click()
  await guest.getByRole('button', { name: 'Прибрати з моїх фото?' }).click()
  await match.waitFor({ state: 'detached' })
  await rejected()
  ok(!await match.count(), 'a delayed result respects not me')
  await guest.close()

  const download = await search('found-4', 1)
  await download.getByRole('button', { name: 'Меню альбому' }).click()
  await download.getByRole('button', { name: 'Завантажити', exact: true }).click()
  const dialog = download.getByRole('dialog', { name: 'Завантажити' })
  const mine = dialog.getByRole('radio', { name: 'Фото, де є я' })
  const start = dialog.getByRole('button', { name: 'Зібрати архів' })
  const scopes = []
  download.on('request', (r) => { if (r.url().endsWith('/exports') && r.method() === 'POST') scopes.push(r.postDataJSON().scope) })
  await mine.check()
  await download.evaluate((token) => fetch(`/api/g/${token}/faces`, { method: 'DELETE' }), album.token)
  await portraits.me('PUT', portraits.base, { coverId: portrait })
  await download.evaluate(() => document.dispatchEvent(new window.Event('visibilitychange')))
  await mine.waitFor({ state: 'detached', timeout: 5000 })
  ok(await start.isDisabled() && !await dialog.getByRole('radio', { checked: true }).count(), 'lost matches leave the download scope empty')
  await dialog.locator('form').evaluate((form) => form.requestSubmit())
  const photographer = dialog.getByRole('radio', { name: 'Фото від фотографа' })
  await photographer.focus()
  await download.keyboard.press('Space')
  await start.click()
  await download.waitForURL('**/download/**')
  ok(scopes.length === 1 && scopes[0] === 'PHOTOGRAPHER', 'only the explicitly chosen scope is sent')
  await download.close()
  await portraits.me('PUT', portraits.base, { coverId: null })

  const pair = await browser.newPage({ locale: 'uk-UA', reducedMotion: 'reduce' })
  await pair.goto(album.invite)
  await pair.getByRole('button', { name: 'Відкрити альбом' }).click()
  const selection = pair.getByRole('tab', { name: 'Вибір' })
  await selection.click()
  await pair.locator('#feed .empty').waitFor()
  await pair.getByRole('tab', { name: 'Фотограф' }).click()
  const tile = pair.locator(`#feed .tile[data-id="${portrait}"]`)
  const failReload = async (path) => {
    await pair.route(`**/${path}`, (route) => route.fulfill({ status: 503, json: {} }), { times: 1 })
    return { failed: pair.waitForResponse((r) => r.url().endsWith(path) && r.status() === 503) }
  }
  await tile.click()
  const pick = await failReload('items?section=selection')
  await pair.getByRole('button', { name: 'У вибір', exact: true }).click()
  await pair.getByRole('button', { name: 'У виборі' }).waitFor()
  await (await pick.failed).finished()
  await pair.keyboard.press('Escape')
  const retried = pair.waitForResponse((r) => r.url().endsWith('items?section=selection') && r.ok(), { timeout: 5000 })
  await selection.click()
  ok((await retried).ok(), 'opening selection retries its failed reload without a version change')
  await tile.waitFor({ timeout: 5000 })
  ok(await tile.isVisible(), 'a previously empty selection shows the new pick')
  await pair.locator('#t-favourites').click()
  await pair.locator('#feed .empty').waitFor()
  await pair.locator('#t-photographer').click()
  await tile.click()
  const heart = await failReload('items')
  await pair.getByRole('button', { name: /^В обране/ }).click()
  await (await heart.failed).finished()
  await pair.keyboard.press('Escape')
  const favourites = pair.waitForResponse((r) => r.url().endsWith('/items') && r.ok(), { timeout: 5000 })
  await pair.evaluate(() => document.dispatchEvent(new window.Event('visibilitychange')))
  await (await favourites).finished()
  await pair.locator('#t-favourites').click()
  await tile.waitFor({ timeout: 5000 })
  ok(await tile.isVisible(), 'a check retries failed favourites without a version change')
  await selection.click()
  for (const action of ['HIDE', 'DELETE']) {
    const release = await holdList(pair, 'selection', action === 'HIDE' ? portrait : null)
    await tile.click()
    await pair.locator('.side .acts .icon').last().click()
    await pair.getByRole('dialog').getByRole('button', { name: action === 'HIDE' ? 'Приховати' : 'Видалити', exact: true }).click()
    if (action === 'DELETE') await pair.getByRole('button', { name: 'Точно видалити?' }).click()
    await tile.waitFor({ state: 'detached', timeout: 5000 })
    await release()
    ok(!await tile.count(), `a delayed selection stays empty after ${action}`)
    if (action === 'HIDE') {
      await portraits.me('POST', `${portraits.base}/moderate`, { target: 'PHOTO', ids: [portrait], action: 'APPROVE', reason: null })
      await pair.reload()
      await selection.click()
      await tile.waitFor({ timeout: 5000 })
    }
  }
  await pair.close()

  const page = await browser.newPage({ locale: 'uk-UA', reducedMotion: 'reduce' })
  await page.addInitScript(({ token, id }) => window.localStorage.setItem(`fav:${token}`, JSON.stringify([id])), { token, id })
  // Keep the first snapshot in flight while the tab loads and the album changes.
  let deliver, captured
  const delayed = new Promise((resolve) => { deliver = resolve }), saved = new Promise((resolve) => { captured = resolve })
  await page.route('**/items', async (route) => {
    const response = await route.fetch()
    captured((await response.json()).items.some((item) => item.id === id))
    await delayed
    await route.fulfill({ response, headers: { ...response.headers(), 'x-delayed': 'yes' } })
  }, { times: 1 })
  await page.goto(`${link}?tab=favourites`)
  ok(await saved, 'the first favourites response contains the chosen photo')
  // Return to the tab before its first load completes.
  await page.locator('#t-photographer').click()
  await page.locator('#t-favourites').click()
  // Reopening joins the pending load. A new album version supersedes it.
  await s.me('PUT', s.base, { nameA: 'Олена' })
  await page.evaluate(() => document.dispatchEvent(new window.Event('visibilitychange')))
  const hero = page.locator('.hero-photo img')
  ok((await hero.getAttribute('src')).includes(cover.k), 'the chosen cover opens the album')
  await page.locator(`.tile[data-id="${id}"]`).click()
  await page.locator('.lb').waitFor()
  const check = () => page.evaluate(() => document.dispatchEvent(new window.Event('visibilitychange')))
  let attempts = 0
  let unblock, started
  const slow = new Promise((resolve) => { unblock = resolve }), loading = new Promise((resolve) => { started = resolve })
  await page.route('**/items', async (route) => {
    if (++attempts === 1) return route.fulfill({ status: 503, json: {} })
    if (attempts === 2) return route.fulfill({ status: 200, contentType: 'application/json', body: '{"items":[' })
    if (attempts === 3) {
      const response = await route.fetch()
      started()
      await slow
      return route.fulfill({ response })
    }
    return route.continue()
  })
  await s.me('POST', `${s.base}/moderate`, { target: 'PHOTO', ids: [id], action: 'HIDE', reason: null })
  const fallback = (await s.album()).cover
  ok(fallback && fallback.k !== cover.k, 'the card uses the remaining photo')
  const failed = page.waitForResponse((r) => r.url().endsWith('/items') && r.status() === 503)
  await check()
  await failed
  await page.waitForFunction((key) => document.querySelector('.hero-photo img')?.src.includes(key), fallback.k)
  ok(attempts === 1, 'a failed refresh waits for the next check')
  const cut = page.waitForResponse((r) => r.url().endsWith('/items') && r.status() === 200)
  await check()
  await (await cut).finished()
  await page.evaluate(() => new Promise((resolve) => window.requestAnimationFrame(() => window.requestAnimationFrame(resolve))))
  ok(attempts === 2 && await page.locator('.lb').isVisible() && await page.locator(`.tile[data-id="${id}"]`).count(), 'an incomplete response keeps the favourites and viewer')
  await check()
  await loading
  await page.waitForTimeout(16_000)
  ok(attempts === 3 && await page.locator('.lb').isVisible(), 'the regular poll waits for slow favourites')
  unblock()
  const refreshed = await page.waitForFunction(() => !document.querySelector('.lb, .tile') && !new URL(window.location.href).searchParams.has('p'), null, { timeout: 5000 }).then(() => true, () => false)
  ok(refreshed && attempts === 3, 'the next check retries favourites and closes the viewer')
  const late = page.waitForResponse((r) => r.headers()['x-delayed'] === 'yes')
  deliver()
  await (await late).finished()
  await page.evaluate(() => new Promise((resolve) => window.requestAnimationFrame(() => window.requestAnimationFrame(resolve))))
  ok(await page.locator('#feed .empty').isVisible() && !await page.locator('.tile').count(), 'a late favourites response leaves the tab empty')
  await page.reload()
  ok((await hero.getAttribute('src')).includes(fallback.k), 'the first screen uses the visible cover')
  ok((await page.locator('meta[property="og:image"]').getAttribute('content')).includes(fallback.k), 'the link preview uses the visible cover')
  await page.getByRole('button', { name: 'Поділитися альбомом' }).first().click()
  await page.getByRole('button', { name: 'Картка для сторис' }).click()
  const story = page.locator('.story img'), before = await story.getAttribute('src')
  let release
  const wait = new Promise((resolve) => { release = resolve })
  await page.route((url) => url.href.includes(cover.k), async (route) => {
    if (route.request().resourceType() === 'fetch') await wait
    await route.continue()
  })
  await s.me('POST', `${s.base}/moderate`, { target: 'PHOTO', ids: [id], action: 'APPROVE', reason: null })
  await check()
  await page.waitForFunction((key) => document.querySelector('.hero-photo img')?.src.includes(key), cover.k)
  const cleared = !(await story.count()) && !(await page.locator('.story + div button:enabled').count())
  release()
  const rebuilt = await page.waitForFunction((old) => {
    const img = document.querySelector('.story img')
    return img && img.src !== old && img.naturalWidth > 0
  }, before, { timeout: 5000 }).then(() => true, () => false)
  ok(cleared && rebuilt, 'the story drops the old file and offers the new cover')

  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'canShare', { value: () => true })
    Object.defineProperty(navigator, 'share', { value: async ({ files }) => {
      document.body.dataset.sent = String(files.length)
      throw new window.DOMException('Dismissed', 'AbortError')
    } })
  })
  await page.goto(link)
  await page.getByRole('button', { name: 'Меню альбому' }).click()
  await page.getByRole('button', { name: 'Вибрати кілька' }).click()
  for (const photo of [first, id]) await page.locator(`.tile[data-id="${photo}"]`).click()
  const send = { name: 'Надіслати', exact: true }
  await page.getByRole('toolbar').getByRole('button', send).click()
  const files = page.getByRole('dialog', { name: /^\d+ фото$/ })
  await files.getByRole('button', send).waitFor()
  const hide = async (photo) => {
    await s.me('POST', `${s.base}/moderate`, { target: 'PHOTO', ids: [photo], action: 'HIDE', reason: null })
    await check()
    await page.locator(`.tile[data-id="${photo}"]`).waitFor({ state: 'detached' })
  }
  await hide(id)
  await files.getByRole('button', send).click()
  ok(await page.evaluate(() => document.body.dataset.sent === '1'), 'only the remaining file reaches the share window')
  await hide(first)
  await files.waitFor({ state: 'hidden', timeout: 5000 })
  ok(!await page.getByRole('toolbar').count(), 'the last removal closes sharing and clears the selection')
} finally { await browser.close() }
