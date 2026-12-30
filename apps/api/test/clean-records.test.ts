import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import * as metadata from '../src/jobs/metadata'
import { cleanRecords, parseArgs } from '../src/clean-records'
import { originalKey, Storage } from '../src/core/storage'
import { describeFile, photoFile, start, studio } from './world'

let w: Awaited<ReturnType<typeof start>>, storage: Storage
const dir = mkdtempSync(join(tmpdir(), 'records-test-'))
beforeAll(async () => { w = await start({ workers: false }); storage = w.app.get(Storage) })
afterAll(async () => { rmSync(dir, { recursive: true, force: true }); await w.stop() })

async function fixtures() {
  const jpg = join(dir, 'camera.jpg'), png = join(dir, 'frame.png'), heic = join(dir, 'camera.heic'), video = join(dir, 'movie.mp4')
  const image = sharp(photoFile('found-1.jpg')).resize(128, 96)
  await image.clone().png().toFile(png)
  await image.clone().withMetadata({ orientation: 6 }).jpeg().toFile(jpg)
  execFileSync('heif-enc', ['-q', '70', png, '-o', heic], { stdio: 'pipe' })
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', png, '-f', 'lavfi', '-i', 'anullsrc', '-t', '0.2', '-c:v', 'libx264', '-c:a', 'aac', video])
  const clean = readFileSync(jpg), still = readFileSync(heic)
  execFileSync('exiftool', ['-overwrite_original', '-GPSLatitude=50.45678', '-GPSLongitude=30.52345', jpg, heic])
  execFileSync('exiftool', ['-overwrite_original', '-Keys:GPSCoordinates=50.45678, 30.52345', video])
  return { clean, still, jpg: readFileSync(jpg), heic: readFileSync(heic), video: readFileSync(video) }
}

async function stored(key: string) {
  const file = join(dir, randomUUID())
  const source = await storage.download('originals', key, file)
  return { bytes: readFileSync(file), source }
}
function gps(bytes: Buffer) {
  const file = join(dir, 'check')
  writeFileSync(file, bytes)
  return execFileSync('exiftool', ['-s', '-n', '-GPSLatitude', '-GPSCoordinates', file]).toString()
}

async function setup() {
  const { db } = w, owner = await studio(), ids: string[] = []
  async function add(bytes: Buffer, mime = 'image/jpeg', source: 'PHOTOGRAPHER' | 'GUEST' = 'GUEST', keepGps = false) {
    const { id: albumId } = await db.album.create({ data: { photographerId: owner.id, nameA: 'Test', eventDate: new Date(),
      token: randomUUID(), liveToken: randomUUID(), inviteToken: randomUUID(), mediaKey: randomUUID(), keepGps } }), { id, sha256 } = describeFile(bytes)
    ids.push(albumId)
    const key = originalKey(albumId, id)
    await db.photo.create({ data: { albumId, id, sha256, mime, bytes: BigInt(bytes.length), filename: 'private-camera.jpg', secret: randomUUID(),
      source, kind: mime.startsWith('video') ? 'VIDEO' : 'PHOTO', status: 'READY', sortAt: new Date() } })
    await storage.put('originals', key, bytes, mime)
    return { id, key, albumId }
  }
  // Other test files share the slot. Limit this run to the fixtures.
  const scoped = db.$extends({ query: { $allModels: { async $allOperations({ args, query }) {
    if ('where' in args) Object.assign(args.where!, { albumId: { in: ids } })
    return query(args)
  } } } }) as unknown as typeof db
  const run = (mode: 'count' | 'inspect' | 'apply', extras = false, store = storage) => cleanRecords(mode, scoped, store, undefined, extras)
  return { db, ids, owner, add, run }
}

test('counts, inspects and cleans eligible originals once, preserving content and active subscribers', async () => {
  const { db, ids, owner, add, run } = await setup()
  const { jpg, heic, video, clean } = await fixtures()
  const guest = await add(jpg), h = await add(heic, 'image/heic'), v = await add(video, 'video/mp4')
  const off = await add(jpg, 'image/jpeg', 'PHOTOGRAPHER'), on = await add(jpg, 'image/jpeg', 'PHOTOGRAPHER', true), plain = await add(clean)
  const { albumId } = guest, expiresAt = new Date(Date.now() + 3600000)
  await db.export.create({ data: { albumId, token: randomUUID(), status: 'READY', original: true, expiresAt, photoIds: [guest.id] } })
  for (const unsubscribed of [true, false]) await db.subscriber.create({ data: { albumId, email: String(unsubscribed) + '@example.com', unsubscribed, locale: 'uk', unsubToken: randomUUID() } })
  const where = { albumId: { in: ids } }, orderBy = { id: 'asc' as const }
  const rows = async () => [await db.album.findMany({ where: { id: { in: ids } }, orderBy }), await db.photo.findMany({ where, orderBy }),
    await db.export.findMany({ where }), await db.photographer.findUnique({ where: { id: owner.id } })]
  const subs = () => db.subscriber.findMany({ where, orderBy })
  const objects = () => Promise.all([guest, h, v, off, on, plain].map(p => stored(p.key)))
  const before = await rows(), subscribers = await subs(), files = await objects()
  const put = vi.spyOn(storage, 'put'), download = vi.spyOn(storage, 'download')
  const count = await run('count')
  expect(download).not.toHaveBeenCalled()
  expect(await rows()).toEqual(before)
  expect(await subs()).toEqual(subscribers)
  expect(await objects()).toEqual(files)
  expect(count).toMatchObject({ toDelete: 1, readyArchives: 1, latestExpiry: expiresAt, originals: { PHOTO: { GUEST: { checked: 3 } } } })
  const inspect = await run('inspect')
  expect(inspect.originals.PHOTO.GUEST).toMatchObject({ wouldChange: 2, clean: 1 })
  expect(inspect.originals.VIDEO.GUEST.wouldChange).toBe(1)
  expect(put).not.toHaveBeenCalled()
  expect(await rows()).toEqual(before)
  expect(await subs()).toEqual(subscribers)
  expect(await objects()).toEqual(files)
  const applied = await run('apply')
  expect(applied).toMatchObject({ deleted: 1, issues: [], originals: { PHOTO: { GUEST: { changed: 2 }, PHOTOGRAPHER: { changed: 1, clean: 1 } }, VIDEO: { GUEST: { changed: 1 } } } })
  expect(await rows()).toEqual(before)
  expect(await subs()).toEqual(subscribers.filter(s => !s.unsubscribed))
  const after = await objects()
  for (const [i, file] of after.entries()) {
    if (i < 4) {
      expect(gps(files[i]!.bytes)).toContain('GPS')
      expect(gps(file.bytes)).toBe('')
      expect(file.source).toBe(i === 2 ? undefined : describeFile(files[i]!.bytes).sha256)
    } else expect(file).toEqual(files[i])
  }
  expect(put).toHaveBeenCalledTimes(4)
  expect(await run('apply')).toMatchObject({ deleted: 0, issues: [], originals: { VIDEO: { GUEST: { clean: 1 } } } })
  expect(put).toHaveBeenCalledTimes(4)
  expect(JSON.stringify([count, inspect, applied])).not.toMatch(/@|private-camera|50\.456|30\.523/)
  put.mockRestore()
  download.mockRestore()

  ids.length = 0
  const bad = await add(Buffer.from('invalid')), missing = await add(jpg), archived = await add(jpg), race = await add(jpg), valid = await add(jpg)
  await db.photo.update({ where: { id: archived.id }, data: { archivedAt: new Date() } })
  await storage.remove('originals', [missing.key])
  const upload = storage.put.bind(storage)
  const spy = vi.spyOn(storage, 'put').mockImplementation(async (...args) => {
    if (args[1] === race.key) await db.photo.delete({ where: { id: race.id } })
    await upload(...args)
  })
  const result = await run('apply')
  spy.mockRestore()
  expect(result).toMatchObject({ archived: 1, issues: [{ id: bad.id, reason: 'decode' }], originals: { PHOTO: { GUEST: { unresolved: 1, missing: 1, changed: 2 } } } })
  expect(await storage.size('originals', race.key)).toBeNull()
  expect((await stored(bad.key)).bytes.toString()).toBe('invalid')
  expect((await stored(archived.key)).bytes).toEqual(jpg)
  expect(gps((await stored(valid.key)).bytes)).toBe('')

  ids.length = 0
  const altered = await add(jpg)
  const cleaner = vi.spyOn(metadata, 'cleanMetadata').mockImplementationOnce(async file => {
    writeFileSync(file, await sharp(clean).flop().withMetadata({ orientation: 6 }).jpeg().toBuffer())
    return { changed: true, date: undefined }
  })
  expect((await run('apply')).issues).toEqual([{ id: altered.id, reason: 'content mismatch' }])
  cleaner.mockRejectedValueOnce(new Error('private-camera.jpg'))
  expect((await run('apply')).issues).toEqual([{ id: altered.id, reason: 'clean' }])
  cleaner.mockRestore()
  expect((await stored(altered.key)).bytes).toEqual(jpg)

  const fetch = storage.download.bind(storage)
  const archive = vi.spyOn(storage, 'download').mockImplementationOnce(async (...args) => {
    const source = await fetch(...args)
    await db.photo.update({ where: { id: altered.id }, data: { archivedAt: new Date() } })
    return source
  })
  expect((await run('apply')).originals.PHOTO.GUEST.skipped).toBe(1)
  archive.mockRestore()
  expect((await stored(altered.key)).bytes).toEqual(jpg)
})

async function picture(large = false) {
  const file = join(dir, randomUUID() + (large ? '.png' : '.jpg'))
  const image = sharp(photoFile('found-1.jpg'))
  await (large ? image.resize(2500, 2400).png({ compressionLevel: 0 }) : image.resize(128, 96).jpeg()).toFile(file)
  execFileSync('exiftool', ['-overwrite_original', '-GPSLatitude=50.45678', file])
  return readFileSync(file)
}

test.each([false, true])('a replacement after the row check wins the conditional write (large=%s)', async large => {
  const { add, run } = await setup(), bytes = await picture(large)
  if (large) expect(bytes.length).toBeGreaterThan(16 << 20)
  const mime = large ? 'image/png' : 'image/jpeg', { key } = await add(bytes, mime)
  const put = storage.put.bind(storage), next = photoFile('found-1.jpg')
  const spy = vi.spyOn(storage, 'put').mockImplementationOnce(async (...args) => {
    await put('originals', key, next, 'image/jpeg')
    return put(...args)
  })
  const result = await run('apply')
  spy.mockRestore()
  expect(result.originals.PHOTO.GUEST).toMatchObject({ skipped: 1, changed: 0, unresolved: 0 })
  expect((await stored(key)).bytes.equals(next)).toBe(true)
  if (large) {
    await put('originals', key, bytes, mime)
    expect((await run('apply')).originals.PHOTO.GUEST.changed).toBe(1)
    expect((await storage.size('originals', key))!).toBeGreaterThan(16 << 20)
  }
})

test('a clean picture needs no source proof', async () => {
  const { add, run } = await setup(), { key } = await add(await picture())
  const clean = await sharp(photoFile('found-1.jpg')).resize(128, 96).jpeg().toBuffer()
  await storage.put('originals', key, clean, 'image/jpeg')
  const store = new Storage(), put = vi.spyOn(store, 'put')
  for (const mode of ['inspect', 'apply'] as const) {
    expect.soft(await run(mode, false, store)).toMatchObject({ issues: [], originals: { PHOTO: { GUEST: { clean: 1 } } } })
  }
  expect(put).not.toHaveBeenCalled()
  expect((await stored(key)).bytes).toEqual(clean)
})

test('a batch skips the next row before download if it becomes FAILED', async () => {
  const { db, add, run } = await setup(), jpg = await picture()
  const rows = [await add(jpg), await add(jpg)]
  const store = new Storage(), download = store.download.bind(store)
  const spy = vi.spyOn(store, 'download').mockImplementationOnce(async (...args) => {
    const next = rows.find(row => row.key !== args[1])!
    await db.photo.update({ where: { id: next.id }, data: { status: 'FAILED' } })
    return download(...args)
  })
  const result = await run('inspect', false, store)
  expect(spy).toHaveBeenCalledTimes(1)
  expect(result.originals.PHOTO.GUEST).toMatchObject({ checked: 2, skipped: 1, wouldChange: 1 })
})

test('a video that needs cleaning requires source proof', async () => {
  const { add, run } = await setup(), { video } = await fixtures()
  const { id, key } = await add(Buffer.concat([video, Buffer.from('tail')]), 'video/mp4')
  await storage.put('originals', key, video, 'video/mp4')
  expect((await run('apply')).issues).toEqual([{ id, reason: 'identity' }])
  expect((await stored(key)).bytes).toEqual(video)
})

test('rejects a different picture without an authenticated matching source', async () => {
  const { add, run } = await setup(), jpg = await picture()
  const { id, key } = await add(photoFile('found-1.jpg'))
  await storage.put('originals', key, jpg, 'image/jpeg')
  expect((await run('apply')).issues).toEqual([{ id, reason: 'identity' }])
  expect((await stored(key)).bytes.equals(jpg)).toBe(true)
})

test('the sweep leaves a replacement stored after the write intact', async () => {
  const { db, add, run } = await setup(), { id, key } = await add(await picture())
  const put = storage.put.bind(storage), next = photoFile('found-1.jpg')
  const spy = vi.spyOn(storage, 'put').mockImplementationOnce(async (...args) => {
    const result = await put(...args)
    await db.photo.delete({ where: { id } })
    await put('originals', key, next, 'image/jpeg')
    return result
  })
  const remove = vi.spyOn(storage['s3'], 'send')
  const result = await run('apply')
  const calls = remove.mock.calls.map(([cmd]) => cmd as { input: { Key?: string } }).filter(cmd => cmd.input.Key === key)
  remove.mockRestore()
  spy.mockRestore()
  expect(calls.at(-1)?.constructor.name).toBe('HeadObjectCommand')
  expect(result.issues).toEqual([])
  expect(await storage.size('originals', key)).toBe(next.length)
  expect((await stored(key)).bytes.equals(next)).toBe(true)
})

test('skips a status change between download and upload', async () => {
  const { db, add, run } = await setup(), jpg = await picture(), { id, key } = await add(jpg)
  const download = storage.download.bind(storage)
  const spy = vi.spyOn(storage, 'download').mockImplementationOnce(async (...args) => {
    const source = await download(...args)
    await db.photo.update({ where: { id }, data: { status: 'FAILED' } })
    return source
  })
  const result = await run('apply')
  spy.mockRestore()
  expect(result.originals.PHOTO.GUEST).toMatchObject({ skipped: 1, changed: 0, unresolved: 0 })
  expect((await stored(key)).bytes.equals(jpg)).toBe(true)
})

test('a conflicting write skips the file without sweeping it', async () => {
  const { db, add, run } = await setup(), jpg = await picture(), { id, key } = await add(jpg)
  const spy = vi.spyOn(storage, 'put').mockImplementationOnce(async (_bucket, _key, body) => {
    if (!Buffer.isBuffer(body)) body.destroy()
    await db.photo.delete({ where: { id } })
    throw Object.assign(new Error(), { $metadata: { httpStatusCode: 409 } })
  })
  const result = await run('apply')
  spy.mockRestore()
  expect(result.originals.PHOTO.GUEST).toMatchObject({ skipped: 1, changed: 0, unresolved: 0 })
  expect((await stored(key)).bytes.equals(jpg)).toBe(true)
})

function withPreview(base: Buffer, jpeg: Buffer, width: number, height: number) {
  const location = Buffer.from('000200000000000000010000000000000000', 'hex')
  const info = Buffer.from('00000015696e666502000001000200006a70656700', 'hex')
  // Give the JPEG its own dimensions and share the RGB channel depths.
  // Property indices are one-based and heif-enc may also write a colour profile.
  const size = Buffer.from('0000001469737065000000000000000000000000', 'hex')
  size.writeUInt32BE(width, 12)
  size.writeUInt32BE(height, 16)
  const association = Buffer.from([0, 2, 2, 0, 0])
  const shift = location.length + info.length + size.length + association.length
  const grow = (name: string, by: number) => {
    const start = base.indexOf(name) - 4, size = base.readUInt32BE(start)
    base.writeUInt32BE(size + by, start)
    return start + size
  }
  const loc = grow('iloc', location.length), end = grow('iinf', info.length)
  const props = grow('ipco', size.length), associations = grow('ipma', association.length)
  let next = 1, pixi = 0
  for (let p = base.indexOf('ipco') + 4; p < props; p += base.readUInt32BE(p)) {
    if (base.toString('ascii', p + 4, p + 8) === 'pixi') pixi = next
    next++
  }
  expect(pixi).toBeGreaterThan(0)
  association[3] = next
  association[4] = pixi
  base.writeUInt32BE(2, base.indexOf('ipma') + 8)
  grow('iprp', size.length + association.length)
  grow('meta', shift)
  grow('mdat', jpeg.length)
  base.writeUInt16BE(2, base.indexOf('iloc') + 10)
  base.writeUInt16BE(2, base.indexOf('iinf') + 8)
  base.writeUInt32BE(base.readUInt32BE(loc - 14) + shift, loc - 14)
  location.writeUInt32BE(base.length + shift, 4)
  location.writeUInt32BE(jpeg.length, 14)
  return Buffer.concat([base.subarray(0, loc), location, base.subarray(loc, end), info, base.subarray(end, props), size,
    base.subarray(props, associations), association, base.subarray(associations), jpeg])
}

test('only inspection and application accept the extras option', () => {
  for (const mode of ['inspect', 'apply']) expect(parseArgs(['--' + mode, '--with-extras'])).toEqual({ mode, withExtras: true })
  for (const args of [['--with-extras'], ['--apply', '--inspect'], ['--apply', '--with-extras', '--with-extras'], ['--unknown']]) expect(parseArgs(args)).toBeNull()
})

test('failed uploads are counted without reading their objects', async () => {
  const { db, add, run } = await setup(), jpg = await picture(), { id, key } = await add(jpg)
  await db.photo.update({ where: { id }, data: { status: 'FAILED' } })
  const store = new Storage(), download = vi.spyOn(store, 'download')
  for (const mode of ['count', 'inspect', 'apply'] as const) {
    expect.soft(await run(mode, false, store)).toMatchObject({ failedUploads: 1, issues: [], originals: { PHOTO: { GUEST: { checked: 0 } } } })
  }
  expect(download).not.toHaveBeenCalled()
  expect((await stored(key)).bytes).toEqual(jpg)
})

test.each([200, 412, 409])('apply stops when the If-Match probe is inconclusive (status=%i)', async status => {
  const { db, add, run } = await setup(), jpg = await picture(), { albumId, key } = await add(jpg)
  await db.subscriber.create({ data: { albumId, email: 'test@example.com', unsubscribed: true, locale: 'uk', unsubToken: randomUUID() } })
  const store = new Storage()
  const probes: string[] = []
  store['s3'].middlewareStack.add((next, context) => async args => {
    const input = args.input as { Key?: string; IfMatch?: string }
    if (context.commandName !== 'PutObjectCommand' || !input.IfMatch || input.Key === key) return next(args)
    probes.push(input.Key!)
    if (status === 409) throw Object.assign(new Error(), { $metadata: { httpStatusCode: status } })
    delete input.IfMatch
    const result = await next(args)
    if (status === 412) throw Object.assign(new Error(), { $metadata: { httpStatusCode: status } })
    return result
  }, { step: 'initialize' })
  await expect(run('apply', false, store)).rejects.toThrow(/If-Match/)
  expect(probes).toHaveLength(3)
  for (const probe of probes) expect(await storage.size('originals', probe)).toBeNull()
  expect(await db.subscriber.count({ where: { albumId } })).toBe(1)
  expect((await stored(key)).bytes).toEqual(jpg)
})

test.each(['inspect', 'apply'] as const)('%s requires identity for dropped attachments only with opt-in', async mode => {
  const { add, run } = await setup(), jpg = await picture(), { id, key } = await add(jpg)
  const attached = Buffer.concat([jpg, Buffer.from('attachment')])
  await storage.put('originals', key, attached, 'image/jpeg')
  for (const optIn of [false, true]) {
    const result = await run(mode, optIn)
    expect.soft(result.issues).toEqual(optIn ? [{ id, reason: 'identity' }] : [])
    expect.soft(result.originals.PHOTO.GUEST).toMatchObject({ extras: 1, unresolved: Number(optIn), changed: 0, wouldChange: 0 })
    expect((await stored(key)).bytes).toEqual(attached)
  }
})

test('only dropped attachments require opt-in, embedded HEIC previews are cleaned in place', async () => {
  const { add, run } = await setup(), { jpg, still, video, clean } = await fixtures()
  const index = Buffer.from('ffe200584d5046004d4d002a000000080003b00000070000000430313030b00100040000000100000002b002000700000020000000320000000000030000' + '00'.repeat(28), 'hex')
  index.writeUInt32BE(jpg.length + index.length, 62)
  index.writeUInt32BE(clean.length, 78)
  index.writeUInt32BE(jpg.length + index.length - 10, 82)
  const mpf = Buffer.concat([jpg.subarray(0, 2), index, jpg.subarray(2), clean])
  const files = [Buffer.concat([jpg, video]), mpf, Buffer.concat([still, video]), Buffer.concat([jpg, Buffer.from('attachment')])]
  const rows = await Promise.all(files.map((file, i) => add(file, i === 2 ? 'image/heic' : 'image/jpeg')))
  const kept = await add(mpf, 'image/jpeg', 'PHOTOGRAPHER')
  const preview = await add(withPreview(still, jpg, 128, 96), 'image/heic')
  const inspect = await run('inspect')
  expect.soft(inspect).toMatchObject({ issues: [], originals: { PHOTO: { GUEST: { extras: 4, wouldChange: 1 }, PHOTOGRAPHER: { extras: 0, wouldChange: 1 } } } })
  expect.soft((await run('inspect', true)).originals.PHOTO.GUEST).toMatchObject({ extras: 4, wouldChange: 5 })
  const result = await run('apply')
  expect(result).toMatchObject({ issues: [], originals: { PHOTO: { GUEST: { extras: 4, changed: 1 }, PHOTOGRAPHER: { extras: 0, changed: 1 } } } })
  for (const [i, row] of rows.entries()) expect((await stored(row.key)).bytes).toEqual(files[i])
  expect((await stored(kept.key)).bytes.subarray(-clean.length)).toEqual(clean)
  const file = join(dir, 'preview.heic')
  writeFileSync(file, (await stored(preview.key)).bytes)
  const embedded = execFileSync('exiftool', ['-b', '-PreviewImage', file])
  expect(embedded.length).toBe(jpg.length)
  expect(gps(embedded)).toBe('')
  expect(await run('apply', true)).toMatchObject({ issues: [], originals: { PHOTO: { GUEST: { extras: 4, changed: 4 } } } })
  for (const row of rows) expect(gps((await stored(row.key)).bytes)).toBe('')
})
