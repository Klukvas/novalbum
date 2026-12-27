import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { Storage } from '../src/core/storage'
import { UploadService } from '../src/media/upload.service'
import { album, Client, describeFile, guest, jpeg, sendParts, start, studio, upload } from './world'

let w: Awaited<ReturnType<typeof start>>
beforeAll(async () => { w = await start({ workers: false }) })
afterAll(() => w.stop())
const used = async (id: string) => Number((await w.db.photographer.findUniqueOrThrow({ where: { id } })).usedBytes)

describe('uploads', () => {
  test('single PUT: bytes land in storage, quota is reserved once, repeats are harmless', async () => {
    const s = await studio(), a = await album(s), base = `/studio/albums/${a.id}`, data = await jpeg()
    const { plan, file } = await upload(s, base, data)
    expect(plan.action).toBe('put')
    expect(await w.app.get(Storage).size('originals', `a/${a.id}/o/${file.id}`)).toBe(data.length)
    expect(await used(s.id)).toBe(data.length)
    // same file id again, and the same content under a new id
    for (const f of [file, describeFile(data, 'copy.jpg')]) expect((await s.post(`${base}/uploads`, { files: [f] })).body[0]).toMatchObject({ id: f.id, action: 'done', duplicate: true, photoId: file.id })
    expect((await s.post(`${base}/uploads/${file.id}/complete`)).status).toBe(200)
    expect(await used(s.id)).toBe(data.length)
    expect(await w.db.photo.count({ where: { albumId: a.id } })).toBe(1)
  })

  test('multipart resumes from what the storage already has', async () => {
    const s = await studio(), a = await album(s), base = `/studio/albums/${a.id}`
    const data = Buffer.concat([await jpeg(), Buffer.alloc(20_000_000, 7)]), file = describeFile(data)
    const first = (await s.post(`${base}/uploads`, { files: [file] })).body[0]
    expect(first).toMatchObject({ action: 'multipart', partCount: 3, done: [] })
    await sendParts(s, base, first, data, [1, 3])
    const early = await s.post(`${base}/uploads/${file.id}/complete`)
    expect(early.status).toBe(409)
    expect(early.body).toMatchObject({ error: 'parts_missing', missing: [2] })
    // The page was closed. The same file picked again gets a new client id and still resumes.
    const again = (await s.post(`${base}/uploads`, { files: [describeFile(data, 'renamed.jpg')] })).body[0]
    expect(again).toMatchObject({ action: 'multipart', photoId: file.id, done: [1, 3] })
    expect(await used(s.id)).toBe(data.length)
    await sendParts(s, base, again, data)
    expect((await s.post(`${base}/uploads/${file.id}/complete`)).body.status).toBe('PROCESSING')
    expect(await w.app.get(Storage).size('originals', `a/${a.id}/o/${file.id}`)).toBe(data.length)
  })

  test('parallel init of the same content reserves quota once', async () => {
    const s = await studio(), a = await album(s), data = await jpeg()
    const r = await Promise.all(Array.from({ length: 8 }, () => s.post(`/studio/albums/${a.id}/uploads`, { files: [describeFile(data)] })))
    expect(new Set(r.map((x) => x.body[0].photoId)).size).toBe(1)
    expect(await used(s.id)).toBe(data.length)
  })

  test('cancel and abandoned uploads give quota back', async () => {
    const s = await studio(), a = await album(s), g = await guest(a.token), data = await jpeg()
    const f = describeFile(data)
    await g.post(`/g/${a.token}/uploads`, { files: [f] })
    expect(await used(s.id)).toBe(data.length)
    await g.del(`/g/${a.token}/uploads/${f.id}`)
    expect(await used(s.id)).toBe(0)
    const f2 = describeFile(data)
    await g.post(`/g/${a.token}/uploads`, { files: [f2] })
    await w.db.photo.update({ where: { id: f2.id }, data: { createdAt: new Date(Date.now() - 4 * 86_400_000) } })
    const stale = await w.db.photo.findMany({ where: { id: f2.id } })
    await w.app.get(UploadService).discard(stale[0]!)
    expect(await used(s.id)).toBe(0)
    expect(Number((await w.db.guest.findFirstOrThrow({ where: { albumId: a.id } })).bytes)).toBe(0)
  })

  test('rejects what cannot be processed with a reason per file', async () => {
    const s = await studio(), a = await album(s), g = await guest(a.token)
    const data = await jpeg()
    const files = [{ ...describeFile(data, 'doc.pdf', 'application/pdf') }, { ...describeFile(await jpeg()), size: 200_000_000 }, { ...describeFile(await jpeg(), 'v.mp4', 'video/mp4'), size: 400_000_000 }]
    expect((await g.post(`/g/${a.token}/uploads`, { files })).body.map((p: { reason: string }) => p.reason)).toEqual(['unsupported_type', 'photo_too_large', 'video_too_large'])
    expect(await used(s.id)).toBe(0)
  })
})

describe('quota', () => {
  test('at 100% the photographer is stopped, guests still have 10%, nobody overshoots', async () => {
    const s = await studio(), a = await album(s), g = await guest(a.token)
    const plan = await w.db.plan.findUniqueOrThrow({ where: { id: 'trial' } })
    const files = await Promise.all(Array.from({ length: 6 }, () => jpeg(100_000)))
    const size = Math.max(...files.map((f) => f.length))
    await w.db.photographer.update({ where: { id: s.id }, data: { usedBytes: plan.bytes - BigInt(size) } })
    const r = await Promise.all(files.map((f) => s.post(`/studio/albums/${a.id}/uploads`, { files: [describeFile(f)] })))
    const actions = r.map((x) => x.body[0])
    expect(actions.filter((x) => x.action === 'put')).toHaveLength(1)
    expect(actions.filter((x) => x.reason === 'quota_exceeded')).toHaveLength(5)
    expect(BigInt(await used(s.id))).toBeLessThanOrEqual(plan.bytes)
    expect((await g.post(`/g/${a.token}/uploads`, { files: [describeFile(await jpeg())] })).body[0].action).toBe('put')
    await w.db.photographer.update({ where: { id: s.id }, data: { usedBytes: (plan.bytes * 11n) / 10n } })
    expect((await g.post(`/g/${a.token}/uploads`, { files: [describeFile(await jpeg())] })).body[0].reason).toBe('album_full')
  })
  test('per guest and per album guest limits', async () => {
    const s = await studio(), a = await album(s), g = await guest(a.token)
    await w.db.guest.updateMany({ where: { albumId: a.id }, data: { files: 300 } })
    expect((await g.post(`/g/${a.token}/uploads`, { files: [describeFile(await jpeg())] })).body[0].reason).toBe('guest_limit')
    await w.db.album.update({ where: { id: a.id }, data: { guestUsedBytes: 20_000_000_000n } })
    expect((await g.post(`/g/${a.token}/uploads`, { files: [describeFile(await jpeg())] })).body[0].reason).toBe('guest_limit')
    await w.db.guest.updateMany({ where: { albumId: a.id }, data: { files: 0 } })
    expect((await g.post(`/g/${a.token}/uploads`, { files: [describeFile(await jpeg())] })).body[0].reason).toBe('album_guest_limit')
    expect(Number((await w.db.guest.findFirstOrThrow({ where: { albumId: a.id } })).files)).toBe(0)
    expect(await used(s.id)).toBe(0)
  })
})

describe('access', () => {
  test('one photographer never reaches another photographer’s album', async () => {
    const s = await studio(), other = await studio(), a = await album(s)
    for (const [m, p] of [['GET', ''], ['PUT', ''], ['DELETE', ''], ['GET', '/photos'], ['POST', '/uploads'], ['GET', '/reports'], ['GET', '/selection'], ['GET', '/qr.svg'], ['GET', '/card.pdf'], ['PUT', '/template'], ['DELETE', '/template'], ['GET', '/couple'], ['DELETE', '/couple/01900000-0000-7000-8000-000000000000'], ['POST', '/imports'], ['POST', '/pass'], ['POST', '/invite'], ['POST', '/announce'], ['POST', '/exports'], ['PUT', '/faces'], ['GET', '/decisions'], ['POST', '/moderate']] as const) {
      expect((await other.req(m, `/studio/albums/${a.id}${p}`, m === 'GET' ? undefined : {})).status, `${m} ${p}`).toBe(404)
      expect((await new Client().req(m, `/studio/albums/${a.id}${p}`, m === 'GET' ? undefined : {})).status, `${m} ${p}`).toBe(401)
    }
  })
  test('guest cookies are signed, bound to one album, and cannot delete others’ files', async () => {
    const s = await studio(), a = await album(s), g1 = await guest(a.token), g2 = await guest(a.token), data = await jpeg()
    const s2 = await studio(), b = await album(s2)
    const { file } = await upload(g1, `/g/${a.token}`, data)
    expect((await g2.del(`/g/${a.token}/photos/${file.id}`)).status).toBe(404)
    expect((await g2.del(`/g/${a.token}/uploads/${file.id}`)).status).toBe(404)
    // cookie of album A replayed under album B's cookie name
    const thief = new Client()
    thief.jar.set(`g_${b.token.slice(0, 10)}`, [...g1.jar.values()][0]!)
    expect((await thief.post(`/g/${b.token}/uploads`, { files: [describeFile(data)] })).status).toBe(401)
    const forged = new Client()
    forged.jar.set(`g_${a.token.slice(0, 10)}`, 'abc.def')
    expect((await forged.post(`/g/${a.token}/uploads`, { files: [describeFile(data)] })).status).toBe(401)
    expect((await g1.del(`/g/${a.token}/photos/${file.id}`)).status).toBe(200)
    expect(await used(s.id)).toBe(0)
  })
  test('couple role needs the invite and ends when the invite is reset', async () => {
    const s = await studio(), a = await album(s), g = await guest(a.token)
    expect((await g.post(`/g/${a.token}/moderate`, { target: 'PHOTO', ids: ['00000000-0000-4000-8000-000000000000'], action: 'HIDE' })).status).toBe(403)
    expect((await g.post(`/g/${a.token}/join`, { invite: 'nope' })).status).toBe(400)
    expect((await g.post(`/g/${a.token}/join`, { invite: a.invite })).status).toBe(200)
    expect((await g.get(`/g/${a.token}`)).body.viewer.role).toBe('COUPLE')
    await s.post(`/studio/albums/${a.id}/invite/reset`)
    expect((await g.get(`/g/${a.token}`)).body.viewer.role).toBe('GUEST')
    expect((await g.post(`/g/${a.token}/join`, { invite: a.invite })).status).toBe(400)
  })
  test('PIN hides content, five wrong tries lock the address for 15 minutes', async () => {
    const s = await studio(), a = await album(s), g = new Client()
    await s.put(`/studio/albums/${a.id}/pin`, { pin: '4821' })
    expect((await g.get(`/g/${a.token}`)).body).toMatchObject({ pinRequired: true, cover: null })
    expect((await g.get(`/g/${a.token}/items?section=photographer`)).status).toBe(401)
    for (let i = 0; i < 5; i++) expect((await g.post(`/g/${a.token}/pin`, { pin: '0000' })).status).toBe(403)
    expect((await g.post(`/g/${a.token}/pin`, { pin: '4821' })).status).toBe(429)
    const ok = new Client()
    expect((await ok.post(`/g/${a.token}/pin`, { pin: '4821' })).status).toBe(200)
    expect((await ok.get(`/g/${a.token}/items?section=photographer`)).status).toBe(200)
    // a changed PIN invalidates earlier entries
    await s.put(`/studio/albums/${a.id}/pin`, { pin: '9999' })
    expect((await ok.get(`/g/${a.token}/items?section=photographer`)).status).toBe(401)
  })
  test('writes from another site are refused', async () => {
    const s = await studio()
    expect((await s.req('POST', '/studio/albums', { nameA: 'X', eventDate: '2026-01-01' }, { origin: 'https://evil.example' })).status).toBe(403)
  })
  test('trial plan allows one album, also under parallel requests', async () => {
    const s = await studio()
    const r = await Promise.all(Array.from({ length: 5 }, () => s.post('/studio/albums', { nameA: 'X', eventDate: '2026-01-01' })))
    expect(r.filter((x) => x.status === 201)).toHaveLength(1)
    expect(r.filter((x) => x.body.error === 'album_limit')).toHaveLength(4)
  })
})
