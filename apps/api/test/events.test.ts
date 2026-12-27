import archiver from 'archiver'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { buffer } from 'node:stream/consumers'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { Storage } from '../src/core/storage'
import { ImportProcessor } from '../src/jobs/import'
import { album, guest, jpeg, start, studio, until, upload } from './world'

let w: Awaited<ReturnType<typeof start>>
const PORT = Number(process.env.PORT) + 2, at = (p: string) => `http://127.0.0.1:${PORT}${p}`
const routes = new Map<string, (q: IncomingMessage, r: ServerResponse) => void>(), hits: { url: string; range?: string; key?: string }[] = []
const server = createServer((q, r) => { const u = new URL(q.url!, at('/')); hits.push({ url: q.url!, range: q.headers.range, key: q.headers['x-goog-api-key'] as string }); const f = routes.get(u.pathname); if (f) f(q, r); else r.writeHead(404).end('{}') })
beforeAll(async () => { w = await start({ workers: true }); await new Promise<void>((ok) => server.listen(PORT, ok)) })
afterAll(async () => { await w.stop(); server.closeAllConnections(); server.close() })
const zipOf = async (files: [string, Buffer][]) => { const z = archiver('zip', { store: true }), out = z.pipe(new PassThrough()); for (const [name, b] of files) z.append(b, { name, date: new Date('2026-08-15T15:00:00Z') }); void z.finalize(); return buffer(out) }
const over = (id: string) => until(async () => { const i = (await w.db.import.findFirst({ where: { albumId: id }, orderBy: { createdAt: 'desc' } }))!; return ['DONE', 'FAILED', 'CANCELED'].includes(i.status) ? i : null })
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex')

describe('moving a shoot in', () => {
  test('ZIP: folders, junk, unsuitable files, repeats; bytes are counted once; running again adds nothing', async () => {
    const s = await studio(), a = await album(s), [p1, p2, p3] = await Promise.all([jpeg(), jpeg(), jpeg()])
    await upload(s, `/studio/albums/${a.id}`, p3)
    const zip = await zipOf([['Весілля/Ранок/IMG_1.jpg', p1], ['Весілля/Вечір/IMG_1.jpg', p2], ['Весілля/уже є.jpg', p3], ['Весілля/знову.jpg', p1], ['Весілля/DSC_1.NEF', Buffer.from('raw')], ['__MACOSX/._IMG_1.jpg', Buffer.from('x')], ['Весілля/.DS_Store', Buffer.from('x')]])
    routes.set('/a.zip', (_q, r) => r.writeHead(200, { 'content-type': 'application/zip', 'content-length': zip.length }).end(zip))
    expect((await s.post(`/studio/albums/${a.id}/imports`, { url: at('/a.zip') })).status).toBe(200)
    const i = await over(a.id)
    expect(i).toMatchObject({ status: 'DONE', total: 5, added: 2, duplicates: 2, failed: 1, url: '', problems: [{ name: 'DSC_1.NEF', reason: 'unsupported_type' }] })
    await until(async () => (await w.db.photo.count({ where: { albumId: a.id, status: 'READY', source: 'PHOTOGRAPHER' } })) === 3)
    expect((await s.get('/auth/me')).body.usedBytes).toBe(p1.length + p2.length + p3.length)
    expect((await s.get(`/studio/albums/${a.id}`)).body.import).toMatchObject({ status: 'DONE', added: 2 })
    expect((await s.get(`/studio/albums/${a.id}`)).body.import.url).toBeUndefined()
    const got = await buffer(await w.app.get(Storage).stream('originals', `a/${a.id}/o/${(await w.db.photo.findFirstOrThrow({ where: { albumId: a.id, sha256: sha(p1) } })).id}`))
    expect(got.equals(p1)).toBe(true)
    await s.post(`/studio/albums/${a.id}/imports`, { url: at('/a.zip') })
    expect(await over(a.id)).toMatchObject({ status: 'DONE', added: 0, duplicates: 4 })
  })
  test('a dropped connection continues from the same byte, a worker restart keeps the numbers right', async () => {
    const s = await studio(), a = await album(s), zip = await zipOf([['1.jpg', await jpeg(400_000)], ['2.jpg', await jpeg(400_000)]]), half = Math.floor(zip.length / 2)
    let calls = 0
    routes.set('/drop.zip', (q, r) => {
      const from = Number(/bytes=(\d+)-/.exec(q.headers.range ?? '')?.[1] ?? 0), head = { etag: '"v1"', 'accept-ranges': 'bytes', 'content-length': zip.length - from }
      if (calls++ === 0) { r.writeHead(200, head); r.write(zip.subarray(0, half), () => setTimeout(() => r.destroy(), 100)); return }
      r.writeHead(from ? 206 : 200, head).end(zip.subarray(from))
    })
    await s.post(`/studio/albums/${a.id}/imports`, { url: at('/drop.zip') })
    const i = await over(a.id)
    expect(i).toMatchObject({ status: 'DONE', added: 2 })
    expect(hits.filter((h) => h.url === '/drop.zip').map((h) => h.range)).toEqual([undefined, `bytes=${half}-`])
    await w.db.import.update({ where: { id: i.id }, data: { status: 'RUNNING', url: at('/drop.zip') } })
    await w.worker!.app.get(ImportProcessor).run(i.id)
    expect(await over(a.id)).toMatchObject({ status: 'DONE', added: 2, duplicates: 0 })
  })
  test('what is behind the link decides the message', async () => {
    const s = await studio(), a = await album(s)
    routes.set('/page', (_q, r) => r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end('<html>'))
    routes.set('/closed', (_q, r) => r.writeHead(403).end())
    routes.set('/rar', (_q, r) => r.writeHead(200, { 'content-type': 'application/octet-stream' }).end('Rar!....................'))
    routes.set('/loop', (_q, r) => r.writeHead(302, { location: '/loop' }).end())
    routes.set('/huge', (_q, r) => { r.writeHead(200, { 'content-length': 900e9 }); r.flushHeaders() })
    const empty = await zipOf([['.DS_Store', Buffer.from('x')]]); routes.set('/empty', (_q, r) => r.end(empty))
    for (const [p, error] of [['/page', 'import_page'], ['/closed', 'import_closed'], ['/rar', 'import_not_zip'], ['/loop', 'import_closed'], ['/huge', 'import_too_large'], ['/empty', 'import_empty']] as const) {
      expect((await s.post(`/studio/albums/${a.id}/imports`, { url: at(p) })).status).toBe(200)
      expect(await over(a.id), p).toMatchObject({ status: 'FAILED', error })
    }
    expect((await s.post(`/studio/albums/${a.id}/imports`, { url: 'ні' })).body.error).toBe('import_link')
    expect((await (await studio()).post(`/studio/albums/${a.id}/imports`, { url: at('/empty') })).status).toBe(404)
  })
  test('stops at the plan limit, one at a time, and on request', async () => {
    const s = await studio(), a = await album(s), zip = await zipOf([['1.jpg', await jpeg()], ['2.jpg', await jpeg()], ['3.jpg', await jpeg()]])
    routes.set('/q.zip', (_q, r) => r.end(zip))
    await w.db.photographer.update({ where: { id: s.id }, data: { usedBytes: 10_000_000_000n - 1000n } })
    await s.post(`/studio/albums/${a.id}/imports`, { url: at('/q.zip') })
    expect(await over(a.id)).toMatchObject({ status: 'FAILED', error: 'quota_exceeded', added: 0 })
    await w.db.photographer.update({ where: { id: s.id }, data: { usedBytes: 0n } })
    let let_go = () => {}
    routes.set('/slow.zip', (_q, r) => { r.writeHead(200, { 'content-length': zip.length }); r.write(zip.subarray(0, 1000)); let_go = () => r.end(zip.subarray(1000)) })
    const both = await Promise.all([1, 2].map(() => s.post(`/studio/albums/${a.id}/imports`, { url: at('/slow.zip') })))
    expect(both.map((r) => r.status).sort()).toEqual([200, 409])
    await until(async () => hits.some((h) => h.url === '/slow.zip'))
    expect((await s.del(`/studio/albums/${a.id}/imports/active`)).status).toBe(200)
    let_go(); await new Promise((r) => setTimeout(r, 1500))
    expect(await over(a.id)).toMatchObject({ status: 'CANCELED', added: 0 })
    expect(await w.db.photo.count({ where: { albumId: a.id } })).toBe(0)
  })
  test('Google Drive: nested folders, pages, shortcuts, known checksums are not downloaded, busy answers are waited out', async () => {
    const s = await studio(), a = await album(s), [p1, p2, p3, p4] = await Promise.all([jpeg(), jpeg(), jpeg(), jpeg()]), F = 'application/vnd.google-apps.folder'
    await upload(s, `/studio/albums/${a.id}`, p3)
    const meta = (id: string, b: Buffer, sum = true) => ({ id, name: `${id}.jpg`, mimeType: 'image/jpeg', size: String(b.length), ...(sum ? { sha256Checksum: sha(b) } : {}), createdTime: '2026-08-15T15:00:00.000Z' })
    const json = (r: ServerResponse, v: object) => r.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(v))
    let busy = 2
    routes.set('/drive/v3/files/folder-root-1', (_q, r) => json(r, { id: 'folder-root-1', name: 'Весілля', mimeType: F }))
    routes.set('/drive/v3/files', (q, r) => {
      const u = new URL(q.url!, at('/')), query = u.searchParams.get('q')!
      if (busy-- > 0) return void r.writeHead(429).end('{"error":{"errors":[{"reason":"rateLimitExceeded"}]}}')
      if (query.includes('folder-root-1')) return json(r, u.searchParams.get('pageToken') ? { files: [meta('photo-2', p2, false), { id: 'doc', name: 'План', mimeType: 'application/vnd.google-apps.document' }] } : { nextPageToken: 'n', files: [meta('photo-1', p1), { id: 'sub', name: 'Гості', mimeType: F }, { id: 'sc', name: 'ярлик', mimeType: 'application/vnd.google-apps.shortcut', shortcutDetails: { targetId: 'photo-4', targetMimeType: 'image/jpeg', targetResourceKey: '0-rk' } }] })
      json(r, { files: [meta('photo-3', p3), { id: 'back', name: 'назад', mimeType: 'application/vnd.google-apps.shortcut', shortcutDetails: { targetId: 'folder-root-1', targetMimeType: F } }] })
    })
    for (const [id, b] of [['photo-1', p1], ['photo-2', p2], ['photo-3', p3], ['photo-4', p4]] as const) routes.set(`/drive/v3/files/${id}`, (q, r) => (q.url!.includes('alt=media') ? r.end(b) : json(r, meta(id, b))))
    expect((await s.post(`/studio/albums/${a.id}/imports`, { url: 'https://drive.google.com/drive/folders/folder-root-1?usp=sharing' })).status).toBe(200)
    expect(await over(a.id)).toMatchObject({ status: 'DONE', kind: 'drive', total: 5, added: 3, duplicates: 1, failed: 1 })
    expect(hits.some((h) => h.url.includes('photo-3') && h.url.includes('alt=media'))).toBe(false)
    expect(hits.filter((h) => h.url.startsWith('/drive')).every((h) => h.key === 'test-key' && !h.url.includes('test-key'))).toBe(true)
    await until(async () => (await w.db.photo.count({ where: { albumId: a.id, status: 'READY' } })) === 4)
  })
})

describe('voice wishes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'v-')), sound = (name: string, seconds: number, args: string[]) => { const f = join(dir, name); execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `sine=frequency=300:duration=${seconds}`, ...args, f]); return readFileSync(f) }
  const heard = (id: string) => until(async () => { const x = await w.db.wish.findUnique({ where: { id } }); return x && x.status !== 'PROCESSING' ? x : null })
  test('WebM and MP4 become one format; only the couple and the author can reach them', async () => {
    const s = await studio(), a = await album(s), g = await guest(a.token, 'Оля'), other = await guest(a.token, 'Ігор'), couple = await guest(a.token, null)
    await couple.post(`/g/${a.token}/join`, { invite: a.invite })
    await w.db.subscriber.create({ data: { albumId: a.id, email: 'couple@example.com', role: 'COUPLE', locale: 'uk', unsubToken: `u-${a.id}` } })
    const base = `/g/${a.token}/wishes`, webm = sound('a.webm', 3, ['-c:a', 'libopus', '-f', 'webm']), mp4 = sound('b.mp4', 2, ['-c:a', 'aac', '-movflags', 'frag_keyframe+empty_moov'])
    const r1 = await g.post(base, webm), r2 = await g.post(base, mp4)
    expect(r1.status).toBe(201)
    const x = await heard(r1.body.id)
    expect(x).toMatchObject({ status: 'READY' }); expect(x.durationMs).toBeGreaterThan(2800); expect(x.durationMs).toBeLessThan(3300); expect(x.peaks).toHaveLength(48); expect(Math.max(...x.peaks)).toBe(100)
    expect((await heard(r2.body.id)).status).toBe('READY')
    expect((await g.get(`/g/${a.token}`)).body.wishes).toEqual({ on: true, count: 0 })
    expect((await couple.get(`/g/${a.token}`)).body.wishes).toEqual({ on: true, count: 2 })
    expect((await other.get(base)).body).toEqual([])
    expect((await couple.get(base)).body[0]).toMatchObject({ author: 'Оля', mine: false, status: 'READY' })
    expect((await other.get(`${base}/${r1.body.id}/audio`)).status).toBe(404)
    expect((await other.del(`${base}/${r1.body.id}`)).status).toBe(404)
    expect((await other.get(`${base}/all.zip`)).status).toBe(403)
    expect((await s.get(`/g/${a.token}/wishes`)).status).toBe(401)
    for (const c of [couple, g]) { const r = await c.get(`${base}/${r1.body.id}/audio`); expect(r.status).toBe(302); const f = await fetch(r.headers.get('location')!); expect(f.status).toBe(200); expect(Buffer.from(await f.arrayBuffer()).toString('latin1', 4, 8)).toBe('ftyp') }
    const zip = await fetch(`http://127.0.0.1:${process.env.PORT}/api${base}/all.zip`, { headers: { cookie: [...couple.jar].map(([k, v]) => `${k}=${v}`).join('; ') } })
    expect(Buffer.from(await zip.arrayBuffer()).subarray(0, 2).toString()).toBe('PK')
    expect((await s.get(`/studio/albums/${a.id}`)).body.counts.wishes).toBe(2)
    // Deleting gives the space back and leaves nothing in storage.
    expect((await g.del(`${base}/${r1.body.id}`)).status).toBe(200); expect((await couple.del(`${base}/${r2.body.id}`)).status).toBe(200)
    expect(Number((await w.db.album.findUniqueOrThrow({ where: { id: a.id } })).usedBytes)).toBe(0)
    expect(await w.app.get(Storage).list('originals', `a/${a.id}/w/`)).toEqual([])
  })
  test('three per guest even in parallel, junk and silence of a second fail and give space back, off means off', async () => {
    const s = await studio(), a = await album(s), g = await guest(a.token), h = await guest(a.token), base = `/g/${a.token}/wishes`, ok = sound('c.ogg', 1.5, ['-c:a', 'libopus'])
    const five = await Promise.all(Array.from({ length: 5 }, () => g.post(base, ok)))
    expect(five.map((r) => r.status).sort()).toEqual([201, 201, 201, 409, 409])
    await w.db.guest.updateMany({ where: { albumId: a.id, wishes: { some: {} } }, data: { files: 300 } })
    expect((await g.post(base, ok)).body.error).toBe('wish_limit')
    const junk = await h.post(base, Buffer.alloc(5000, 7)), short = await h.post(base, sound('d.wav', 0.3, []))
    const list = await h.post(base, Buffer.from(`#EXTM3U\n#EXT-X-TARGETDURATION:5\n#EXTINF:5,\nfile:///etc/passwd\n#EXT-X-ENDLIST\n${' '.repeat(600)}`))
    for (const r of [junk, short, list]) expect((await heard(r.body.id)).status).toBe('FAILED')
    expect(await w.db.guest.findFirst({ where: { albumId: a.id, wishes: { some: { status: 'FAILED' } } } })).toMatchObject({ bytes: 0n, files: 0 })
    expect((await h.del(`${base}/${junk.body.id}`)).status).toBe(200)
    expect(await w.db.guest.findFirst({ where: { albumId: a.id, wishes: { some: { status: 'FAILED' } } } })).toMatchObject({ bytes: 0n, files: 0 })
    expect((await h.post(base, Buffer.from('x'))).body.error).toBe('wish_broken')
    await s.put(`/studio/albums/${a.id}`, { wishes: false })
    expect((await h.post(base, ok)).body.error).toBe('wishes_off')
    expect((await h.get(`/g/${a.token}`)).body.wishes.on).toBe(false)
  })
  test('a long recording is cut to a minute', async () => {
    const s = await studio(), a = await album(s), g = await guest(a.token), r = await g.post(`/g/${a.token}/wishes`, sound('e.webm', 90, ['-c:a', 'libopus', '-b:a', '24k', '-f', 'webm']))
    const x = await heard(r.body.id); expect(x.durationMs).toBeGreaterThan(59_000); expect(x.durationMs).toBeLessThan(62_000)
  })
})
