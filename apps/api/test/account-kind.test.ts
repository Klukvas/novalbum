/* eslint-disable @typescript-eslint/no-explicit-any -- responses are read loosely in tests */
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { Quota } from '../src/core/quota'
import { Client, start, studio } from './world'

let w: Awaited<ReturnType<typeof start>>
beforeAll(async () => { w = await start({ workers: false }) })
afterAll(async () => { await w.stop() })

const signUp = async (extra: Record<string, unknown>) => {
  const c = new Client(), r = await c.post('/auth/register', { email: `k-${randomUUID()}@example.com`, password: 'correct horse battery', studio: 'Леся і Тарас', locale: 'uk', ...extra })
  return Object.assign(c, { status: r.status, body: r.body, me: async () => (await c.get('/auth/me')).body })
}
const make = (c: Client) => c.post('/studio/albums', { nameA: 'Соломія', nameB: 'Тарас', eventDate: '2026-08-15' })

test('sign-up keeps the choice; a page from before the question sends none and the account stays without one', async () => {
  const host = await signUp({ kind: 'EVENT' }), photographer = await signUp({ kind: 'PHOTOGRAPHER' }), old = await signUp({}), oldOwn = await signUp({ own: true })
  for (const c of [host, photographer, old, oldOwn]) expect(c.status).toBe(201)
  expect((await host.me()).kind).toBe('EVENT')
  expect((await host.me()).brand.leadMode).toBe('OFF')
  expect((await photographer.me()).kind).toBe('PHOTOGRAPHER')
  expect((await photographer.me()).brand.leadMode).toBe('FORM')
  expect(await old.me()).toMatchObject({ kind: null, brand: { leadMode: 'FORM' } })
  // The release before this one sent only `own` from ?for=event: still no enquiry button, and no kind.
  expect(await oldOwn.me()).toMatchObject({ kind: null, brand: { leadMode: 'OFF' } })
  for (const kind of ['event', 'GUEST', '', null, 1]) expect((await signUp({ kind })).status).toBe(400)
})

test('settings change the kind and nothing else; there is no way back to none', async () => {
  const s = await studio(), before = (await s.get('/auth/me')).body
  expect(before.kind).toBeNull()
  expect((await s.put('/auth/me', { kind: 'EVENT' })).status).toBe(200)
  const after = (await s.get('/auth/me')).body
  expect(after.kind).toBe('EVENT')
  const { kind: _a, ...was } = before, { kind: _b, ...now } = after
  expect(now).toEqual(was)
  expect((await s.put('/auth/me', { kind: 'PHOTOGRAPHER' })).status).toBe(200)
  expect((await s.get('/auth/me')).body.kind).toBe('PHOTOGRAPHER')
  for (const kind of [null, 'NONE']) expect((await s.put('/auth/me', { kind })).status).toBe(400)
  // Other fields still save alongside, and the country rule still runs for them.
  expect((await s.put('/auth/me', { kind: 'EVENT', locale: 'pl' })).status).toBe(200)
  expect((await s.get('/auth/me')).body).toMatchObject({ kind: 'EVENT', locale: 'pl', country: before.country })
})

test('the kind changes no right, plan, price or limit', async () => {
  const host = await signUp({ kind: 'EVENT' }), photographer = await signUp({ kind: 'PHOTOGRAPHER' }), old = await signUp({})
  const pick = (m: any) => ({ plan: m.plan, plans: m.plans, pass: m.pass, usedBytes: m.usedBytes, albums: m.albums, facesAvailable: m.facesAvailable })
  const [a, b, c] = await Promise.all([host.me(), photographer.me(), old.me()])
  expect(pick(a)).toEqual(pick(b))
  expect(pick(a)).toEqual(pick(c))
  const quota = w.app.get(Quota), limits = async (id: string) => { const q = await quota.for(id); return { plan: q.plan.id, bytes: q.plan.bytes, albums: q.plan.albums, readOnly: q.readOnly } }
  expect(await limits(a.id)).toEqual(await limits(b.id))
  expect(await limits(a.id)).toEqual(await limits(c.id))
  // The same album limit answers everybody the same way.
  const answers = []
  for (const s of [host, photographer, old]) { const runs = []; for (let i = 0; i < (a.plan.albums ?? 1) + 1; i++) runs.push((await make(s)).status); answers.push(runs) }
  expect(answers[0]).toEqual(answers[1])
  expect(answers[0]).toEqual(answers[2])
  // A host's album is the same album: the partner gets the couple's invitation, the guests the same link.
  const id = (await host.get('/studio/albums')).body[0].id, full = (await host.get(`/studio/albums/${id}`)).body
  expect(full.invite).toMatch(/[?&]i=/)
  expect(full.link).toMatch(/\/a\/[\w-]+$/)
})
