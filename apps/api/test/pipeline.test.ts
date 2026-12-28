import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import exifr from 'exifr'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'
import { RedisService } from '../src/core/redis'
import { Storage } from '../src/core/storage'
import { splitParts, uniqueNames } from '../src/media/exports'
import { album, Client, describeFile, guest, jpeg, photoFile, start, studio, until, upload } from './world'

let w: Awaited<ReturnType<typeof start>>
const dir = mkdtempSync(join(tmpdir(), 'pipe-'))
beforeAll(async () => { w = await start({ workers: true }) })
afterAll(() => w.stop())
const settled = (id: string) => until(async () => { const p = await w.db.photo.findUnique({ where: { id } }); return p && (p.status === 'FAILED' || (p.status === 'READY' && (p.hasLarge || p.kind === 'VIDEO'))) ? p : null })
const media = (k: string) => fetch(`${process.env.MEDIA_URL}/${k}`)
const original = async (albumId: string, id: string) => { const chunks: Buffer[] = []; for await (const c of await w.app.get(Storage).stream('originals', `a/${albumId}/o/${id}`)) chunks.push(c as Buffer); return Buffer.concat(chunks) }

describe('processing', () => {
  test('a browser writes an original once and the READY download stays unchanged', async () => {
    const s = await studio(), a = await album(s), g = await guest(a.token), base = `/g/${a.token}`, data = await jpeg()
    const { plan, photoId } = await upload(g, base, data)
    if (plan.action !== 'put') throw new Error('expected single PUT')
    expect((await settled(photoId)).status).toBe('READY')
    const download = async () => {
      const link = await g.get(`${base}/photos/${photoId}/download`)
      return Buffer.from(await (await fetch(link.headers.get('location')!)).arrayBuffer())
    }
    const before = await download()
    expect(before.equals(data)).toBe(true)
    const again = await fetch(plan.url, { method: 'PUT', headers: plan.headers, body: new Uint8Array(data.length) })
    expect(again.status).toBe(412)
    expect((await download()).equals(before)).toBe(true)
    expect(plan.headers['If-None-Match']).toBe('*')
    expect(new URL(plan.url).searchParams.get('X-Amz-SignedHeaders')?.split(';')).toContain('if-none-match')
  })

  test('a FAILED photo can be uploaded again after the worker checks its hash', async () => {
    const s = await studio(), a = await album(s), base = `/studio/albums/${a.id}`, data = await jpeg(), file = describeFile(data)
    const { photoId } = await upload(s, base, Buffer.alloc(data.length), file.name, file.mime, file)
    expect(await settled(photoId)).toMatchObject({ status: 'FAILED', error: 'broken_file' })
    const retry = await upload(s, base, data, file.name, file.mime, file)
    expect(retry.plan.action).toBe('put')
    expect(retry.photoId).not.toBe(photoId)
    expect((await settled(retry.photoId)).status).toBe('READY')
    expect((await original(a.id, retry.photoId)).equals(data)).toBe(true)
  })

  test('rotated guest JPEG with GPS: upright previews without metadata, original without location or serials', async () => {
    const s = await studio(), a = await album(s), g = await guest(a.token)
    const f = join(dir, 'gps.jpg')
    writeFileSync(f, await sharp(photoFile('found-1.jpg')).withMetadata({ orientation: 6 }).toBuffer())
    execFileSync('exiftool', ['-q', '-overwrite_original', '-GPSLatitude=50.45', '-GPSLatitudeRef=N', '-GPSLongitude=30.52', '-GPSLongitudeRef=E', '-SerialNumber=SN123456', '-DateTimeOriginal=2026:08:15 17:30:00', f])
    const { photoId } = await upload(g, `/g/${a.token}`, readFileSync(f))
    const p = await settled(photoId), src = await sharp(photoFile('found-1.jpg')).metadata()
    expect(p).toMatchObject({ status: 'READY', error: null })
    expect(p.takenAt?.toISOString()).toBe('2026-08-15T17:30:00.000Z')
    expect(Math.abs(p.width! / p.height! - src.height! / src.width!)).toBeLessThan(0.01)
    const { items } = (await g.get(`/g/${a.token}/items?section=guests`)).body
    for (const size of ['t.webp', 't.jpg', 'm.webp', 'g.webp', 'g.jpg', 'l.webp', 'l.jpg']) {
      const r = await media(`${items[0].k}/${size}`)
      expect(r.status, size).toBe(200)
      expect(r.headers.get('cache-control')).toContain('immutable')
      expect((await sharp(Buffer.from(await r.arrayBuffer())).metadata()).exif, size).toBeUndefined()
    }
    const clean = await original(a.id, photoId)
    expect(await exifr.gps(clean)).toBeUndefined()
    expect(clean.includes('SN123456')).toBe(false)
    expect((await exifr.parse(clean, ['DateTimeOriginal', 'Orientation'])).DateTimeOriginal).toBeTruthy()
  })
  test('HEIC, PNG and WebP become previews; broken and disguised files fail with a reason', async () => {
    const s = await studio(), a = await album(s), g = await guest(a.token), base = `/g/${a.token}`
    const png = join(dir, 'x.png'), heic = join(dir, 'x.heic')
    writeFileSync(png, await sharp(photoFile('found-2.jpg')).resize(900).png().toBuffer())
    execFileSync('heif-enc', ['-q', '70', png, '-o', heic], { stdio: 'pipe' })
    const ok = [await upload(g, base, readFileSync(heic), 'IMG_2.HEIC', 'image/heic'), await upload(g, base, readFileSync(png), 'x.png', 'image/png'), await upload(g, base, await sharp(photoFile('found-3.jpg')).webp().toBuffer(), 'x.webp', 'image/webp')]
    for (const u of ok) expect((await settled(u.photoId)).error).toBeNull()
    const good = await jpeg()
    const bad = [await upload(g, base, good.subarray(0, good.length / 3), 'cut.jpg'), await upload(g, base, Buffer.from('<svg onload=alert(1)>'.repeat(50)), 'evil.jpg')]
    expect((await settled(bad[0]!.photoId)).error).toBe('broken_file')
    expect((await settled(bad[1]!.photoId)).error).toBe('unsupported_type')
    // A failed file can be sent again.
    expect((await g.post(`${base}/uploads`, { files: [bad[0]!.file] })).body[0].action).toBe('put')
  })
  test('guest video: 1080p MP4 with poster, location removed; over a minute is refused', async () => {
    const s = await studio(), a = await album(s), g = await guest(a.token)
    const make = (name: string, sec: number) => { const f = join(dir, name); execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=size=2560x1440:rate=30:duration=${sec}`, '-f', 'lavfi', '-i', `sine=duration=${sec}`, '-metadata', 'location=+50.4500+030.5200/', '-metadata', 'com.apple.quicktime.location.ISO6709=+50.4500+030.5200/', '-c:v', 'libx265', '-preset', 'ultrafast', '-x265-params', 'log-level=none', '-tag:v', 'hvc1', '-movflags', 'use_metadata_tags', f]); return readFileSync(f) }
    const { photoId } = await upload(g, `/g/${a.token}`, make('v.mov', 3), 'v.mov', 'video/quicktime')
    const p = await settled(photoId)
    expect(p).toMatchObject({ status: 'READY', durationMs: 3000, hls: false })
    const { items } = (await g.get(`/g/${a.token}/items?section=guests`)).body
    expect(items[0]).toMatchObject({ v: 3 })
    expect((await media(`${items[0].k}/g.webp`)).status).toBe(200)
    const out = join(dir, 'o.mp4'); writeFileSync(out, Buffer.from(await (await media(`${items[0].k}/v.mp4`)).arrayBuffer()))
    expect(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v', '-show_entries', 'stream=codec_name,width,height', '-of', 'csv=p=0', out]).toString().trim()).toBe('h264,1920,1080')
    expect((await original(a.id, photoId)).includes('50.4500')).toBe(false)
    const long = join(dir, 'long.mp4'); execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:size=64x64:rate=5:duration=65', '-c:v', 'libx264', long])
    const l = await upload(g, `/g/${a.token}`, readFileSync(long), 'long.mp4', 'video/mp4')
    expect((await settled(l.photoId)).error).toBe('video_too_long')
  })
})

describe('faces', () => {
  // Generated "same guest" shots are different people to a face model, so one face is varied instead.
  const variant = (kind: 'dark' | 'small' | 'crop' | 'selfie' | 'late') => {
    const src = sharp(photoFile('found-4.jpg'))
    if (kind === 'dark') return src.modulate({ brightness: 0.7 }).jpeg({ quality: 80 }).toBuffer()
    if (kind === 'small') return src.resize(700).jpeg({ quality: 75 }).toBuffer()
    if (kind === 'crop') return src.extract({ left: 380, top: 20, width: 640, height: 640 }).rotate(6, { background: '#888' }).jpeg().toBuffer()
    if (kind === 'late') return src.modulate({ saturation: 0.3 }).jpeg({ quality: 70 }).toBuffer()
    return src.resize(500).blur(0.6).modulate({ brightness: 1.15 }).jpeg({ quality: 70 }).toBuffer()
  }
  const search = async (g: Client, token: string, path = 'search', h: Record<string, string> = { 'x-biometric-consent': 'yes' }) => g.post(`/g/${token}/faces/${path}`, await variant('selfie'), h)
  test('off by default, search, stop list, erase on disable', async () => {
    const s = await studio(), a = await album(s), base = `/studio/albums/${a.id}`, g = await guest(a.token)
    const same: string[] = [], others: string[] = []
    for (const v of ['dark', 'small', 'crop'] as const) same.push((await upload(s, base, await variant(v), `${v}.jpg`)).photoId)
    for (const n of ['found-1.jpg', 'found-3.jpg', 'found-5.jpg']) others.push((await upload(s, base, photoFile(n), n)).photoId)
    for (const id of [...same, ...others]) await settled(id)
    expect(await w.db.face.count({ where: { albumId: a.id } })).toBe(0)
    expect((await search(g, a.token)).body.error).toBe('faces_off')
    expect((await s.put(`${base}/faces`, { enabled: true })).status).toBe(400)
    expect((await s.put(`${base}/faces`, { enabled: true, coupleAgreed: true, guestsNotified: true })).status).toBe(200)
    await until(async () => (await w.db.photo.count({ where: { albumId: a.id, facesDone: false } })) === 0)
    expect((await search(g, a.token, 'search', {})).body.error).toBe('faces_consent')
    expect((await search(g, a.token)).body.found).toBeGreaterThanOrEqual(3)
    const mine: string[] = (await g.get(`/g/${a.token}/items?section=mine`)).body.items.map((i: { id: string }) => i.id)
    for (const id of same) expect(mine).toContain(id)
    expect(mine).not.toContain(others[2])
    // "not me": gone for this guest, also after another search; still there for the rest; "forget me" clears the note
    const section = async (c: Client, q: string) => (await c.get(`/g/${a.token}/items?section=${q}`)).body.items.map((i: { id: string }) => i.id) as string[]
    expect((await g.del(`/g/${a.token}/faces/matches/${mine[0]}`)).status).toBe(200)
    expect(await section(g, 'mine')).not.toContain(mine[0])
    await search(g, a.token); expect(await section(g, 'mine')).toEqual(mine.slice(1))
    expect(await section(g, 'photographer')).toContain(mine[0])
    await g.del(`/g/${a.token}/faces/matches/${others[2]}`); expect(await w.db.faceReject.count({ where: { photoId: others[2] } })).toBe(0)
    await g.del(`/g/${a.token}/faces`); expect(await w.db.faceReject.count({ where: { photoId: mine[0] } })).toBe(0)
    // "hide me" removes the photos for everyone and keeps working for photos added later
    const other = await guest(a.token)
    expect((await search(g, a.token, 'hide')).body.hidden).toBe(mine.length)
    expect((await other.get(`/g/${a.token}/items?section=photographer`)).body.items.some((i: { id: string }) => mine.includes(i.id))).toBe(false)
    expect((await search(other, a.token)).body.error).toBe('face_hidden')
    const late = (await upload(s, base, await variant('late'), 'late.jpg')).photoId
    await until(async () => (await w.db.photo.findUniqueOrThrow({ where: { id: late } })).facesDone)
    expect((await w.db.photo.findUniqueOrThrow({ where: { id: late } })).faceHidden).toBe(true)
    await s.put(`${base}/faces`, { enabled: false })
    const [{ n }] = await w.db.$queryRaw<[{ n: bigint }]>`SELECT (SELECT count(*) FROM "FaceEmbedding" WHERE "albumId" = ${a.id}::uuid) + (SELECT count(*) FROM "FaceStop" WHERE "albumId" = ${a.id}::uuid) AS n`
    expect(Number(n)).toBe(0)
    expect(await w.app.get(Storage).list('originals', `a/${a.id}/f/`)).toEqual([])
  })
  test('blocked for EU accounts until the owner allows it, and for guests under 16', async () => {
    const pl = await studio('PL'), b = await album(pl)
    expect((await pl.put(`/studio/albums/${b.id}/faces`, { enabled: true, coupleAgreed: true, guestsNotified: true })).body.error).toBe('faces_region')
    const s = await studio(), a = await album(s), g = await guest(a.token)
    await s.put(`/studio/albums/${a.id}/faces`, { enabled: true, coupleAgreed: true, guestsNotified: true })
    expect((await g.get(`/g/${a.token}`)).body.faces).toBe(true)
    await g.post(`/g/${a.token}/session`, { under16: true })
    expect((await g.get(`/g/${a.token}`)).body.faces).toBe(false)
    expect((await search(g, a.token)).status).toBe(403)
  })
  test.each(['session', 'session with name', 'rename'])('under 16 stays set through %s', async (route) => {
    const s = await studio(), a = await album(s), base = `/g/${a.token}`, g = new Client()
    await s.put(`/studio/albums/${a.id}/faces`, { enabled: true, coupleAgreed: true, guestsNotified: true })
    expect((await g.post(`${base}/session`, { name: 'Оля', under16: true })).status).toBe(200)
    const name = route === 'session' ? undefined : 'Леся'
    for (const under16 of [false, undefined]) {
      const r = route === 'rename' ? await g.put(`${base}/name`, { name, under16 }) : await g.post(`${base}/session`, { name, under16 })
      expect(r).toMatchObject({ status: 200, body: { name: name ?? 'Оля' } })
      expect(await w.db.guest.findFirst({ where: { albumId: a.id } })).toMatchObject({ under16: true, name: name ?? 'Оля' })
    }
    expect((await g.post(`${base}/join`, { invite: a.invite })).status).toBe(200)
    expect((await g.get(base)).body).toMatchObject({ faces: false, viewer: { role: 'COUPLE', under16: true } })
    expect(await search(g, a.token)).toMatchObject({ status: 403, body: { error: 'faces_off' } })
    expect((await (await guest(a.token)).get(base)).body).toMatchObject({ faces: true, viewer: { under16: false } })
  })
  test('under 16 survives a concurrent rename with a stale guest', async () => {
    const a = await album(await studio()), g = await guest(a.token), base = `/g/${a.token}`
    const redis = w.app.get(RedisService), limit = redis.limit.bind(redis)
    const gate = vi.spyOn(redis, 'limit').mockImplementationOnce(async (...args) => {
      await limit(...args)
      expect((await g.post(`${base}/session`, { under16: true })).status).toBe(200)
    })
    try {
      expect((await g.put(`${base}/name`, { name: 'Ірина', under16: false })).status).toBe(200)
      expect((await g.get(base)).body.viewer).toMatchObject({ name: 'Ірина', under16: true })
    } finally { gate.mockRestore() }
  })
})

describe('album life', () => {
  test('comments, replies, reactions, reports, auto-hide, quarantine', async () => {
    const s = await studio(), a = await album(s), g = await guest(a.token), base = `/g/${a.token}`
    const { photoId } = await upload(s, `/studio/albums/${a.id}`, await jpeg()); await settled(photoId)
    const c1 = await g.post(`${base}/photos/${photoId}/comments`, { body: 'Яка краса' })
    expect(c1.status).toBe(201)
    const g2 = await guest(a.token, null)
    const c2 = await g2.post(`${base}/photos/${photoId}/comments`, { body: 'Так', parentId: c1.body.id })
    await g.post(`${base}/photos/${photoId}/comments`, { body: 'І я', parentId: c2.body.id })
    expect((await g.post(`${base}/photos/${photoId}/comments`, { body: 'хуйня' })).body.error).toBe('rude')
    await g.put(`${base}/photos/${photoId}/reaction`, { kind: 'heart' }); await g.put(`${base}/photos/${photoId}/reaction`, { kind: 'wow' })
    const d = (await g.get(`${base}/photos/${photoId}`)).body
    expect(d.reactions).toEqual({ wow: 1 })
    expect(d.comments.map((c: { parentId: string | null }) => c.parentId)).toEqual([null, c1.body.id, c1.body.id])
    expect((await g2.del(`${base}/comments/${c1.body.id}`)).status).toBe(404)
    for (const x of [g, g2, await guest(a.token)]) expect((await x.post(`${base}/reports`, { target: 'PHOTO', targetId: photoId, reason: 'ME' })).status).toBe(201)
    expect((await g.get(`${base}/photos/${photoId}`)).status).toBe(404)
    expect((await s.get(`/studio/albums/${a.id}/reports`)).body[0]).toMatchObject({ hidden: true })
    const k = (await s.get(`/studio/albums/${a.id}/photos?filter=hidden`)).body[0].k
    await s.post(`/studio/albums/${a.id}/moderate`, { target: 'PHOTO', ids: [photoId], action: 'DELETE', reason: 'privacy request' })
    expect((await w.db.photo.findUniqueOrThrow({ where: { id: photoId } })).visibility).toBe('QUARANTINED')
    expect((await media(`${k}/g.webp`)).ok).toBe(false)
    expect((await s.get(`/studio/albums/${a.id}/decisions`)).body.map((x: { actor: string }) => x.actor)).toEqual(['PHOTOGRAPHER', 'SYSTEM'])
  })
  test('a taken-down photo cannot be brought back or erased by guests, and leaves ready archives', async () => {
    const s = await studio(), a = await album(s), g = await guest(a.token), c = await guest(a.token), base = `/g/${a.token}`
    await c.post(`${base}/join`, { invite: a.invite })
    const { photoId } = await upload(g, base, await jpeg()); await settled(photoId)
    await s.put(`/studio/albums/${a.id}`, { downloadScope: 'ALL' })
    const zip = (await g.post(`${base}/exports`, { scope: 'ALL' })).body.token
    await until(async () => (await g.get(`/exports/${zip}`)).body.status === 'READY')
    await c.post(`${base}/reports`, { target: 'PHOTO', targetId: photoId, reason: 'ME' })
    await s.post(`/studio/albums/${a.id}/moderate`, { target: 'PHOTO', ids: [photoId], action: 'DELETE', reason: 'privacy request' })
    expect((await g.get(`/exports/${zip}`)).body).toMatchObject({ status: 'EXPIRED' })
    expect((await g.del(`${base}/photos/${photoId}`)).status).toBe(404)
    await c.post(`${base}/moderate`, { target: 'PHOTO', ids: [photoId], action: 'APPROVE' })
    expect((await w.db.photo.findUniqueOrThrow({ where: { id: photoId } })).visibility).toBe('QUARANTINED')
  })
  test('premoderation: only the author sees a pending photo until it is approved', async () => {
    const s = await studio(), a = await album(s, { premoderate: true }), g = await guest(a.token), other = await guest(a.token)
    const { photoId } = await upload(g, `/g/${a.token}`, await jpeg()); await settled(photoId)
    const n = async (c: Client) => (await c.get(`/g/${a.token}/items?section=guests`)).body.items.length
    expect([await n(g), await n(other)]).toEqual([1, 0])
    await other.post(`/g/${a.token}/join`, { invite: a.invite })
    await other.post(`/g/${a.token}/moderate`, { target: 'PHOTO', ids: [photoId], action: 'APPROVE' })
    expect(await n(await guest(a.token))).toBe(1)
  })
  test('couple selection respects the limit under parallel taps and exports names', async () => {
    const s = await studio(), a = await album(s, { selectionLimit: 2 }), c = await guest(a.token)
    await c.post(`/g/${a.token}/join`, { invite: a.invite })
    const ids: string[] = []
    for (let i = 0; i < 4; i++) ids.push((await upload(s, `/studio/albums/${a.id}`, await jpeg(), `DSC_${i}.jpg`)).photoId)
    for (const id of ids) await settled(id)
    const r = await Promise.all(ids.map((id) => c.put(`/g/${a.token}/selection/${id}`, { selected: true, note: '=чорно-біле' })))
    expect(r.filter((x) => x.status === 200)).toHaveLength(2)
    expect((await c.post(`/g/${a.token}/selection/send`)).status).toBe(200)
    expect((await c.put(`/g/${a.token}/selection/${ids[0]}`, { selected: false })).body.error).toBe('selection_sent')
    const csv = (await s.get(`/studio/albums/${a.id}/selection/export?format=csv`)).body as string
    expect(csv.trim().split('\r\n')).toHaveLength(3)
    expect(csv).toContain(`"'=чорно-біле"`)
  })
  test('zip export: repeatable request, valid archive, unique names', async () => {
    const s = await studio(), a = await album(s), g = await guest(a.token)
    for (let i = 0; i < 3; i++) await settled((await upload(s, `/studio/albums/${a.id}`, await jpeg(), 'IMG_1.jpg')).photoId)
    const one = (await g.post(`/g/${a.token}/exports`, { scope: 'ALL' })).body.token
    expect((await g.post(`/g/${a.token}/exports`, { scope: 'ALL' })).body.token).toBe(one)
    const e = await until(async () => { const x = (await g.get(`/exports/${one}`)).body; return x.status === 'READY' && x })
    const f = join(dir, 'a.zip'); writeFileSync(f, Buffer.from(await (await fetch(e.parts[0].url)).arrayBuffer()))
    expect(execFileSync('python3', ['-I', '-c', 'import sys,zipfile;z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;print(sorted(z.namelist()))', f]).toString().trim()).toBe("['IMG_1 (2).jpg', 'IMG_1 (3).jpg', 'IMG_1.jpg']")
    await s.put(`/studio/albums/${a.id}`, { download: 'OFF' })
    expect((await g.post(`/g/${a.token}/exports`, { scope: 'ALL' })).status).toBe(403)
  })
  test('deleting an album leaves no objects, faces or embeddings, and frees the quota', async () => {
    const s = await studio(), a = await album(s), g = await guest(a.token)
    await s.put(`/studio/albums/${a.id}/faces`, { enabled: true, coupleAgreed: true, guestsNotified: true })
    const { photoId } = await upload(s, `/studio/albums/${a.id}`, photoFile('found-1.jpg')); await settled(photoId)
    await upload(g, `/g/${a.token}`, await jpeg())
    await until(async () => (await w.db.face.count({ where: { albumId: a.id } })) > 0)
    const st = w.app.get(Storage), key = (await w.db.album.findUniqueOrThrow({ where: { id: a.id } })).mediaKey
    expect((await st.list('originals', `a/${a.id}/`)).length).toBeGreaterThan(2)
    expect((await s.del(`/studio/albums/${a.id}`)).status).toBe(200)
    expect((await g.get(`/g/${a.token}`)).status).toBe(404)
    await until(async () => !(await w.db.album.findUnique({ where: { id: a.id } })))
    await new Promise((r) => setTimeout(r, 2500)) // jobs that were running when the album went away
    expect([await st.list('originals', `a/${a.id}/`), await st.list('media', `${key}/`), await st.list('archive', `a/${a.id}/`)]).toEqual([[], [], []])
    const [{ n }] = await w.db.$queryRaw<[{ n: bigint }]>`SELECT (SELECT count(*) FROM "FaceEmbedding" WHERE "albumId" = ${a.id}::uuid) + (SELECT count(*) FROM "Face" WHERE "albumId" = ${a.id}::uuid) + (SELECT count(*) FROM "Photo" WHERE "albumId" = ${a.id}::uuid) AS n`
    expect(Number(n)).toBe(0)
    expect((await s.get('/auth/me')).body.usedBytes).toBe(0)
  })
})
test('archive helpers', () => {
  expect(splitParts([{ bytes: 5 }, { bytes: 6 }, { bytes: 20 }, { bytes: 1 }], 10).map((p) => p.length)).toEqual([1, 1, 1, 1])
  expect(splitParts([{ bytes: 5 }, { bytes: 5 }, { bytes: 1 }], 10).map((p) => p.length)).toEqual([2, 1])
  expect(uniqueNames(['a.jpg', 'A.JPG', 'a.jpg'])).toEqual(['a.jpg', 'A (2).JPG', 'a (3).jpg'])
})
