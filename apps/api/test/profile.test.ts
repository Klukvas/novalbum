/* eslint-disable @typescript-eslint/no-explicit-any -- responses are read loosely in tests */
import exifr from 'exifr'
import sharp from 'sharp'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { Storage } from '../src/core/storage'
import { ProfileService } from '../src/studio/profile.service'
import { CronTasks } from '../src/jobs/cron'
import { album, Client, guest, jpeg, start, studio, until, upload } from './world'

let w: Awaited<ReturnType<typeof start>>, n = 0
beforeAll(async () => { w = await start({ workers: true }) })
afterAll(async () => { await w.stop() })

const slug = () => `studio-${process.pid}-${++n}`, media = process.env.MEDIA_URL!, anyone = () => new Client()
const files = async (prefix: string) => (await w.app.get(Storage).list('media', prefix)).length
/** A studio with one album of `count` finished photos. */
async function world(count = 7) {
  const s = await studio(), a = await album(s), base = `/studio/albums/${a.id}`
  await w.db.photographer.update({ where: { id: s.id }, data: { emailVerifiedAt: new Date() } })
  await Promise.all(Array.from({ length: count }, async (_, i) => upload(s, base, await jpeg(60_000, (i + 1) / (count + 1)), `IMG_${i}.jpg`)))
  const ids = await until(async () => { const r = (await s.get(`/studio/profile/albums/${a.id}/photos`)).body; return r.length === count && (r.map((p: any) => p.id) as string[]) })
  const save = (v: Record<string, unknown>) => s.put('/studio/profile', { enabled: true, slug: null, city: 'Львів', photoIds: ids, consent: true, ...v })
  return { s, a, base, ids, save }
}
async function live(count = 7) { const x = await world(count), name = slug(), r = await x.save({ slug: name }); expect(r.status).toBe(200); return { ...x, name, page: async () => anyone().get(`/s/${name}`) } }
const keysOf = async (page: () => Promise<any>) => (await page()).body.photos.map((p: any) => p.k) as string[]
/** The storage answers 403 for a missing file to those who may not list it. */
const gone = async (k: string) => expect([await files(`${k}/`), (await fetch(`${media}/${k}/g.jpg`)).status]).toEqual([0, 403])

test('the page is closed until the photographer opens it, and closes for good when it is turned off', async () => {
  const x = await world(), name = slug()
  expect((await x.s.get('/studio/profile')).body).toMatchObject({ enabled: false, slug: null, photos: [], suggested: 'test-studio' })
  expect((await anyone().get('/studio/profile')).status).toBe(401); expect((await anyone().get('/studio/profile/preview')).status).toBe(401)
  expect((await x.save({ slug: name, enabled: false })).status).toBe(200)
  expect((await anyone().get(`/s/${name}`)).status).toBe(404); expect((await anyone().post(`/s/${name}/leads`, { name: 'Іра', contact: 'i@example.com', consent: true })).status).toBe(404)
  // A draft has no public copies, only its owner sees it.
  expect(await w.db.profilePhoto.count({ where: { profileId: x.s.id, ready: true } })).toBe(0)
  expect((await x.s.get('/studio/profile/preview')).body).toMatchObject({ preview: true, index: false, photos: { length: 7 } })
  await x.save({ slug: name })
  const page = await anyone().get(`/s/${name}`), keys = page.body.photos.map((p: any) => p.k) as string[]
  expect(page.body).toMatchObject({ slug: name, city: 'Львів', locale: 'uk', index: true, preview: false, photos: { length: 7 }, studio: { name: 'Test Studio' } })
  for (const k of keys) expect(await files(`${k}/`)).toBe(7)
  await x.save({ slug: name, enabled: false })
  expect((await anyone().get(`/s/${name}`)).status).toBe(404)
  for (const k of keys) await gone(k)
  // The choice survives, the addresses of the pictures do not.
  await x.save({ slug: name }); const again = (await anyone().get(`/s/${name}`)).body.photos.map((p: any) => p.k) as string[]
  expect(again).toHaveLength(7); expect(again.filter((k) => keys.includes(k))).toEqual([])
})

test('a page opens only after the e-mail is confirmed', async () => {
  const x = await world(6), name = slug(), mail = (emailVerifiedAt: Date | null) => w.db.photographer.update({ where: { id: x.s.id }, data: { emailVerifiedAt } })
  await mail(null); expect((await x.save({ slug: name })).body.error).toBe('profile_email'); expect((await anyone().get(`/s/${name}`)).status).toBe(404)
  expect((await x.save({ slug: name, enabled: false })).status).toBe(200)
  await mail(new Date()); expect((await x.save({ slug: name })).status).toBe(200); expect((await anyone().get(`/s/${name}`)).status).toBe(200)
})

test('nothing on the page leads to an album, a couple or another photo', async () => {
  const x = await live(), row = await w.db.album.findUniqueOrThrow({ where: { id: x.a.id }, include: { photos: true } })
  await x.s.put('/studio/profile', { enabled: true, slug: x.name, city: null, photoIds: x.ids.slice(0, 6) })
  const g = await guest(x.a.token), text = JSON.stringify([(await x.page()).body, (await anyone().get('/profiles')).body])
  for (const secret of [row.id, row.token, row.liveToken, row.inviteToken, row.mediaKey, row.nameA, row.nameB!, x.s.id, x.s.email, 'IMG_', ...row.photos.flatMap((p) => [p.id, p.secret])]) expect(text, secret).not.toContain(secret)
  const keys = await keysOf(x.page); expect(new Set(keys.map((k) => k.split('/')[1])).size).toBe(6)
  for (const k of keys) expect(k).toMatch(/^p\/[\w-]{24}$/)
  // Listing is closed and a copy carries no camera data.
  expect((await fetch(`${media}?prefix=p/`)).status).toBe(403)
  const file = Buffer.from(await (await fetch(`${media}/${keys[0]}/l.jpg`)).arrayBuffer()); expect((await sharp(file).metadata()).exif).toBeUndefined(); expect(await exifr.parse(file).catch(() => undefined)).toBeUndefined()
  // The album knows the page, never the other way round.
  expect((await g.get(`/g/${x.a.token}`)).body.studio.profile).toBe(x.name)
  await x.save({ enabled: false, slug: x.name }); expect((await g.get(`/g/${x.a.token}`)).body.studio.profile).toBeNull()
})

test('only finished photos of the photographer, from their own open albums', async () => {
  const x = await world(6), other = await world(1), g = await guest(x.a.token), name = slug()
  await upload(g, `/g/${x.a.token}`, await jpeg(60_000)); const theirs = await until(() => w.db.photo.findFirst({ where: { albumId: x.a.id, source: 'GUEST', status: 'READY', hasLarge: true } }))
  expect((await x.s.get(`/studio/profile/albums/${x.a.id}/photos`)).body).toHaveLength(6)
  expect((await x.s.get(`/studio/profile/albums/${other.a.id}/photos`)).status).toBe(404)
  for (const bad of [theirs.id, other.ids[0]!]) expect((await x.save({ slug: name, photoIds: [...x.ids.slice(0, 5), bad] })).body.error).toBe('profile_photos')
  await w.db.subscription.update({ where: { photographerId: x.s.id }, data: { planId: 'pro', status: 'ACTIVE' } })
  const pin = await album(x.s); await upload(x.s, `/studio/albums/${pin.id}`, await jpeg(60_000)); const [closed] = await until(async () => { const r = (await x.s.get(`/studio/profile/albums/${pin.id}/photos`)).body; return r.length && r })
  await x.s.put(`/studio/albums/${pin.id}/pin`, { pin: '4821' })
  expect((await x.s.get(`/studio/profile/albums/${pin.id}/photos`)).body).toEqual([]); expect((await x.save({ slug: name, photoIds: [...x.ids, closed.id] })).body.error).toBe('profile_photos')
  expect((await x.s.get('/studio/profile')).body.albums.find((a: any) => a.id === pin.id)).toMatchObject({ pin: true, photos: 0 })
  for (const state of [{ visibility: 'HIDDEN' }, { visibility: 'PENDING' }, { visibility: 'QUARANTINED' }, { faceHidden: true }, { status: 'FAILED' }] as const) {
    await w.db.photo.update({ where: { id: x.ids[0]! }, data: state }); expect((await x.save({ slug: name })).body.error, JSON.stringify(state)).toBe('profile_photos')
    await w.db.photo.update({ where: { id: x.ids[0]! }, data: { visibility: 'VISIBLE', faceHidden: false, status: 'READY' } })
  }
  expect((await x.save({ slug: name, photoIds: x.ids.slice(0, 5) })).body.error).toBe('profile_few')
  expect((await x.save({ slug: name, photoIds: [...x.ids, x.ids[0]] })).status).toBe(400)
  expect((await x.save({ slug: name })).status).toBe(200)
})

test('consent is asked before opening and again for every added photo', async () => {
  const x = await world(8), name = slug(), at = async () => (await x.s.get('/studio/profile')).body.consentAt
  const some = x.ids.slice(0, 7)
  expect((await x.save({ slug: name, photoIds: some, consent: undefined })).body.error).toBe('profile_consent'); expect((await anyone().get(`/s/${name}`)).status).toBe(404)
  await x.save({ slug: name, photoIds: some }); const first = await at(); expect(Date.now() - Date.parse(first)).toBeLessThan(60_000)
  expect((await x.save({ slug: name, photoIds: [...some].reverse(), consent: undefined })).status).toBe(200); expect(await at()).toBe(first)
  expect((await x.s.get('/studio/profile')).body.photos.map((p: any) => p.id)).toEqual([...some].reverse())
  expect((await x.save({ slug: name, consent: undefined })).body.error).toBe('profile_consent')
  expect((await x.save({ slug: name })).status).toBe(200); expect(await at()).not.toBe(first)
  // A draft may wait for it, but then the page cannot be opened without it.
  await x.save({ slug: name, enabled: false, photoIds: some, consent: undefined }); await x.save({ slug: name, enabled: false, consent: undefined }); expect(await at()).toBeNull()
  expect((await x.save({ slug: name, consent: undefined })).body.error).toBe('profile_consent')
  // Taking photos down from an open page is never refused, it only leaves the search engines.
  await x.save({ slug: name }); expect((await x.save({ slug: name, photoIds: x.ids.slice(0, 2), consent: undefined })).status).toBe(200)
  expect((await anyone().get(`/s/${name}`)).body).toMatchObject({ index: false, photos: { length: 2 } })
})

test('a photo that is deleted, hidden, reported, quarantined or locked leaves the page and the storage', async () => {
  const x = await live(9), before = await keysOf(x.page), [a, b, c, d, e] = x.ids as [string, string, string, string, string]
  const mod = (action: string, id: string) => x.s.post(`${x.base}/moderate`, { target: 'PHOTO', ids: [id], action }), left = async (count: number, k: string) => { expect(await keysOf(x.page)).toHaveLength(count); await gone(k) }
  await mod('DELETE', a); await left(8, before[0]!)
  await mod('HIDE', b); await left(7, before[1]!)
  await mod('APPROVE', b); expect(await keysOf(x.page)).toHaveLength(7) // hidden once means chosen again by hand
  for (let i = 0; i < 3; i++) await (await guest(x.a.token)).post(`/g/${x.a.token}/reports`, { target: 'PHOTO', targetId: c, reason: 'ME' })
  await left(6, before[2]!)
  await (await guest(x.a.token)).post(`/g/${x.a.token}/reports`, { target: 'PHOTO', targetId: d, reason: 'ME' }); await mod('DELETE', d)
  expect((await w.db.photo.findUniqueOrThrow({ where: { id: d } })).visibility).toBe('QUARANTINED'); await left(5, before[3]!)
  expect((await x.page()).body.index).toBe(false)
  // "Do not process my face" hides the photo: the sweep does what the request itself could not finish.
  await w.db.photo.update({ where: { id: e }, data: { faceHidden: true } }); expect(await keysOf(x.page)).toHaveLength(4); await w.app.get(ProfileService).sweep(); await left(4, before[4]!)
  // The other photos were not touched.
  for (const k of before.slice(5)) expect(await files(`${k}/`)).toBe(7)
  await x.s.put(`${x.base}/pin`, { pin: '4821' }); expect(await keysOf(x.page)).toEqual([]); for (const k of before) await gone(k)
  expect(await w.db.profilePhoto.count({ where: { profileId: x.s.id } })).toBe(0)
})

test('an album and an account take their public photos with them', async () => {
  const x = await live(6), keys = await keysOf(x.page)
  await x.s.del(x.base); expect(await keysOf(x.page)).toEqual([]); for (const k of keys) await gone(k)
  const y = await live(6), more = await keysOf(y.page)
  await y.s.del('/auth/me', { password: 'correct horse battery' }); expect((await y.page()).status).toBe(404)
  await y.s.post('/auth/me/restore'); expect((await y.page()).status).toBe(200)
  await w.db.photographer.update({ where: { id: y.s.id }, data: { deleteAfter: new Date(0) } })
  await w.app.get(ProfileService).sweep(); await w.worker!.app.get(CronTasks).cleanup('account', { photographerId: y.s.id })
  expect(await w.db.photographer.count({ where: { id: y.s.id } })).toBe(0); for (const k of more) await gone(k)
  // The previous version deletes rows without knowing about the page: the files are still found.
  const z = await live(6), last = await keysOf(z.page); await w.db.photographer.delete({ where: { id: z.s.id } })
  expect(await files(`${last[0]}/`)).toBe(7); await w.app.get(ProfileService).sweep(); for (const k of last) await gone(k)
  expect(await w.db.profilePhoto.count({ where: { key: { in: last } } })).toBe(0)
})

test('a changed picture reaches the page under a new address, a lost copy is made again', async () => {
  const x = await live(6), before = await keysOf(x.page)
  await x.s.put(x.base, { watermark: true })
  const after = await until(async () => { const k = await keysOf(x.page); return k.length === 6 && k.every((v) => !before.includes(v)) && k })
  for (const k of after) expect(await files(`${k}/`)).toBe(7)
  await until(async () => !(await Promise.all(before.map((k) => files(`${k}/`)))).some(Boolean))
  await w.db.profilePhoto.updateMany({ where: { profileId: x.s.id, position: 0 }, data: { ready: false } }); expect(await keysOf(x.page)).toHaveLength(5)
  await w.app.get(ProfileService).sweep(); expect(await keysOf(x.page)).toEqual(after)
  // Two saves at once end with one copy of each photo.
  await x.save({ enabled: false, slug: x.name }); await Promise.all([x.save({ slug: x.name }), x.save({ slug: x.name }), x.save({ slug: x.name, photoIds: [...x.ids].reverse() })]); await w.app.get(ProfileService).sweep()
  expect(await keysOf(x.page)).toHaveLength(6); expect(await w.db.profilePhoto.count({ where: { profileId: x.s.id } })).toBe(6)
})

test('an address is checked, kept for ours, and belongs to one studio', async () => {
  const x = await live(6), y = await world(6), err = async (v: string | null, enabled = true) => (await y.save({ slug: v, enabled })).body.error
  for (const v of ['ab', 'Олена', 'a_b', 'a--b', '-ab', 'a/../b', '12345', 'x'.repeat(41)]) expect(await err(v), v).toBe('slug_format')
  for (const v of ['admin', 'preview', 'STUDIO']) expect(await err(v), v).toBe('slug_reserved')
  expect(await err(null)).toBe('slug_format'); expect(await err(x.name)).toBe('slug_taken'); expect(await err(x.name.toUpperCase(), false)).toBe('slug_taken')
  expect((await y.s.get('/studio/profile')).body).toMatchObject({ enabled: false, slug: null })
  // A new name replaces the old one, which becomes free.
  const next = slug(); await x.save({ slug: next }); expect((await x.page()).status).toBe(404); expect((await anyone().get(`/s/${next}`)).body.url).toMatch(new RegExp(`/s/${next}$`)); expect((await y.save({ slug: x.name })).status).toBe(200)
  await x.save({ slug: 'test-studio' }); expect((await y.s.get('/studio/profile')).body.suggested).toBe('')
})

test('an enquiry from the page lands among the others and says where it came from', async () => {
  const x = await live(6), c = anyone(), body = { name: 'Іра', contact: 'ira@example.com', eventType: 'Весілля', eventDate: '2027-05-01', message: 'Львів, 80 гостей', consent: true }
  expect((await c.post(`/s/${x.name}/leads`, { ...body, consent: false })).status).toBe(400); expect((await c.post(`/s/${x.name}/leads`, { ...body, contact: 'x' })).status).toBe(400)
  expect((await c.post(`/s/${x.name}/leads`, body)).status).toBe(201)
  await anyone().post(`/g/${x.a.token}/leads`, { ...body, name: 'Оля' })
  const rows = (await x.s.get('/studio/leads')).body; expect(rows.map((r: any) => [r.name, r.source, r.album?.id ?? null])).toEqual([['Оля', 'ALBUM', x.a.id], ['Іра', 'PROFILE', null]])
  expect((await x.s.get('/studio/report')).body.total.leads).toBe(2)
  for (let i = 0; i < 4; i++) await c.post(`/s/${x.name}/leads`, body)
  expect((await c.post(`/s/${x.name}/leads`, body)).status).toBe(429)
  await x.s.put('/studio/brand', { studioName: 'Test Studio', fontPair: 'journal', theme: 'light', leadMode: 'LINK', leadUrl: 'https://example.com/me' })
  expect((await anyone().post(`/s/${x.name}/leads`, body)).status).toBe(404); expect((await x.page()).body.studio).toMatchObject({ leadMode: 'LINK', leadUrl: 'https://example.com/me' })
})

test('the list for the sitemap holds only pages that may be found', async () => {
  const x = await live(6), y = await live(6), all = async () => { const r = await anyone().get('/profiles'); expect(r.headers.get('cache-control')).toBe('public, max-age=300'); return r.body }
  const list = await all(), row = list.items.find((i: any) => i.slug === x.name); expect(Object.keys(row).sort()).toEqual(['locale', 'slug', 'updatedAt']); expect(new Date(row.updatedAt).toISOString()).toBe(row.updatedAt); expect(list.next).toBeNull()
  const has = async () => { const s = (await all()).items.map((i: any) => i.slug); return [s.includes(x.name), s.includes(y.name)] }
  expect(await has()).toEqual([true, true])
  await x.save({ slug: x.name, photoIds: x.ids.slice(0, 5) }); await y.save({ slug: y.name, enabled: false }); expect(await has()).toEqual([false, false])
  expect((await anyone().get('/profiles?page=2')).body).toEqual({ items: [], next: null }); expect((await anyone().get('/profiles?page=zzz')).status).toBe(200)
})
