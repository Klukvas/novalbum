import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, expect, test, vi } from 'vitest'
import { BillingService } from '../src/billing/billing.service'
import { FakeProvider } from '../src/billing/fake'
import * as copy from '../src/notify/copy'
import { env } from '../src/core/env'
import { MailTransport } from '../src/core/mail'
import { Notifier } from '../src/notify/notifier'
import { renderMail } from '../src/notify/templates'
import { MailProcessor } from '../src/jobs/mail'
import { album, Client, guest, start, studio } from './world'

let w: Awaited<ReturnType<typeof start>>, billing: BillingService
beforeAll(async () => { w = await start({ workers: false }); billing = w.app.get(BillingService) })
afterAll(() => w.stop())
const original = { ...env }
afterEach(() => { vi.restoreAllMocks(); Object.assign(env, original) })
const password = 'correct horse battery'
const checkout = (s: Client) => s.post('/studio/billing/checkout', { planId: 'start', interval: 'month' })
const pay = async (s: Client, url: string) => expect((await s.post('/fake-billing/pay', { id: new URL(url).searchParams.get('id') })).status).toBe(200)
const remove = async (s: Client) => expect((await s.del('/auth/me', { password })).status).toBe(200)
async function resume(id: string, lost = false) {
  if (lost) vi.spyOn(billing, 'handle').mockResolvedValueOnce('ignored')
  await (billing.provider as FakeProvider).simulate(id, 'paid')
}
const plan = async (s: Client) => (await s.get('/auth/me')).body.plan

test('deletion cancels once even before confirmation and restore keeps the paid term', async () => {
  const s = await studio()
  await pay(s, (await checkout(s)).body.url)
  const cancel = vi.spyOn(billing.provider, 'cancel').mockResolvedValue(undefined)
  await Promise.all([remove(s), remove(s)])
  expect(cancel).toHaveBeenCalledTimes(1)
  expect((await plan(s)).cancelAt).toBeNull()
  await s.post('/auth/me/restore')
  await billing.retryCancellations(s.id)
  expect(cancel).toHaveBeenCalledTimes(1)
})
test('provider outage retries while deletion is pending', async () => {
  const s = await studio()
  await pay(s, (await checkout(s)).body.url)
  const cancel = vi.spyOn(billing.provider, 'cancel').mockRejectedValueOnce(new Error('offline'))
  await remove(s)
  expect(cancel).toHaveBeenCalledTimes(1)
  await billing.retryCancellations(s.id)
  await billing.retryCancellations(s.id)
  expect(cancel).toHaveBeenCalledTimes(2)
  const p = await plan(s)
  expect(p.cancelAt).toBeTruthy()
  expect(p.cancelAt).toBe(p.periodEnd)
})
test('a new deletion cancels the same subscription after restore and portal renewal', async () => {
  const s = await studio()
  await pay(s, (await checkout(s)).body.url)
  const cancel = vi.spyOn(billing.provider, 'cancel')
  await remove(s)
  await s.post('/auth/me/restore')
  await (billing.provider as FakeProvider).simulate(cancel.mock.calls[0]![0], 'paid')
  await remove(s)
  expect(cancel).toHaveBeenCalledTimes(2)
  expect((await plan(s)).cancelAt).toBeTruthy()
})
test('a new deletion retries cancellation when the portal renewal webhook is lost', async () => {
  const s = await studio()
  await pay(s, (await checkout(s)).body.url)
  const { externalId } = await w.db.subscription.findUniqueOrThrow({ where: { photographerId: s.id } })
  const active = (await billing.provider.fetch(externalId!))!
  await remove(s)
  await s.post('/auth/me/restore')
  expect((await plan(s)).cancelAt).toBeTruthy()
  await resume(active.id, true)
  const cancel = vi.spyOn(billing.provider, 'cancel').mockRejectedValueOnce(new Error('offline'))
  await remove(s)
  expect.soft(cancel).toHaveBeenCalledWith(active.id)
  await billing.retryCancellations(s.id)
  await billing.retryCancellations(s.id)
  expect(cancel).toHaveBeenCalledTimes(2)
})
test('restore drops failed attempts and retries skip accounts outside deletion', async () => {
  const s = await studio()
  await pay(s, (await checkout(s)).body.url)
  const cancel = vi.spyOn(billing.provider, 'cancel').mockRejectedValueOnce(new Error('offline'))
  await remove(s)
  await s.post('/auth/me/restore')
  expect.soft(await w.db.deletionCancellation.count({ where: { photographerId: s.id } })).toBe(0)
  await w.db.deletionCancellation.createMany({ data: [{ photographerId: s.id, externalId: cancel.mock.calls[0]![0] }], skipDuplicates: true })
  await billing.retryCancellations(s.id)
  expect(cancel).toHaveBeenCalledTimes(1)
  expect((await plan(s)).cancelAt).toBeNull()
})
test.each(['webhook', 'reconcile'])('a renewal during deletion is cancelled once via %s', async (source) => {
  const s = await studio()
  await pay(s, (await checkout(s)).body.url)
  const cancel = vi.spyOn(billing.provider, 'cancel')
  await remove(s)
  const id = cancel.mock.calls[0]![0], scheduled = (await billing.provider.fetch(id))!
  const active = { ...scheduled, cancelAt: null, updatedAt: new Date() }
  const send = () => billing.handle({ id: randomUUID(), type: 'subscription.update', sub: active, pass: null, raw: {} })
  await resume(id, source === 'reconcile')
  if (source === 'reconcile') await billing.reconcile()
  await billing.retryCancellations(s.id)
  await send()
  await billing.retryCancellations(s.id)
  expect(cancel).toHaveBeenCalledTimes(2)
  expect((await plan(s)).cancelAt).toBeTruthy()
})
test('reconcile catches renewal even if the scheduled cancellation webhook was lost', async () => {
  const s = await studio()
  await pay(s, (await checkout(s)).body.url)
  const cancel = vi.spyOn(billing.provider, 'cancel').mockResolvedValueOnce(undefined)
  await remove(s)
  await billing.retryCancellations(s.id)
  expect(cancel).toHaveBeenCalledTimes(1)
  await billing.reconcile()
  await billing.retryCancellations(s.id)
  expect(cancel).toHaveBeenCalledTimes(2)
})
test('a provider read error is distinct from a missing subscription', async () => {
  const provider = new FakeProvider({ client: { get: async () => { throw new Error('offline') } } } as never)
  await expect(provider.fetch('sub')).rejects.toThrow('offline')
})
test.each(['missing', 'canceled', 'scheduled'])('deletion retry accepts a %s subscription after a rejected cancellation', async (state) => {
  const s = await studio()
  await pay(s, (await checkout(s)).body.url)
  const cancel = vi.spyOn(billing.provider, 'cancel').mockRejectedValue(new Error('rejected'))
  const fetch = billing.provider.fetch.bind(billing.provider)
  vi.spyOn(billing.provider, 'fetch').mockImplementationOnce(fetch).mockImplementation(async (id) => {
    const sub = (await fetch(id))!
    return state === 'missing' ? null : { ...sub, status: state === 'canceled' ? 'CANCELED' : 'ACTIVE', cancelAt: state === 'scheduled' ? sub.periodEnd : null }
  })
  await remove(s)
  await billing.retryCancellations(s.id)
  expect(cancel).toHaveBeenCalledTimes(1)
  expect(await w.db.deletionCancellation.count({ where: { photographerId: s.id, retryAt: { not: null } } })).toBe(0)
})
test('deletion letters carry the settings sentence in the API mail copy', () => {
  const line = readFileSync(join(__dirname, '../../web/messages/dictionary.tsv'), 'utf8').split('\n').find((line) => line.startsWith('studio.deleteSubscription\t'))!
  const [, uk, pl, en] = line.split('\t')
  expect(copy).toHaveProperty('deletionSubscription', { uk, pl, en })
})
test('deletion blocks new purchases and cancels a checkout paid during the wait', async () => {
  const s = await studio(), a = await album(s), url = (await checkout(s)).body.url
  await remove(s)
  expect.soft((await checkout(s)).body.error).toBe('deletion_pending')
  expect.soft((await s.post(`/studio/albums/${a.id}/pass`)).body.error).toBe('deletion_pending')
  await pay(s, url)
  await billing.retryCancellations()
  expect((await plan(s)).cancelAt).toBeTruthy()
})
test.each([false, true])('only a paid subscription gets a renewal notice, subscribed=%s', async (subscribed) => {
  const s = await studio(), a = await album(s)
  const order = subscribed ? await checkout(s) : await s.post(`/studio/albums/${a.id}/pass`)
  await pay(s, order.body.url)
  const cancel = vi.spyOn(billing.provider, 'cancel'), sent = vi.spyOn(w.app.get(Notifier), 'send')
  expect((await plan(s)).subscribed).toBe(subscribed)
  await remove(s)
  expect(cancel).toHaveBeenCalledTimes(subscribed ? 1 : 0)
  if (!subscribed) expect((await s.get(`/studio/albums/${a.id}`)).body.passUntil).toBeTruthy()
  const [letter] = sent.mock.calls.find(([job]) => job.kind === 'deletion')!
  for (const locale of ['uk', 'pl', 'en'] as const) {
    const mail = renderMail('deletion', locale, letter.data, { name: 'Test' })
    for (const body of [mail.text, mail.html]) expect(/Підписка|Subskrypcja|Your subscription/.test(body)).toBe(subscribed)
  }
})

test.each([false, true])('registration records only the displayed version, published=%s', async (published) => {
  const termsVersion = '01.01.2030', c = new Client(), email = randomUUID() + '@example.com'
  Object.assign(env, { LEGAL_PUBLISHED: published, LEGAL_DATE: termsVersion })
  const register = (version?: string) => c.post('/auth/register', { email, password, studio: 'Test', locale: 'uk', termsVersion: version })
  if (published) for (const v of [undefined, 'old']) expect((await register(v)).body.error).toBe('terms_changed')
  expect((await register(termsVersion)).status).toBe(201)
  expect(await w.db.photographer.findUniqueOrThrow({ where: { email } })).toMatchObject({ termsAcceptedAt: published ? expect.any(Date) : null, termsVersion: published ? termsVersion : null })
})
test('unsubscribe removes the address and invalidates queued letters even after a fresh subscription', async () => {
  const a = await album(await studio()), g = await guest(a.token), email = 'guest@example.com'
  const subscribe = async () => {
    expect((await g.post(`/g/${a.token}/subscribe`, { email, consent: true })).status).toBe(200)
    return w.db.subscriber.findFirstOrThrow({ where: { albumId: a.id } })
  }
  const { unsubToken } = await subscribe(), transport = new MailTransport(), send = vi.spyOn(transport, 'send').mockResolvedValue(undefined)
  const mail = new MailProcessor(w.db, transport)
  const deliver = (token: string) => mail.run({ kind: 'guestReady', to: email, locale: 'uk', data: {}, unsubToken: token }, randomUUID())
  for (let i = 0; i < 2; i++) expect((await g.post('/unsubscribe/' + unsubToken)).status).toBe(200)
  expect.soft(await w.db.subscriber.count({ where: { albumId: a.id } })).toBe(0)
  await deliver(unsubToken)
  const next = await subscribe()
  await deliver(unsubToken)
  expect(send).not.toHaveBeenCalled()
  await deliver(next.unsubToken)
  await w.db.subscriber.update({ where: { unsubToken: next.unsubToken }, data: { unsubscribed: true } })
  await deliver(next.unsubToken)
  expect(send).toHaveBeenCalledTimes(1)
})

test('a couple invitation preserves the guest opt-out and skips queued notifications', async () => {
  const s = await studio(), a = await album(s), email = 'invite@example.com', unsubToken = randomUUID()
  await w.db.subscriber.create({ data: { albumId: a.id, email, locale: 'uk', unsubToken, unsubscribed: true } })
  const invite = vi.spyOn(w.app.get(Notifier), 'send')
  expect((await s.post(`/studio/albums/${a.id}/invite`, { email })).status).toBe(200)
  expect(invite).toHaveBeenCalledWith(expect.objectContaining({ kind: 'coupleInvite', to: email }), expect.any(String))
  expect.soft(await w.db.subscriber.findUniqueOrThrow({ where: { unsubToken } })).toMatchObject({ role: 'COUPLE', unsubscribed: true })
  const transport = new MailTransport(), send = vi.spyOn(transport, 'send').mockResolvedValue(undefined)
  await new MailProcessor(w.db, transport).run({ kind: 'guestReady', to: email, locale: 'uk', data: {}, unsubToken }, randomUUID())
  expect(send).not.toHaveBeenCalled()
})

test.each(['webhook', 'reconcile'])('a second subscription renewed during deletion is cancelled again via %s', async (source) => {
  const s = await studio(), first = await checkout(s), second = await checkout(s)
  await pay(s, first.body.url)
  const cancel = vi.spyOn(billing.provider, 'cancel')
  await remove(s)
  await pay(s, second.body.url)
  await billing.retryCancellations(s.id)
  expect(cancel).toHaveBeenCalledTimes(2)
  const id = cancel.mock.calls[1]![0], scheduled = (await billing.provider.fetch(id))!
  const active = { ...scheduled, cancelAt: null, updatedAt: new Date(scheduled.updatedAt.getTime() + 1) }
  const send = (updatedAt: Date) => billing.handle({ id: randomUUID(), type: 'subscription.update', sub: { ...active, updatedAt }, pass: null, raw: {} })
  await send(new Date(scheduled.updatedAt.getTime() - 1))
  await send(scheduled.updatedAt)
  await billing.retryCancellations(s.id)
  expect(cancel).toHaveBeenCalledTimes(2)
  await resume(id, source === 'reconcile')
  if (source === 'reconcile') await billing.reconcile()
  await billing.retryCancellations(s.id)
  expect(cancel).toHaveBeenCalledTimes(3)
  await send(active.updatedAt)
  await billing.retryCancellations(s.id)
  expect(cancel.mock.calls.map(([key]) => key)).toEqual([cancel.mock.calls[0]![0], id, id])
})

test.each([false, true])('late scheduled cancellation during an outage still checks the current renewal, second=%s', async (second) => {
  const s = await studio(), first = await checkout(s), extra = second && await checkout(s)
  await pay(s, first.body.url)
  const cancel = vi.spyOn(billing.provider, 'cancel')
  await remove(s)
  if (extra) await pay(s, extra.body.url)
  await billing.retryCancellations(s.id)
  await billing.retryCancellations(s.id)
  const id = cancel.mock.calls.at(-1)![0], scheduled = (await billing.provider.fetch(id))!
  const late = () => billing.handle({ id: randomUUID(), type: 'subscription.scheduled_cancel', sub: scheduled, pass: null, raw: {} })
  await resume(id, true)
  const read = vi.spyOn(billing.provider, 'fetch').mockRejectedValueOnce(new Error('offline'))
  await late()
  await billing.retryCancellations(s.id)
  expect.soft(read).toHaveBeenCalledWith(id)
  expect(cancel.mock.calls.filter(([key]) => key === id)).toHaveLength(1)
  await late()
  await billing.retryCancellations(s.id)
  await late()
  await billing.retryCancellations(s.id)
  expect(cancel.mock.calls.filter(([key]) => key === id)).toHaveLength(2)
})
test('a renewal delivered before cancel returns requires another provider check', async () => {
  const s = await studio()
  await pay(s, (await checkout(s)).body.url)
  const run = billing.provider.cancel.bind(billing.provider)
  const cancel = vi.spyOn(billing.provider, 'cancel').mockImplementationOnce(async (id) => {
    await run(id)
    await resume(id)
  })
  const fetch = vi.spyOn(billing.provider, 'fetch')
  await remove(s)
  await billing.retryCancellations(s.id)
  await billing.retryCancellations(s.id)
  expect(cancel).toHaveBeenCalledTimes(2)
  expect(fetch).toHaveBeenCalledTimes(3)
  expect(await billing.retryCancellations(s.id)).toBe(0)
})
test('an already scheduled subscription needs only a provider check', async () => {
  const s = await studio()
  await pay(s, (await checkout(s)).body.url)
  const { externalId } = await w.db.subscription.findUniqueOrThrow({ where: { photographerId: s.id } })
  await billing.provider.cancel(externalId!)
  const cancel = vi.spyOn(billing.provider, 'cancel')
  await remove(s)
  await billing.reconcile()
  expect(await billing.retryCancellations(s.id)).toBe(1)
  expect(cancel).not.toHaveBeenCalled()
})
