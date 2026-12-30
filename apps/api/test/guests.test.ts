import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { nameKey } from '@app/shared'
import { album, Client, guest, jpeg, start, studio, until, upload } from './world'

let w: Awaited<ReturnType<typeof start>>
beforeAll(async () => { w = await start({ workers: true }) })
afterAll(() => w.stop())

/** A guest who asked for `name`; returns the client and the name the album gave back. */
async function named(token: string, name: string | null, animal?: string) {
  const c = new Client(), r = await c.post(`/g/${token}/session`, { name, animal })
  if (r.status !== 200) throw new Error(`session ${r.status} ${JSON.stringify(r.body)}`)
  return Object.assign(c, { name: r.body.name as string | null, animal: r.body.animal as string | null })
}
async function ready(c: Client, base: string) {
  const { photoId } = await upload(c, base, await jpeg())
  await until(async () => (await w.db.photo.findUnique({ where: { id: photoId } }))?.status === 'READY')
  return photoId
}
const items = async (c: Client, token: string, query: string) => (await c.get(`/g/${token}/items?${query}`)).body.items as { id: string; m?: 1 }[]

describe('one name per album', () => {
  test('equal names get a number, case and look-alike letters included', async () => {
    const s = await studio(), a = await album(s)
    const names = []
    for (const n of ['Оля', 'оля', ' ОЛЯ ', 'Oля']) names.push((await named(a.token, n)).name) // the last one starts with a Latin O
    expect(names).toEqual(['Оля', 'оля 2', 'ОЛЯ 3', 'Oля 4'])
    // Another album has its own names.
    expect((await named((await album(await studio())).token, 'Оля')).name).toBe('Оля')
  })
  test('"Оля 2" taken gives "Оля 3", never "Оля 2 2"', async () => {
    const a = await album(await studio())
    await named(a.token, 'Оля'); await named(a.token, 'Оля 2')
    expect((await named(a.token, 'Оля 2')).name).toBe('Оля 3')
    expect((await named(a.token, 'Оля')).name).toBe('Оля 4')
  })
  test('a long name is cut so the number still fits 40 characters', async () => {
    const a = await album(await studio()), long = 'Олександра-Вікторія Шевченко-Коваленко Л' // 40
    expect([...long].length).toBe(40)
    await named(a.token, long)
    const second = (await named(a.token, long)).name!
    expect([...second].length).toBe(40); expect(second.endsWith(' 2')).toBe(true)
    expect((await named(a.token, long)).name).toMatch(/ 3$/)
  })
  test('ten guests asking for the same nickname at once all get different names', async () => {
    const a = await album(await studio())
    const r = await Promise.all(Array.from({ length: 10 }, () => new Client().post(`/g/${a.token}/session`, { name: 'Весела видра', animal: 'otter' })))
    expect(r.map((x) => x.status)).toEqual(Array(10).fill(200))
    expect(new Set(r.map((x) => x.body.name)).size).toBe(10)
    expect(r.every((x) => x.body.animal === 'otter')).toBe(true)
  })
  test('renaming: own name stays, the old name is free again, clashes get a number on every path', async () => {
    const s = await studio(), a = await album(s), olia = await named(a.token, 'Оля'), marta = await named(a.token, 'Марта')
    expect((await olia.put(`/g/${a.token}/name`, { name: 'Оля' })).body).toEqual({ name: 'Оля', animal: null })
    expect((await marta.put(`/g/${a.token}/name`, { name: 'оля' })).body.name).toBe('оля 2')
    expect((await marta.post(`/g/${a.token}/session`, { name: 'Оля' })).body.name).toBe('Оля 2') // the update path keeps its own key
    expect((await olia.put(`/g/${a.token}/name`, { name: 'Ірина' })).body.name).toBe('Ірина')
    expect((await (await named(a.token, null)).put(`/g/${a.token}/name`, { name: 'Оля' })).body.name).toBe('Оля')
    // The couple joining with a taken name, both new and from a known device.
    expect((await new Client().post(`/g/${a.token}/join`, { invite: a.invite, name: 'Ірина' })).body.name).toBe('Ірина 2')
    const known = await named(a.token, null)
    expect((await known.post(`/g/${a.token}/join`, { invite: a.invite, name: 'Ірина' })).body.name).toBe('Ірина 3')
    expect((await known.get(`/g/${a.token}`)).body.viewer).toMatchObject({ role: 'COUPLE', name: 'Ірина 3' })
  })
  test('the couple on a second device keeps their name, a guest asking for it still gets a number', async () => {
    const a = await album(await studio()), join = (c: Client) => c.post(`/g/${a.token}/join`, { invite: a.invite, name: 'Леся' })
    const first = new Client(), second = new Client()
    expect((await join(first)).body.name).toBe('Леся')
    expect((await join(second)).body.name).toBe('Леся')
    expect((await second.get(`/g/${a.token}`)).body.viewer).toMatchObject({ role: 'COUPLE', name: 'Леся' })
    expect((await named(a.token, 'Леся')).name).toBe('Леся 2')
    // A known device joining shares the name as well.
    const known = await named(a.token, null)
    expect((await join(known)).body.name).toBe('Леся')
  })
  test('rude names, unknown animals and too many renames are refused', async () => {
    const a = await album(await studio()), g = await named(a.token, 'Оля')
    expect((await new Client().post(`/g/${a.token}/session`, { name: 'хуй' })).body).toMatchObject({ error: 'rude' })
    expect((await new Client().post(`/g/${a.token}/session`, { name: 'Кіт', animal: 'dragon' })).body).toMatchObject({ error: 'invalid_input', fields: ['animal'] })
    for (let i = 0; i < 10; i++) expect((await g.put(`/g/${a.token}/name`, { name: `Оля ${i + 10}` })).status).toBe(200)
    expect((await g.put(`/g/${a.token}/name`, { name: 'Оля' })).status).toBe(429)
    // The session route shares the budget for renames, but resending the current name is not a rename.
    expect((await g.post(`/g/${a.token}/session`, { name: 'Оля' })).status).toBe(429)
    expect((await g.post(`/g/${a.token}/session`, { name: 'Оля 19' })).status).toBe(200)
  })
  test('the SQL backfill of the migration builds the same key as nameKey()', async () => {
    const a = await album(await studio())
    const samples = ['  Андрій   К. ', 'ОЛЕНА', 'Oлeг', "Д'Артаньян", "O'Connor", 'Ｚｏｓｉａ', 'Zażółć Gęślą', 'Ірина\u200b', 'ŁUKASZ', 'Ґанна Є.', 'Bob\u00ad', 'Ann\tMarie', 'Весела видра 2', 'Сором’язливий зайчик']
    for (const name of samples) await w.db.guest.create({ data: { albumId: a.id, tokenHash: randomUUID(), name } })
    const sql = readFileSync(join(__dirname, '../prisma/migrations/0008_guest_identity/migration.sql'), 'utf8')
    const backfill = /WITH cleaned AS[\s\S]*?r\.n = 1;/.exec(sql)![0].replace('WHERE name IS NOT NULL', `WHERE name IS NOT NULL AND "albumId" = '${a.id}'::uuid`)
    await w.db.$executeRawUnsafe(backfill)
    const rows = await w.db.guest.findMany({ where: { albumId: a.id }, select: { name: true, nameKey: true } })
    expect(rows.map((r) => [r.name, r.nameKey])).toEqual(rows.map((r) => [r.name, nameKey(r.name!)]))
  })
})

describe('what guests see', () => {
  test('a hidden selection still occupies the last place for the couple, studio and Lightroom', async () => {
    const s = await studio(), a = await album(s, { selectionLimit: 1 }), c = await guest(a.token)
    const base = `/g/${a.token}`, path = `/studio/albums/${a.id}`
    await c.post(`${base}/join`, { invite: a.invite })
    const first = await ready(s, path), second = await ready(s, path)
    const pick = (id: string) => c.put(`${base}/selection/${id}`, { selected: true })
    expect((await pick(first)).body.count).toBe(1)
    await w.db.photo.update({ where: { id: first }, data: { visibility: 'HIDDEN' } })
    expect(await items(c, a.token, 'section=selection')).toEqual([])
    expect.soft((await c.get(base)).body.selection.count).toBe(1)
    expect.soft((await pick(second)).body.error).toBe('selection_full')
    expect.soft((await s.get(`${path}/selection`)).body.items).toMatchObject([{ id: first }])
    expect.soft((await s.get(`${path}/selection/export?format=csv`)).body.trim().split('\r\n')).toHaveLength(2)
    const { key } = (await s.post('/studio/lightroom')).body
    const lr = await new Client().req('GET', `/lightroom/albums/${a.id}/selection`, undefined, { authorization: `Bearer ${key}` })
    expect(lr.body.items).toMatchObject([{ id: first }])
  })
  test('face-hidden uploads stay out of the uploader and couple views', async () => {
    const a = await album(await studio()), base = `/g/${a.token}`, owner = await guest(a.token), couple = new Client()
    await couple.post(`${base}/join`, { invite: a.invite, name: 'Леся' })
    const id = await ready(owner, base)
    await w.db.selection.create({ data: { albumId: a.id, photoId: id } })
    const lists = () => Promise.all([items(owner, a.token, 'section=uploads'), items(owner, a.token, 'section=guests'), items(couple, a.token, 'section=pending')])
    await w.db.photo.update({ where: { id }, data: { visibility: 'PENDING' } })
    expect(await lists()).toMatchObject([[{ id }], [{ id }], [{ id }]])
    for (const visibility of ['PENDING', 'VISIBLE'] as const) {
      await w.db.photo.update({ where: { id }, data: { visibility, faceHidden: true } })
      expect.soft(await lists()).toEqual([[], [], []])
      for (const c of [owner, couple]) {
        expect.soft((await c.get(`${base}/photos/${id}`)).status).toBe(404)
        expect.soft((await c.get(`${base}/photos/${id}/download`)).status).toBe(404)
      }
      expect.soft((await couple.get(base)).body.selection.count).toBe(1)
    }
  })
  test('ready-made names carry an animal; with nicknames off the animal is dropped', async () => {
    const s = await studio(), a = await album(s), g = await named(a.token, 'Мудра сова', 'owl')
    expect((await g.get(`/g/${a.token}`)).body).toMatchObject({ nicknames: true, viewer: { name: 'Мудра сова', animal: 'owl' } })
    const photo = await ready(g, `/g/${a.token}`)
    await g.post(`/g/${a.token}/photos/${photo}/comments`, { body: 'Гарно!' })
    const detail = (await g.get(`/g/${a.token}/photos/${photo}`)).body
    expect(detail).toMatchObject({ author: 'Мудра сова', authorAnimal: 'owl', mine: true, comments: [{ author: 'Мудра сова', animal: 'owl', mine: true }] })
    const studioRow = (await s.get(`/studio/albums/${a.id}/photos?filter=guests`)).body[0]
    expect(studioRow).toMatchObject({ author: 'Мудра сова', animal: 'owl', guestId: expect.any(String) })
    expect((await s.get(`/studio/albums/${a.id}/comments`)).body[0]).toMatchObject({ animal: 'owl' })
    // Typed names have no animal.
    expect((await g.put(`/g/${a.token}/name`, { name: 'Андрій К.', animal: null })).body).toEqual({ name: 'Андрій К.', animal: null })
    const b = await album(await studio(), { nicknames: false })
    expect((await named(b.token, 'Мудра сова', 'owl')).animal).toBeNull()
  })
  test('only the uploader sees "mine" on a tile, never the projector', async () => {
    const s = await studio(), a = await album(s), olia = await named(a.token, 'Оля'), other = await named(a.token, 'Ігор')
    const couple = new Client(); await couple.post(`/g/${a.token}/join`, { invite: a.invite, name: 'Леся' })
    const photo = await ready(olia, `/g/${a.token}`)
    expect(await items(olia, a.token, 'section=guests')).toMatchObject([{ id: photo, m: 1 }])
    expect((await olia.post(`/g/${a.token}/items`, { ids: [photo] })).body.items[0].m).toBe(1)
    for (const c of [other, couple, new Client()]) expect((await items(c, a.token, 'section=guests'))[0]!.m).toBeUndefined()
    const live = (await s.get(`/studio/albums/${a.id}`)).body.live.split('/').pop()
    const projector = (await new Client().get(`/live/${live}?mode=guests`)).body.items
    expect(projector).toHaveLength(1); expect(projector[0].m).toBeUndefined()
  })
})

describe('the couple filters by guest', () => {
  test('list, counts and items only for the couple, all inside the album', async () => {
    const s = await studio(), a = await album(s), olia = await named(a.token, 'Оля', undefined), igor = await named(a.token, 'Весела видра', 'otter')
    const couple = new Client(); await couple.post(`/g/${a.token}/join`, { invite: a.invite, name: 'Леся' })
    const [p1, p2] = [await ready(olia, `/g/${a.token}`), await ready(olia, `/g/${a.token}`)], p3 = await ready(igor, `/g/${a.token}`)
    await w.db.photo.update({ where: { id: p2 }, data: { visibility: 'HIDDEN' } })
    const list = (await couple.get(`/g/${a.token}/guests`)).body
    const oliaId = list.find((x: { name: string }) => x.name === 'Оля').id
    expect(list).toEqual([{ id: expect.any(String), name: 'Весела видра', animal: 'otter', count: 1 }, { id: oliaId, name: 'Оля', animal: null, count: 1 }])
    expect((await items(couple, a.token, `section=guests&guest=${oliaId}`)).map((x) => x.id)).toEqual([p1])
    expect((await couple.get(`/g/${a.token}/items?section=guests&guest=nope`)).status).toBe(404)
    // A guest of another album filters to nothing here.
    const b = await album(await studio()), elsewhere = await named(b.token, 'Оля'), elsewhereId = (await w.db.guest.findFirstOrThrow({ where: { albumId: b.id } })).id
    await ready(elsewhere, `/g/${b.token}`)
    expect(await items(couple, a.token, `section=guests&guest=${elsewhereId}`)).toEqual([])
    // Ordinary guests cannot list guests, and their filter is ignored.
    expect((await igor.get(`/g/${a.token}/guests`)).status).toBe(403)
    expect((await items(igor, a.token, `section=guests&guest=${oliaId}`)).map((x) => x.id).sort()).toEqual([p1, p3].sort())
  })
})

describe('nicknames off', () => {
  test('a guest without a name cannot comment, upload or record; the studio and named guests can', async () => {
    const s = await studio(), a = await album(s, { nicknames: false }), base = `/g/${a.token}`
    const photo = await ready(s, `/studio/albums/${a.id}`)
    const nameless = await named(a.token, null)
    expect((await nameless.get(base)).body).toMatchObject({ nicknames: false, viewer: { name: null, started: true } })
    expect((await nameless.post(`${base}/photos/${photo}/comments`, { body: 'Привіт' })).body).toMatchObject({ error: 'name_required' })
    expect((await nameless.post(`${base}/uploads`, { files: [] })).body).toMatchObject({ error: 'name_required' })
    expect((await nameless.post(`${base}/wishes`, Buffer.alloc(600, 1))).body).toMatchObject({ error: 'name_required' })
    const couple = new Client(); await couple.post(`${base}/join`, { invite: a.invite })
    expect((await couple.post(`${base}/photos/${photo}/comments`, { body: 'Дякуємо' })).body).toMatchObject({ error: 'name_required' })
    await nameless.put(`${base}/name`, { name: 'Андрій К.' })
    expect((await nameless.post(`${base}/photos/${photo}/comments`, { body: 'Привіт' })).status).toBe(201)
    await upload(nameless, base, await jpeg())
  })
  test('a template carries the setting', async () => {
    const s = await studio(), a = await album(s, { nicknames: false })
    await w.db.subscription.update({ where: { photographerId: s.id }, data: { planId: 'pro', status: 'ACTIVE' } })
    expect((await s.put(`/studio/albums/${a.id}/template`, {})).status).toBe(200)
    expect((await s.get(`/studio/albums/${(await album(s)).id}`)).body.nicknames).toBe(false)
  })
})

describe('the invitation and the guest cookie', () => {
  /** A device whose cookie matches a guest row of the album but was signed with another APP_SECRET. */
  async function stale(a: { id: string; token: string }, role: 'GUEST' | 'COUPLE', name: string) {
    const cookie = `${randomUUID()}.oldsignature0000000000`, c = new Client()
    const row = await w.db.guest.create({ data: { albumId: a.id, tokenHash: createHash('sha256').update(cookie).digest('hex'), role, name, nameKey: nameKey(name) } })
    c.jar.set(`g_${a.token.slice(0, 10)}`, cookie)
    return { c, cookie, row }
  }
  test('a cookie with a bad signature counts as no session on GET', async () => {
    const a = await album(await studio()), { c } = await stale(a, 'COUPLE', 'Леся')
    expect((await c.get(`/g/${a.token}`)).body.viewer).toMatchObject({ started: false, role: null, name: null })
  })
  test('joining with a bad cookie starts a new couple session and leaves the old row alone', async () => {
    const a = await album(await studio()), { c, cookie, row } = await stale(a, 'GUEST', 'Оля')
    const r = await c.post(`/g/${a.token}/join`, { invite: a.invite, name: 'Леся' })
    expect(r.status).toBe(200); expect(r.body.name).toBe('Леся')
    expect(r.headers.getSetCookie()).toHaveLength(1)
    expect([...c.jar.values()][0]).not.toBe(cookie)
    expect((await c.get(`/g/${a.token}`)).body.viewer).toMatchObject({ started: true, role: 'COUPLE', name: 'Леся' })
    expect(await w.db.guest.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({ role: 'GUEST', name: 'Оля' })
  })
  test('the same holds when the old row already was the couple with the requested name', async () => {
    const a = await album(await studio()), { c, cookie, row } = await stale(a, 'COUPLE', 'Леся')
    const r = await c.post(`/g/${a.token}/join`, { invite: a.invite, name: 'Леся' })
    expect(r.status).toBe(200); expect(r.body.name).toBe('Леся')
    expect([...c.jar.values()][0]).not.toBe(cookie)
    expect((await c.get(`/g/${a.token}`)).body.viewer).toMatchObject({ started: true, role: 'COUPLE', name: 'Леся' })
    expect(await w.db.guest.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({ role: 'COUPLE', name: 'Леся', nameKey: nameKey('Леся') })
    expect(await w.db.guest.count({ where: { albumId: a.id } })).toBe(2)
  })
  test('a valid guest cookie is promoted in place without a new cookie', async () => {
    const a = await album(await studio()), g = await named(a.token, 'Оля'), cookie = [...g.jar.values()][0]
    const r = await g.post(`/g/${a.token}/join`, { invite: a.invite })
    expect(r.status).toBe(200); expect(r.headers.getSetCookie()).toEqual([])
    expect([...g.jar.values()][0]).toBe(cookie)
    expect((await g.get(`/g/${a.token}`)).body.viewer).toMatchObject({ started: true, role: 'COUPLE', name: 'Оля' })
    expect(await w.db.guest.findMany({ where: { albumId: a.id }, select: { role: true, name: true } })).toEqual([{ role: 'COUPLE', name: 'Оля' }])
  })
})

test('an email given in the name step reaches the guest when the photos are announced', async () => {
  const s = await studio(), a = await album(s), g = await guest(a.token, 'Весела видра')
  expect((await g.post(`/g/${a.token}/subscribe`, { email: 'otter@example.com', consent: true })).status).toBe(200)
  expect(await w.db.subscriber.findFirstOrThrow({ where: { albumId: a.id } })).toMatchObject({ role: 'GUEST', email: 'otter@example.com' })
  await ready(s, `/studio/albums/${a.id}`)
  expect((await s.post(`/studio/albums/${a.id}/announce`, { stage: 'PEEK' })).body).toEqual({ sent: 1 })
  expect((await w.db.subscriber.findFirstOrThrow({ where: { albumId: a.id } })).notifiedPeek).not.toBeNull()
})
