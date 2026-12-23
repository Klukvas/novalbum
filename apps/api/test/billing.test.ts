import { createHmac, randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import { entitlement, Quota } from '../src/core/quota'
import { BillingService } from '../src/billing/billing.service'
import { AuthController } from '../src/studio/auth.controller'
import { FakeProvider } from '../src/billing/fake'
import { PaymentProvider } from '../src/billing/provider'
import { album, Client, describeFile, guest, jpeg, start, studio } from './world'

let w: Awaited<ReturnType<typeof start>>
beforeAll(async () => { w = await start({ workers: false }) })
afterAll(() => w.stop())

const send = (body: object, secret = 'whsec_local') => { const raw = JSON.stringify(body); return fetch(`http://127.0.0.1:${process.env.PORT}/api/webhooks/billing`, { method: 'POST', headers: { 'content-type': 'application/json', 'creem-signature': createHmac('sha256', secret).update(raw).digest('hex') }, body: raw }) }
// Shape follows the event reference at docs.creem.io.
const event = (photographerId: string, sub: string, eventType: string, status: string, o: { plan?: string; at?: number; id?: string; interval?: string } = {}) => ({
  id: o.id ?? `evt_${randomUUID()}`, eventType, created_at: o.at ?? Date.now(),
  object: { id: sub, object: 'subscription', product: { id: `prod_${o.plan ?? 'pro'}_${o.interval ?? 'month'}`, name: 'Pro' }, customer: { id: 'cust_1', email: 'x@example.com' }, status, current_period_end_date: '2027-01-15T12:00:00.000Z', updated_at: new Date(o.at ?? Date.now()).toISOString(), metadata: { photographer_id: photographerId }, mode: 'test' },
})
let s: Awaited<ReturnType<typeof studio>>, sub: string
beforeEach(async () => { s = await studio(); sub = `sub_${randomUUID()}` })
const plan = async (c: Client = s) => (await c.get('/auth/me')).body.plan

test('bad signature changes nothing', async () => {
  expect((await send(event(s.id, sub, 'subscription.active', 'active'), 'wrong')).status).toBe(401)
  expect((await plan()).id).toBe('trial')
})
test('activation, duplicate delivery, late older event', async () => {
  const now = Date.now(), e = event(s.id, sub, 'subscription.active', 'active', { at: now })
  expect(await (await send(e)).json()).toEqual({ outcome: 'applied' })
  expect(await (await send(e)).json()).toEqual({ outcome: 'duplicate' })
  expect(await plan()).toMatchObject({ id: 'pro', status: 'ACTIVE', bytes: 1_000_000_000_000 })
  expect(await (await send(event(s.id, sub, 'subscription.past_due', 'past_due', { at: now - 60_000 }))).json()).toEqual({ outcome: 'stale' })
  expect((await plan()).status).toBe('ACTIVE')
})
test('the same event delivered ten times in parallel is applied once', async () => {
  const e = event(s.id, sub, 'subscription.paid', 'active')
  const out = await Promise.all(Array.from({ length: 10 }, async () => ((await (await send(e)).json()) as { outcome: string }).outcome))
  expect(out.filter((o) => o === 'applied')).toHaveLength(1)
  expect(out.filter((o) => o === 'duplicate')).toHaveLength(9)
})
test('failed payment: grace keeps everything working, then view only, payment restores', async () => {
  await send(event(s.id, sub, 'subscription.active', 'active'))
  const a = await album(s), g = await guest(a.token)
  await send(event(s.id, sub, 'subscription.past_due', 'past_due'))
  const first = await plan()
  expect(first).toMatchObject({ status: 'PAST_DUE', readOnly: false })
  await send(event(s.id, sub, 'subscription.past_due', 'past_due'))
  expect((await plan()).graceUntil).toBe(first.graceUntil) // repeated failures do not extend grace
  await w.db.subscription.update({ where: { photographerId: s.id }, data: { graceUntil: new Date(Date.now() - 1000) } })
  expect((await plan()).readOnly).toBe(true)
  const files = [describeFile(await jpeg())]
  expect((await s.post(`/studio/albums/${a.id}/uploads`, { files })).body.error).toBe('read_only')
  expect((await g.post(`/g/${a.token}/uploads`, { files })).body.error).toBe('read_only')
  expect((await g.get(`/g/${a.token}`)).body).toMatchObject({ readOnly: true, guestUploads: false })
  expect((await g.get(`/g/${a.token}/items?section=guests`)).status).toBe(200)
  await send(event(s.id, sub, 'subscription.paid', 'active'))
  expect(await plan()).toMatchObject({ readOnly: false, graceUntil: null })
})
test('plan change, scheduled cancel, end', async () => {
  await send(event(s.id, sub, 'subscription.active', 'active', { plan: 'start' }))
  await send(event(s.id, sub, 'subscription.update', 'active', { plan: 'studio' }))
  expect(await plan()).toMatchObject({ id: 'studio', customDomain: true })
  await send(event(s.id, sub, 'subscription.scheduled_cancel', 'scheduled_cancel', { plan: 'studio' }))
  expect(await plan()).toMatchObject({ id: 'studio', readOnly: false, cancelAt: '2027-01-15T12:00:00.000Z' })
  await send(event(s.id, sub, 'subscription.canceled', 'canceled', { plan: 'studio' }))
  expect(await plan()).toMatchObject({ id: 'trial', readOnly: false })
  await w.db.photographer.update({ where: { id: s.id }, data: { usedBytes: 20_000_000_000n } })
  expect((await plan()).readOnly).toBe(true) // more data than the free plan holds
})
test('studio domain: used for links once it answers and while the plan has it, never in the QR', async () => {
  const a = await album(s), host = `foto-${randomUUID().slice(0, 8)}.example.com`, brand = { studioName: 'S', accent: null, fontPair: 'journal', theme: 'light', leadMode: 'FORM', customDomain: host }
  const link = async () => (await s.get(`/studio/albums/${a.id}`)).body.link as string, ask = async () => (await s.get(`/internal/domain?domain=${host}`)).status
  expect((await s.put('/studio/brand', brand)).status).toBe(402)
  await send(event(s.id, sub, 'subscription.active', 'active', { plan: 'studio' }))
  expect((await s.put('/studio/brand', brand)).status).toBe(200)
  expect(await link()).not.toContain(host) // DNS is not there yet
  expect(await ask()).toBe(200)
  expect(await link()).toContain(`https://${host}/a/`)
  await send(event(s.id, sub, 'subscription.canceled', 'canceled', { plan: 'studio' }))
  expect(await link()).not.toContain(host)
  expect(await ask()).toBe(404)
  expect((await s.put('/studio/brand', { ...brand, studioName: 'New' })).status).toBe(200) // the rest of the brand stays editable
})
test('a second live subscription never replaces the first', async () => {
  await send(event(s.id, sub, 'subscription.active', 'active'))
  expect(await (await send(event(s.id, `sub_${randomUUID()}`, 'subscription.active', 'active', { plan: 'start' }))).json()).toEqual({ outcome: 'conflict' })
  expect((await plan()).id).toBe('pro')
})
test('downgrade below used space is refused before any charge', async () => {
  await send(event(s.id, sub, 'subscription.active', 'active'))
  await w.db.photographer.update({ where: { id: s.id }, data: { usedBytes: 300_000_000_000n } })
  expect((await s.post('/studio/billing/checkout', { planId: 'start', interval: 'month' })).body.error).toBe('plan_too_small')
})
test('checkout through the local provider ends with a signed webhook; reconcile repairs a lost one', async () => {
  const { body } = await s.post('/studio/billing/checkout', { planId: 'start', interval: 'month' })
  expect((await plan()).id).toBe('trial') // redirects never grant anything
  await new Client().post('/fake-billing/pay', { id: new URL(body.url).searchParams.get('id') })
  expect((await plan()).id).toBe('start')
  await w.db.subscription.update({ where: { photographerId: s.id }, data: { planId: 'pro' } })
  expect(w.app.get(PaymentProvider)).toBeInstanceOf(FakeProvider)
  await w.app.get(BillingService).reconcile()
  expect((await plan()).id).toBe('start')
})
test('entitlement is time based', () => {
  const p = (id: string, bytes: bigint, albums: number | null) => ({ id, bytes, albums }) as never
  const base = { status: 'PAST_DUE', cancelAt: null, plan: p('pro', 100n, null) }, trial = p('trial', 10n, 1), now = new Date('2026-06-15')
  expect(entitlement({ ...base, graceUntil: new Date('2026-06-16') } as never, trial, { bytes: 5n, albums: 3 }, now).readOnly).toBe(false)
  expect(entitlement({ ...base, graceUntil: new Date('2026-06-14') } as never, trial, { bytes: 5n, albums: 3 }, now).readOnly).toBe(true)
  expect(entitlement({ ...base, status: 'ACTIVE', cancelAt: new Date('2026-06-14') } as never, trial, { bytes: 5n, albums: 1 }, now)).toMatchObject({ readOnly: false, plan: { id: 'trial' } })
})

const confirmMail = async (id: string) => { await w.db.photographer.update({ where: { id }, data: { emailVerifiedAt: null } }); return w.app.get(AuthController)['welcome'](id) }
const codeOf = async (id: string) => (await w.db.photographer.findUniqueOrThrow({ where: { id } })).refCode
test('invited colleague: a month after the address is confirmed, a month for the inviter after the first payment, both once', async () => {
  const code = await codeOf(s.id), friend = await studio('UA', code)
  expect((await new Client().get(`/auth/invite/${code}`)).body).toEqual({ studio: 'Test Studio' })
  expect((await new Client().get('/auth/invite/nope')).status).toBe(404)
  expect(await plan(friend)).toMatchObject({ id: 'trial', bonusUntil: null })
  await Promise.all([confirmMail(friend.id), confirmMail(friend.id)])
  const first = await plan(friend)
  expect(first).toMatchObject({ id: 'start', readOnly: false })
  expect(new Date(first.bonusUntil).getTime() - Date.now()).toBeLessThanOrEqual(30 * 86_400_000)
  expect((await plan()).bonusUntil).toBeNull() // signing up alone gives the inviter nothing
  await send(event(friend.id, sub, 'subscription.active', 'active'))
  expect((await plan()).bonusUntil).toBeNull()
  await Promise.all([send(event(friend.id, sub, 'subscription.paid', 'active')), send(event(friend.id, sub, 'subscription.paid', 'active'))])
  await send(event(friend.id, sub, 'subscription.paid', 'active'))
  const mine = await plan()
  expect(mine.id).toBe('start')
  expect(new Date(mine.bonusUntil).getTime() - Date.now()).toBeLessThanOrEqual(30 * 86_400_000)
  expect((await s.get('/auth/me')).body.referral).toMatchObject({ invited: 1, paid: 1, kept: 0 })
  expect((await friend.get('/auth/me')).body).toMatchObject({ plan: { id: 'pro', bonusUntil: null }, referral: { kept: 1 } }) // the unused month waits
})
test('a paying inviter keeps the month until the subscription ends, then it runs on the same plan', async () => {
  await send(event(s.id, sub, 'subscription.active', 'active'))
  const friend = await studio('UA', await codeOf(s.id))
  await send(event(friend.id, `sub_${randomUUID()}`, 'subscription.paid', 'active'))
  expect((await s.get('/auth/me')).body).toMatchObject({ plan: { id: 'pro', status: 'ACTIVE', bonusUntil: null }, referral: { kept: 1 } })
  await send(event(s.id, sub, 'subscription.canceled', 'canceled', { at: Date.now() + 1000 }))
  const after = (await s.get('/auth/me')).body
  expect(after).toMatchObject({ plan: { id: 'pro', readOnly: false }, referral: { kept: 0 } })
  expect(new Date(after.plan.bonusUntil).getTime()).toBeGreaterThan(Date.now() + 29 * 86_400_000)
  await w.db.photographer.update({ where: { id: s.id }, data: { bonusUntil: new Date(Date.now() - 1000) } })
  expect(await plan()).toMatchObject({ id: 'trial', bonusUntil: null })
})
test('an unknown invitation code does not get in the way of signing up', async () => { expect((await plan(await studio('UA', 'nobody'))).id).toBe('trial') })
test('report: enquiries become contracts with sums, other studios stay out', async () => {
  const a = await album(s), g = await guest(a.token), other = await studio()
  await g.post(`/g/${a.token}/view`)
  for (const name of ['Ірина', 'Олег', 'Марта']) expect((await g.post(`/g/${a.token}/leads`, { name, contact: '+380501112233', eventType: 'Весілля', consent: true })).status).toBeLessThan(300)
  const rows = (await s.get('/studio/leads')).body
  expect((await s.put(`/studio/leads/${rows[0].id}`, { status: 'WON', amount: 25_000, currency: 'UAH' })).status).toBe(200)
  await s.put(`/studio/leads/${rows[1].id}`, { status: 'WON', amount: 900, currency: 'EUR' })
  await s.put(`/studio/leads/${rows[2].id}`, { status: 'CLOSED', amount: 777, currency: 'UAH' })
  expect((await s.put(`/studio/leads/${rows[0].id}`, { status: 'WON', amount: -5 })).status).toBe(400)
  expect((await other.put(`/studio/leads/${rows[0].id}`, { status: 'NEW' })).status).toBe(404)
  const r = (await s.get('/studio/report')).body
  expect(r.total).toMatchObject({ visitors: 1, views: 1, leads: 3, won: 2 })
  expect(r.total.sums).toEqual(expect.arrayContaining([{ currency: 'UAH', amount: 25_000 }, { currency: 'EUR', amount: 900 }])); expect(r.total.sums).toHaveLength(2)
  expect(r.albums).toHaveLength(1)
  await w.db.lead.updateMany({ where: { photographerId: s.id }, data: { createdAt: new Date(Date.now() - 60 * 86_400_000) } })
  expect((await s.get('/studio/report?period=month')).body.total.leads).toBe(0)
  expect((await s.get('/studio/report?period=week')).status).toBe(400)
  expect((await other.get('/studio/report')).body.albums).toEqual([])
})

const paid = (photographerId: string, albumId: string, checkout: string, o: { order?: object; product?: string; mode?: string; id?: string } = {}) => ({
  id: o.id ?? `evt_${randomUUID()}`, eventType: 'checkout.completed', created_at: Date.now(),
  object: { id: checkout, object: 'checkout', mode: o.mode ?? 'test', status: 'completed', product: { id: o.product ?? 'prod_event_once' }, order: { id: `ord_${randomUUID()}`, status: 'paid', type: 'onetime', amount: 2900, currency: 'USD', ...o.order }, metadata: { photographer_id: photographerId, album_id: albumId } },
})
const outcome = async (r: Response) => ((await r.json()) as { outcome: string }).outcome
test('one-time payment: the album gets its own space, leaves the plan, and frees the trial slot', async () => {
  const a = await album(s), file = await jpeg(300_000)
  await s.post(`/studio/albums/${a.id}/uploads`, { files: [describeFile(file)] })
  expect((await s.get('/auth/me')).body).toMatchObject({ usedBytes: file.length, albums: 1, pass: { price: 2900, months: 12 } })
  const co = await s.post(`/studio/albums/${a.id}/pass`), id = new URL(co.body.url).searchParams.get('id')!
  expect((await s.get(`/studio/albums/${a.id}`)).body.passUntil).toBeNull() // opening the checkout gives nothing
  const back = await new Client().post('/fake-billing/pay', { id })
  expect(back.body.url).toContain(`/studio/albums/${a.id}?paid=1`)
  const full = (await s.get(`/studio/albums/${a.id}`)).body
  expect(full).toMatchObject({ passBytes: 50_000_000_000, usedBytes: file.length })
  expect(new Date(full.passUntil).getTime()).toBeGreaterThan(Date.now() + 360 * 86_400_000)
  expect((await s.get('/auth/me')).body).toMatchObject({ usedBytes: 0, albums: 0, paidAlbums: 1, onboarded: true, plan: { id: 'trial', readOnly: false } })
  expect((await s.post('/studio/albums', { nameA: 'Друга', eventDate: '2026-09-01' })).status).toBe(201)
  expect((await s.post('/studio/albums', { nameA: 'Третя', eventDate: '2026-09-01' })).body.error).toBe('album_limit')
  // Deleting takes bytes from the album only, the plan counter never goes below zero.
  const photo = await w.db.photo.findFirstOrThrow({ where: { albumId: a.id } })
  await s.del(`/studio/albums/${a.id}/uploads/${photo.id}`)
  expect((await s.get(`/studio/albums/${a.id}`)).body.usedBytes).toBe(0)
  expect(Number((await w.db.photographer.findUniqueOrThrow({ where: { id: s.id } })).usedBytes)).toBe(0)
})
test('one-time payment: ten deliveries open one term, a second purchase prolongs it, foreign orders do nothing', async () => {
  const a = await album(s), c = `ch_${randomUUID()}`, order = { id: `ord_${randomUUID()}` }, other = await studio()
  const out = await Promise.all(Array.from({ length: 10 }, async (_, i) => outcome(await send(paid(s.id, a.id, c, { order, id: i < 5 ? 'evt_same_' + c : undefined })))))
  expect(out.filter((x) => x === 'applied')).toHaveLength(1)
  const until = async () => new Date((await s.get(`/studio/albums/${a.id}`)).body.passUntil).getTime(), first = await until()
  expect(await outcome(await send(paid(s.id, a.id, `ch_${randomUUID()}`)))).toBe('applied')
  expect(await until()).toBeGreaterThan(first + 360 * 86_400_000)
  const now = await until()
  for (const e of [paid(s.id, a.id, `ch_${randomUUID()}`, { order: { status: 'pending' } }), paid(s.id, a.id, `ch_${randomUUID()}`, { product: 'prod_pro_month' }), paid(s.id, a.id, `ch_${randomUUID()}`, { mode: 'prod' })]) expect(await outcome(await send(e))).toBe('ignored')
  expect((await send(paid(s.id, a.id, `ch_${randomUUID()}`), 'wrong')).status).toBe(401)
  expect(await outcome(await send(paid(other.id, a.id, `ch_${randomUUID()}`)))).toBe('conflict') // someone else's album
  expect(await until()).toBe(now)
})
test('one-time payment: own limit, view only after the term, a lost webhook is found, a paid plan takes the album in', async () => {
  const a = await album(s), g = await guest(a.token)
  const { body } = await s.post(`/studio/albums/${a.id}/pass`), id = new URL(body.url).searchParams.get('id')!, fake = w.app.get(PaymentProvider) as FakeProvider
  const real = globalThis.fetch
  globalThis.fetch = (async () => new Response('{}')) as typeof fetch // the webhook gets lost on the way
  try { await fake.pay(id) } finally { globalThis.fetch = real }
  const billing = w.app.get(BillingService)
  await w.db.pass.updateMany({ where: { checkoutId: id }, data: { createdAt: new Date(Date.now() - 3_600_000) } })
  expect((await billing.reconcilePasses()).fixed).toBe(1)
  expect((await billing.reconcilePasses()).fixed).toBe(0)
  const files = [describeFile(await jpeg(300_000))], more = [describeFile(await jpeg(300_000))]
  await w.db.album.update({ where: { id: a.id }, data: { passBytes: BigInt(files[0]!.size + 1000) } })
  expect((await s.post(`/studio/albums/${a.id}/uploads`, { files })).body[0].action).toBe('put')
  expect((await s.post(`/studio/albums/${a.id}/uploads`, { files: more })).body[0]).toMatchObject({ action: 'rejected', reason: 'pass_full' })
  expect((await g.post(`/g/${a.token}/uploads`, { files: more })).body[0]).toMatchObject({ action: 'rejected', reason: 'album_full' })
  await w.db.album.update({ where: { id: a.id }, data: { passUntil: new Date(Date.now() - 1000), passBytes: 50_000_000_000n } })
  expect((await s.post(`/studio/albums/${a.id}/uploads`, { files: more })).body.error).toBe('read_only')
  expect((await g.get(`/g/${a.token}`)).body).toMatchObject({ readOnly: true, guestUploads: false, wishes: { on: false } })
  const quota = w.app.get(Quota)
  expect(await quota.returnToPlan(a.id)).toBe(false) // on the trial it stays closed
  await send(event(s.id, sub, 'subscription.paid', 'active'))
  expect(await quota.returnToPlan(a.id)).toBe(true)
  expect((await s.get('/auth/me')).body).toMatchObject({ usedBytes: files[0]!.size, albums: 1, paidAlbums: 0 })
  expect((await g.get(`/g/${a.token}`)).body.readOnly).toBe(false)
})
test('hosts without a photographer: no enquiry button', async () => {
  const c = new Client()
  expect((await c.post('/auth/register', { email: `o-${randomUUID()}@example.com`, password: 'correct horse battery', studio: 'Леся і Тарас', locale: 'uk', own: true })).status).toBe(201)
  const a = await album(c)
  expect((await c.get(`/g/${a.token}`)).body.studio).toMatchObject({ name: 'Леся і Тарас', leadMode: 'OFF' })
})
