import { execFileSync } from 'node:child_process'
import { writeFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import { albumPrefix, Storage } from '../src/core/storage'
import { FakeProvider } from '../src/billing/fake'
import { BillingService } from '../src/billing/billing.service'
import { CronTasks } from '../src/jobs/cron'
import { RedisService } from '../src/core/redis'
import { CARD_DESIGNS } from '@app/shared'
import { album, Client, describeFile, guest, jpeg, start, studio, until, upload } from './world'

let w: Awaited<ReturnType<typeof start>>
beforeAll(async () => { w = await start({ workers: true }) })
afterAll(async () => { await w.stop() })

test('a template carries settings to new albums and leaves the event itself out', async () => {
  const s = await studio(), a = await album(s), path = `/studio/albums/${a.id}`
  await w.db.subscription.update({ where: { photographerId: s.id }, data: { planId: 'pro', status: 'ACTIVE' } })
  await s.put(path, { premoderate: true, comments: false, wishes: false, download: 'ORIGINAL', downloadScope: 'GUESTS', watermark: true, selectionLimit: 80, guestAlbumGb: 35, videoSeconds: 90, expiresAt: '2030-01-01' })
  await s.put(`${path}/pin`, { pin: '4821' })
  expect((await s.get('/auth/me')).body.template).toBeNull()
  expect((await s.put(`${path}/template`, {})).status).toBe(200)
  expect((await s.get('/auth/me')).body.template).toMatchObject({ locale: 'uk' })
  const b = await album(s), full = (await s.get(`/studio/albums/${b.id}`)).body
  expect(full).toMatchObject({ premoderate: true, comments: false, wishes: false, download: 'ORIGINAL', downloadScope: 'GUESTS', watermark: true, selectionLimit: 80, guestAlbumGb: 35, videoSeconds: 90, hasPin: false, expiresAt: null, faceSearchMode: 'off' })
  // Someone else starts clean, and removing it brings the defaults back.
  expect((await (await studio()).get('/auth/me')).body.template).toBeNull()
  await s.del(`${path}/template`)
  expect((await s.get(`/studio/albums/${(await album(s)).id}`)).body).toMatchObject({ premoderate: false, comments: true, guestAlbumGb: 20, videoSeconds: 60 })
})
test('taking the access from one of the couple leaves the other one in and kills the old link', async () => {
  const s = await studio(), a = await album(s), path = `/studio/albums/${a.id}`, one = new Client(), two = new Client()
  expect((await one.post(`/g/${a.token}/join`, { invite: a.invite, name: 'Леся' })).status).toBe(200); expect((await two.post(`/g/${a.token}/join`, { invite: a.invite })).status).toBe(200)
  const list = (await s.get(`${path}/couple`)).body
  expect(list.map((g: { name: string | null }) => g.name)).toEqual(['Леся', null])
  const role = async (c: Client) => (await c.get(`/g/${a.token}`)).body.viewer.role
  expect((await s.del(`${path}/couple/${list[1].id}`)).status).toBe(200)
  expect([await role(one), await role(two)]).toEqual(['COUPLE', 'GUEST'])
  expect((await two.post(`/g/${a.token}/join`, { invite: a.invite })).status).toBe(400)
  const rotated = (await s.get(path)).body.invite
  expect((await s.del(`${path}/couple/${list[1].id}`)).status).toBe(404) // already a guest
  const g = await guest(a.token, 'Гість'), row = await w.db.guest.findFirstOrThrow({ where: { albumId: a.id, name: 'Гість' } })
  expect((await s.del(`${path}/couple/${row.id}`)).status).toBe(404); expect(await role(g)).toBe('GUEST')
  expect((await s.get(path)).body.invite).toBe(rotated)
})
test('the guest knows in advance how many files are left', async () => {
  const s = await studio(), a = await album(s), g = await guest(a.token), left = async () => (await g.get(`/g/${a.token}`)).body.viewer.filesLeft
  expect(await left()).toBe(300)
  await upload(g, `/g/${a.token}`, await jpeg()); expect(await left()).toBe(299)
  await w.db.guest.updateMany({ where: { albumId: a.id }, data: { files: 300 } }); expect(await left()).toBe(0)
})
/** Read the way a phone does, with an independent decoder (QR_PYTHON: any Python with cv2, as in qr-style.test.ts). The older QRCodeDetector misses about one good card in 360. */
const read = (file: string) => execFileSync(process.env.QR_PYTHON ?? join(__dirname, '../../../services/faces/.venv/bin/python'), ['-c', 'import sys, cv2\nprint(cv2.QRCodeDetectorAruco().detectAndDecode(cv2.imread(sys.argv[1]))[0])', file]).toString()
test('every card opens as one page of its size and the code on it is readable', async () => {
  const s = await studio(), a = await album(s), dir = mkdtempSync(join(tmpdir(), 'card-'))
  await upload(s, `/studio/albums/${a.id}`, await jpeg()); await until(async () => (await s.get(`/studio/albums/${a.id}`)).body.cover)
  const link = (await s.get(`/studio/albums/${a.id}`)).body, cookie = [...s.jar].map(([k, v]) => `${k}=${v}`).join('; ')
  const width = { A6: 298, A5: 420, A3: 842, sheet: 595 }
  for (const [size, pt] of Object.entries(width)) for (const design of CARD_DESIGNS) {
    const r = await fetch(`http://127.0.0.1:${process.env.PORT}/api/studio/albums/${a.id}/card.pdf?size=${size}&design=${design}`, { headers: { cookie } }), f = join(dir, `${size}-${design}`)
    writeFileSync(`${f}.pdf`, Buffer.from(await r.arrayBuffer()))
    const info = execFileSync('pdfinfo', [`${f}.pdf`]).toString()
    expect(info, `${size} ${design}`).toMatch(/Pages:\s+1\n/); expect(Math.round(Number(/Page size:\s+([\d.]+)/.exec(info)![1]))).toBe(pt)
    if (size === 'A6') { execFileSync('pdftoppm', ['-png', '-singlefile', '-r', '200', `${f}.pdf`, f]); expect(read(`${f}.png`), design).toContain(link.token) }
  }
  expect((await s.get(`/studio/albums/${a.id}/card.pdf?size=huge&design=none`)).status).toBe(200)
})

test.each(['reset', 'revoke'])('join rechecks the invitation after %s commits', async (action) => {
  const s = await studio(), a = await album(s), path = `/studio/albums/${a.id}`, base = `/g/${a.token}`
  const target = new Client(), other = new Client()
  for (const c of [target, other]) expect((await c.post(`${base}/join`, { invite: a.invite })).status).toBe(200)
  const [first] = (await s.get(`${path}/couple`)).body
  const joining = action === 'reset' ? new Client() : target
  const redis = w.app.get(RedisService), limit = redis.limit.bind(redis)
  const gate = vi.spyOn(redis, 'limit').mockImplementationOnce(async (...args) => {
    await limit(...args)
    const r = action === 'reset' ? await s.post(`${path}/invite/reset`) : await s.del(`${path}/couple/${first.id}`)
    expect(r.status).toBe(200)
  })
  try {
    const r = await joining.post(`${base}/join`, { invite: a.invite, name: action === 'reset' ? 'Леся' : null })
    expect(r).toMatchObject({ status: 400, body: { error: 'link_expired' } })
    expect(r.headers.getSetCookie()).toEqual([])
    expect(await w.db.guest.count({ where: { albumId: a.id } })).toBe(2)
    expect((await target.get(base)).body.viewer.role).toBe('GUEST')
    expect((await other.get(base)).body.viewer.role).toBe(action === 'reset' ? 'GUEST' : 'COUPLE')
  } finally { gate.mockRestore() }
})

const blocked = async (table: string, count: number) => until(async () => {
  const rows = await w.db.$queryRaw<{ query: string }[]>`SELECT query FROM pg_stat_activity
    WHERE datname = current_database() AND cardinality(pg_blocking_pids(pid)) > 0`
  return rows.filter((r) => r.query.includes(`"${table}"`)).length === count
}, 3000)

test.each(['Леся', 'Тарас'])('ordinary session for %s can commit while join claims Леся on the same album', async (name) => {
  const a = await album(await studio()), base = `/g/${a.token}`, joining = await guest(a.token), ordinary = new Client()
  const pending: ReturnType<Client['post']>[] = []
  try {
    await w.db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM "Guest" WHERE "albumId" = ${a.id}::uuid FOR UPDATE`
      pending.push(joining.post(`${base}/join`, { invite: a.invite, name: 'Леся' }))
      await blocked('Guest', 1)
      // The new session's foreign-key check must pass while join still holds Album.
      pending.push(ordinary.post(`${base}/session`, { name }))
      await until(() => w.db.guest.findFirst({ where: { albumId: a.id, name } }), 3000)
    })
  } finally { await Promise.all(pending) }
  const joined = name === 'Леся' ? 'Леся 2' : 'Леся'
  expect(await Promise.all(pending)).toMatchObject([{ status: 200, body: { name: joined } }, { status: 200, body: { name } }])
  expect((await joining.get(base)).body.viewer).toMatchObject({ role: 'COUPLE', name: joined })
  expect((await ordinary.get(base)).body.viewer).toMatchObject({ role: 'GUEST', name })
})

test('join holds Album ahead of reset, uploads and wishes while waiting for Guest', async () => {
  const s = await studio(), a = await album(s), g = await guest(a.token), base = `/g/${a.token}`, path = `/studio/albums/${a.id}`
  const file = describeFile(await jpeg()), pending: ReturnType<Client['post']>[] = []
  try {
    await w.db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM "Guest" WHERE "albumId" = ${a.id}::uuid FOR UPDATE`
      pending.push(g.post(`${base}/join`, { invite: a.invite }))
      await blocked('Guest', 1)
      pending.push(s.post(`${path}/invite/reset`), g.post(`${base}/uploads`, { files: [file] }), g.post(`${base}/wishes`, Buffer.alloc(1000)))
      await blocked('Album', 3)
    })
  } finally { await Promise.all(pending) }
  expect((await Promise.all(pending)).map((r) => r.status)).toEqual([200, 200, 200, 201])
  await s.put(`${path}/pin`, { pin: '4821' })
  expect((await g.get(base)).body).toMatchObject({ pinRequired: true, viewer: { role: 'GUEST', name: 'Оля' } })
})

test('account cleanup waits for the provider and does not repeat an accepted cancellation', async () => {
  const s = await studio(), worker = w.worker!.app, cron = worker.get(CronTasks)
  const { body } = await s.post('/studio/billing/checkout', { planId: 'start', interval: 'month' })
  await s.post('/fake-billing/pay', { id: new URL(body.url).searchParams.get('id') })
  const { externalId } = await w.db.subscription.findUniqueOrThrow({ where: { photographerId: s.id } })
  const cancel = vi.spyOn(worker.get(BillingService).provider, 'cancel').mockRejectedValueOnce(new Error('offline'))
  try {
    await w.db.photographer.update({ where: { id: s.id }, data: { deleteAfter: new Date(0) } })
    const cleanup = () => cron.cleanup('account', { photographerId: s.id })
    await expect(cleanup()).rejects.toThrow('cancellation still pending')
    expect(await w.db.photographer.count({ where: { id: s.id } })).toBe(1)
    await cron.run('cancellations')
    await cleanup()
    expect(cancel.mock.calls.filter(([id]) => id === externalId)).toHaveLength(2)
    expect(await w.db.photographer.count({ where: { id: s.id } })).toBe(0)
  } finally { cancel.mockRestore() }
})

async function dueAccount(extra = false) {
  const s = await studio(), worker = w.worker!.app, storage = worker.get(Storage)
  const { body } = await s.post('/studio/billing/checkout', { planId: 'start', interval: 'month' })
  const second = extra && await s.post('/studio/billing/checkout', { planId: 'start', interval: 'month' })
  await s.post('/fake-billing/pay', { id: new URL(body.url).searchParams.get('id') })
  const ids = [(await album(s)).id, (await album(s)).id]
  const keys = ids.map((id) => albumPrefix(id) + 'test')
  for (const key of keys) await storage.put('originals', key, Buffer.from('test'), 'text/plain')
  await w.db.photographer.update({ where: { id: s.id }, data: { deleteAfter: new Date(0) } })
  const billing = worker.get(BillingService)
  if (second) {
    await billing.requestDeletion(s.id)
    await s.post('/fake-billing/pay', { id: new URL(second.body.url).searchParams.get('id') })
    await billing.retryCancellations(s.id)
    await billing.retryCancellations(s.id)
  }
  return { s, storage, keys, billing, cleanup: () => worker.get(CronTasks).cleanup('account', { photographerId: s.id }) }
}
test('restore during provider cancellation preserves all albums and files', async () => {
  const { s, storage, keys, cleanup } = await dueAccount()
  const cancel = vi.spyOn(w.worker!.app.get(BillingService).provider, 'cancel').mockImplementation(async () => {
    expect((await s.post('/auth/me/restore')).status).toBe(200)
  })
  try {
    await cleanup()
    expect(cancel).toHaveBeenCalledOnce()
    expect.soft(await w.db.album.count({ where: { photographerId: s.id, deletedAt: null } })).toBe(2)
    for (const key of keys) expect.soft(await storage.size('originals', key)).toBe(4)
  } finally { cancel.mockRestore() }
})
test('account cleanup marks all albums before file removal and refuses restore', async () => {
  const { s, storage, cleanup } = await dueAccount()
  const { token } = await w.db.album.findFirstOrThrow({ where: { photographerId: s.id } }), g = await guest(token)
  const stop = vi.spyOn(storage, 'removePrefix').mockRejectedValueOnce(new Error('interrupted'))
  try {
    await expect(cleanup()).rejects.toThrow('interrupted')
    expect.soft(await w.db.album.count({ where: { photographerId: s.id, deletedAt: { not: null } } })).toBe(2)
    expect((await s.post('/auth/me/restore')).body.error).toBe('deletion_started')
    expect((await g.post(`/g/${token}/uploads`)).status).toBe(404)
    const created = await s.post('/studio/albums', { nameA: 'Anna', nameB: 'Jan', eventDate: '2026-08-15' })
    expect.soft(created.body.error).toBe('deletion_started')
    expect(await w.db.album.count({ where: { photographerId: s.id } })).toBe(2)
  } finally { stop.mockRestore() }
})
test('account cleanup resumes after one album is gone', async () => {
  const { s, storage, keys, cleanup } = await dueAccount()
  const remove = storage.removePrefix.bind(storage)
  let albums = 0
  const stop = vi.spyOn(storage, 'removePrefix').mockImplementation(async (bucket, prefix) => {
    if (bucket === 'media' && ++albums === 2) throw new Error('interrupted')
    return remove(bucket, prefix)
  })
  try {
    await expect(cleanup()).rejects.toThrow('interrupted')
    expect(await w.db.album.count({ where: { photographerId: s.id } })).toBe(1)
    expect.soft((await s.post('/auth/me/restore')).status).toBe(409)
    await cleanup()
    expect(await w.db.photographer.count({ where: { id: s.id } })).toBe(0)
    for (const key of keys) expect(await storage.size('originals', key)).toBeNull()
  } finally { stop.mockRestore() }
})

test.each(['primary', 'second'])('account cleanup checks the %s subscription for a renewal without a webhook', async (which) => {
  const { s, billing, cleanup } = await dueAccount(true)
  const { externalId } = await w.db.subscription.findUniqueOrThrow({ where: { photographerId: s.id } })
  const receipts = await w.db.deletionCancellation.findMany({ where: { photographerId: s.id, retryAt: null } })
  expect(receipts).toHaveLength(2)
  const id = which === 'primary' ? externalId! : receipts.find((r) => r.externalId !== externalId)!.externalId
  if (which === 'primary') await w.db.deletionCancellation.delete({ where: { externalId: id } })
  const webhook = vi.spyOn(w.app.get(BillingService), 'handle').mockResolvedValueOnce('ignored')
  try { await (billing.provider as FakeProvider).simulate(id, 'paid') } finally { webhook.mockRestore() }
  const cancel = vi.spyOn(billing.provider, 'cancel')
  try {
    await cleanup()
    expect(cancel.mock.calls).toEqual([[id]])
    expect(await w.db.photographer.count({ where: { id: s.id } })).toBe(0)
  } finally { cancel.mockRestore() }
})

test.each(['fetch', 'cancel'] as const)('account cleanup keeps albums and files when the provider rejects %s', async (operation) => {
  const { s, storage, keys, billing, cleanup } = await dueAccount()
  await billing.requestDeletion(s.id)
  const read = billing.provider.fetch.bind(billing.provider)
  const fetch = vi.spyOn(billing.provider, 'fetch').mockImplementation(async (id) => {
    if (operation === 'fetch') throw new Error('offline')
    return { ...(await read(id))!, cancelAt: null }
  })
  const cancel = vi.spyOn(billing.provider, 'cancel').mockRejectedValue(new Error('refused'))
  try {
    await expect(cleanup()).rejects.toThrow()
    expect(await w.db.photographer.count({ where: { id: s.id, deletionStartedAt: null } })).toBe(1)
    expect(await w.db.album.count({ where: { photographerId: s.id, deletedAt: null } })).toBe(2)
    for (const key of keys) expect(await storage.size('originals', key)).toBe(4)
  } finally { fetch.mockRestore(); cancel.mockRestore() }
  await cleanup()
  expect(await w.db.photographer.count({ where: { id: s.id } })).toBe(0)
})

test.each(['missing', 'canceled'])('account cleanup accepts a %s subscription even with a future retry', async (state) => {
  const { s, billing, cleanup } = await dueAccount()
  const { externalId } = await w.db.subscription.findUniqueOrThrow({ where: { photographerId: s.id } })
  const sub = (await billing.provider.fetch(externalId!))!
  await w.db.deletionCancellation.create({ data: { photographerId: s.id, externalId: sub.id, retryAt: new Date(Date.now() + 60_000) } })
  const fetch = vi.spyOn(billing.provider, 'fetch').mockResolvedValue(state === 'missing' ? null : { ...sub, status: 'CANCELED' })
  const cancel = vi.spyOn(billing.provider, 'cancel')
  try {
    await cleanup()
    expect(fetch).toHaveBeenCalledOnce()
    expect(cancel).not.toHaveBeenCalled()
    expect(await w.db.photographer.count({ where: { id: s.id } })).toBe(0)
  } finally { fetch.mockRestore(); cancel.mockRestore() }
})

test('final deletion blocks studio and Lightroom writes while allowing reads and logout', async () => {
  const s = await studio(), a = await album(s), key = (await s.post('/studio/lightroom')).body.key
  await w.db.photographer.update({ where: { id: s.id }, data: { deleteAfter: new Date(0), deletionStartedAt: new Date() } })
  expect((await s.get('/auth/me')).status).toBe(200)
  for (const response of [
    await s.post('/studio/lightroom'),
    await s.post('/studio/brand/logo', await jpeg()),
    await s.post('/studio/albums', {}),
    await s.post('/lightroom/albums/' + a.id + '/photos', {}, { authorization: 'Bearer ' + key }),
  ]) expect.soft(response).toMatchObject({ status: 409, body: { error: 'deletion_started' } })
  expect((await s.post('/auth/logout')).status).toBe(200)
})
test('a logo uploaded across the start of deletion is discarded', async () => {
  const s = await studio(), storage = w.app.get(Storage), put = storage.put.bind(storage)
  const upload = vi.spyOn(storage, 'put').mockImplementationOnce(async (...args) => {
    await put(...args)
    await w.db.photographer.update({ where: { id: s.id }, data: { deleteAfter: new Date(0), deletionStartedAt: new Date() } })
  })
  try {
    expect.soft((await s.post('/studio/brand/logo', await jpeg())).body.error).toBe('deletion_started')
    expect.soft(await storage.size('media', upload.mock.calls[0]![1])).toBeNull()
    expect((await w.db.brand.findUniqueOrThrow({ where: { photographerId: s.id } })).logoKey).toBeNull()
  } finally { upload.mockRestore() }
})
