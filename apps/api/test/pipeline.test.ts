import archiver from 'archiver'
import { execFileSync } from 'node:child_process'
import { createWriteStream, mkdtempSync, readFileSync, rmSync, statfsSync, statSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { finished } from 'node:stream/promises'
import { crc32, deflateSync } from 'node:zlib'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'
import { ImportProcessor } from '../src/jobs/import'
import * as source from '../src/media/import-source'
import { UploadService } from '../src/media/upload.service'
import * as metadata from '../src/jobs/metadata'
import { cleanOriginal, ImageProcessor } from '../src/jobs/images'
import { Queues } from '../src/core/queues'
import { RedisService } from '../src/core/redis'
import { Storage } from '../src/core/storage'
import { BillingService } from '../src/billing/billing.service'
import { env, parseEnv } from '../src/core/env'
import * as detector from '../src/faces/faces.client'
import { FacesService } from '../src/faces/faces.service'
import { log } from '../src/core/log'
import { CronTasks } from '../src/jobs/cron'
import { AlbumService } from '../src/studio/album.service'
import { Notifier } from '../src/notify/notifier'
import { ExportService, splitParts, uniqueNames } from '../src/media/exports'
import { album, Client, describeFile, guest, jpeg, photoFile, start, studio, until, upload } from './world'

let w: Awaited<ReturnType<typeof start>>
const dir = mkdtempSync(join(tmpdir(), 'pipe-'))
beforeAll(async () => { w = await start({ workers: true }) })
afterAll(() => w.stop())
const settled = (id: string) => until(async () => { const p = await w.db.photo.findUnique({ where: { id } }); return p && (p.status === 'FAILED' || (p.status === 'READY' && (p.hasLarge || p.kind === 'VIDEO'))) ? p : null })
const media = (k: string) => fetch(`${process.env.MEDIA_URL}/${k}`)
const original = async (albumId: string, id: string) => { const chunks: Buffer[] = []; for await (const c of await w.app.get(Storage).stream('originals', `a/${albumId}/o/${id}`)) chunks.push(c as Buffer); return Buffer.concat(chunks) }

const tags = (data: Buffer) => {
  const f = join(dir, 'stored')
  writeFileSync(f, data)
  return execFileSync('exiftool', ['-a', '-G1', '-s', '-n', '-ee', f]).toString()
}

// heif-enc writes one item with a 32-bit base offset and one extent.
// Add a hidden JPEG item to iinf and iloc and append its bytes to mdat.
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

async function attached(base: Buffer, layout: string, gps: boolean) {
  if (layout === 'MPF') {
    const f = join(dir, 'second.jpg')
    writeFileSync(f, await sharp(photoFile('found-1.jpg')).resize(100).jpeg().toBuffer())
    if (gps) execFileSync('exiftool', ['-overwrite_original', '-GPSLatitude=50.45', '-GPSLongitude=30.52', f])
    const second = readFileSync(f)
    // APP2, MP index IFD and two 16-byte MP entries. Offsets start at the TIFF header.
    const index = Buffer.from('ffe200584d5046004d4d002a000000080003b00000070000000430313030b00100040000000100000002b002000700000020000000320000000000030000' + '00'.repeat(28), 'hex')
    index.writeUInt32BE(base.length + index.length, 62)
    index.writeUInt32BE(second.length, 78)
    index.writeUInt32BE(base.length + index.length - 10, 82)
    const data = Buffer.concat([base.subarray(0, 2), index, base.subarray(2), second])
    expect(tags(data)).toContain('MPImage2')
    expect(tags(second).includes('GPS')).toBe(gps)
    return data
  }
  if (layout !== 'Samsung' && layout !== 'Google') return Buffer.concat([base, Buffer.from('unknown trailer')])
  const f = join(dir, 'motion.mp4')
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=size=160x120:duration=0.2', '-c:v', 'libx264', f])
  if (gps) execFileSync('exiftool', ['-overwrite_original', '-Keys:GPSCoordinates=50.45, 30.52', f])
  const movie = readFileSync(f)
  expect(tags(movie).includes('GPSCoordinates')).toBe(gps)
  return Buffer.concat([base, Buffer.from(layout === 'Samsung' ? 'MotionPhoto_Data' : ''), movie])
}

function pngChunk(name: string, hex: string | Buffer) {
  const chunk = Buffer.concat([Buffer.from(name), typeof hex === 'string' ? Buffer.from(hex, 'hex') : hex]), length = Buffer.alloc(4), crc = Buffer.alloc(4)
  length.writeUInt32BE(chunk.length - 4)
  crc.writeUInt32BE(crc32(chunk))
  return Buffer.concat([length, chunk, crc])
}

async function technicalImage(format: string, variant: string) {
  const image = sharp(photoFile('found-1.jpg')).resize(128, 96)
  if (format === 'jpeg') {
    if (variant === 'grey') image.toColourspace('b-w')
    if (variant === 'CMYK') image.toColourspace('cmyk')
    const b = await image.jpeg({ progressive: variant === 'progressive' }).toBuffer()
    // APP0 with a 1x1 RGB thumbnail, or APP13 with a Photoshop ResolutionInfo resource.
    const segment = variant === 'JFIF' ? 'ffe000134a46494600010101004800480101abcdef'
      : variant === 'Photoshop' ? 'ffed002c50686f746f73686f7020332e30003842494d03ed00000000001000480000000100010048000000010001' : ''
    return Buffer.concat([b.subarray(0, 2), Buffer.from(segment, 'hex'), b.subarray(2)])
  }
  if (format === 'webp') {
    if (variant === 'animated') {
      const raw = await image.raw().toBuffer()
      return sharp(raw, { raw: { width: 128, height: 96, channels: 3, pageHeight: 48 } }).webp({ delay: [100, 100] }).toBuffer()
    }
    if (variant === 'alpha') image.ensureAlpha(0.5)
    return image.webp({ lossless: variant === 'lossless' }).toBuffer()
  }
  if (variant === 'iCCP') image.withIccProfile('srgb')
  const b = await image.png({ palette: variant === 'palette' }).toBuffer()
  if (format === 'heic' || variant === 'animated') {
    const input = join(dir, 'frame.png'), output = join(dir, 'frames.' + format)
    writeFileSync(input, b)
    if (format === 'heic') execFileSync('heif-enc', ['-q', '70', input, '-o', output], { stdio: 'pipe' })
    else execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', input, '-vf', 'crop=128:48,split[a][b];[a][b]concat=n=2:v=1:a=0', '-f', 'apng', output])
    return readFileSync(output)
  }
  const chunks = variant === 'colour' ? [pngChunk('cHRM', '00007a26000080840000fa00000080e8000075300000ea6000003a9800001770'),
    pngChunk('gAMA', '0000b18f'), pngChunk('sRGB', '00'), pngChunk('sBIT', '080808'), pngChunk('bKGD', '00ff00ff00ff')]
    : variant === 'ancillary' ? [pngChunk('cICP', '010d0001'), pngChunk('tIME', '07e80c010c0000'), pngChunk('sPLT', '7267620008ff0000ff0001')] : []
  return Buffer.concat([b.subarray(0, 33), ...chunks, b.subarray(33)])
}

describe('processing', () => {
  test('guest and QR covers follow visibility without changing the chosen photo', async () => {
    const s = await studio(), a = await album(s), base = `/studio/albums/${a.id}`, g = await guest(a.token)
    const first = await settled((await upload(s, base, await jpeg())).photoId)
    const chosen = await settled((await upload(s, base, await jpeg())).photoId)
    expect((await s.put(base, { coverId: chosen.id })).status).toBe(200)
    const check = async (photo: typeof first | null) => {
      const studioAlbum = (await s.get(base)).body
      expect(studioAlbum.coverId).toBe(chosen.id)
      for (const { cover } of [(await g.get(`/g/${a.token}`)).body, studioAlbum]) {
        if (photo) expect.soft(cover?.k).toContain(photo.secret)
        else expect.soft(cover).toBeNull()
      }
    }
    const where = { id: chosen.id }
    await check(chosen)
    await w.db.photo.update({ where, data: { faceHidden: true } })
    await check(first)
    await w.db.photo.update({ where, data: { faceHidden: false, visibility: 'HIDDEN' } })
    await check(first)
    await w.db.photo.update({ where: { id: first.id }, data: { visibility: 'PENDING' } })
    await check(null)
    await w.db.photo.update({ where, data: { visibility: 'VISIBLE' } })
    await check(chosen)
  })
  test.each(['single', 'multipart'])('one import keeps the first cleaned original when equal files finish apart (%s)', async (mode) => {
    const a = await album(await studio()), f = join(dir, 'import.jpg'), zip = join(dir, 'import.zip')
    writeFileSync(f, await jpeg(mode === 'single' ? 200_000 : 36_000_000))
    execFileSync('exiftool', ['-overwrite_original', '-GPSLatitude=50.45', f])
    const data = readFileSync(f), archive = archiver('zip', { store: true }), saved = finished(archive.pipe(createWriteStream(zip)))
    expect(data.length > (16 << 20)).toBe(mode === 'multipart')
    for (const name of ['one.jpg', 'two.jpg']) archive.append(data, { name })
    await archive.finalize()
    await saved
    const row = await w.db.import.create({ data: { albumId: a.id, kind: 'zip', url: 'https://example.org/import.zip' } })
    const app = w.worker!.app, storage = app.get(Storage), put = storage.put.bind(storage)
    const download = vi.spyOn(source, 'fetchArchive').mockResolvedValueOnce(zip)
    let writes = 0, cleaned: Buffer | undefined
    const write = vi.spyOn(storage, 'put').mockImplementation(async (...args) => {
      if (args[1].startsWith(`a/${a.id}/o/`) && !args[4]) {
        if (++writes === 1) await until(async () => writes === 2)
        else {
          const id = args[1].split('/').pop()!
          await settled(id)
          cleaned = await original(a.id, id)
        }
      }
      return put(...args)
    })
    try {
      await app.get(ImportProcessor).run(row.id)
      expect(await w.db.import.findUnique({ where: { id: row.id } })).toMatchObject({ status: 'DONE', added: 1, duplicates: 1, failed: 0 })
      const photos = await w.db.photo.findMany({ where: { albumId: a.id } })
      expect(photos).toMatchObject([{ status: 'READY' }])
      expect(writes).toBe(2)
      const stored = await original(a.id, photos[0]!.id)
      expect(tags(stored)).not.toContain('GPS')
      expect(stored.equals(cleaned!)).toBe(true)
    } finally { write.mockRestore(); download.mockRestore() }
  })

  test('an import resumes after writing the source and a late browser PUT keeps the cleaned original', async () => {
    const a = await album(await studio()), f = join(dir, 'resume.jpg'), uploads = w.app.get(UploadService)
    const albumRow = await w.db.album.findUniqueOrThrow({ where: { id: a.id } })
    writeFileSync(f, await jpeg())
    execFileSync('exiftool', ['-overwrite_original', '-GPSLatitude=50.45', f])
    const data = readFileSync(f), file = describeFile(data), who = { album: albumRow, guest: null }
    const complete = vi.spyOn(uploads, 'complete').mockRejectedValueOnce(new Error('interrupted'))
    try { await expect(uploads.ingest(albumRow, file, f)).rejects.toThrow('interrupted') } finally { complete.mockRestore() }
    expect((await original(a.id, file.id)).equals(data)).toBe(true)
    const url = await w.app.get(Storage).presignPut(`a/${a.id}/o/${file.id}`, data.length, file.mime)
    expect(await uploads.ingest(albumRow, file, f)).toBe('added')
    expect((await settled(file.id)).status).toBe('READY')
    expect((await fetch(url, { method: 'PUT', headers: { 'Content-Type': file.mime, 'If-None-Match': '*' }, body: new Uint8Array(data) })).status).toBe(412)
    expect(await uploads.complete(who, file.id)).toEqual({ status: 'READY' })
    expect(tags(await original(a.id, file.id))).not.toContain('GPS')
  })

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
    const params = new URL(plan.url).searchParams
    expect(params.get('X-Amz-SignedHeaders')?.split(';').sort()).toEqual(['content-length', 'content-type', 'host', 'if-none-match'])
    expect([...params.keys()].some((key) => key.toLowerCase().startsWith('x-amz-meta-source-'))).toBe(false)
  })

  test('a retry after a failed READY update accepts the cleaned original', async () => {
    const s = await studio(), a = await album(s), g = await guest(a.token), f = join(dir, 'retry.jpg')
    writeFileSync(f, await jpeg())
    execFileSync('exiftool', ['-overwrite_original', '-GPSLatitude=50.45', f])
    const ready = vi.spyOn(ImageProcessor.prototype, 'ready').mockRejectedValueOnce(new Error('database unavailable'))
    try {
      const { photoId, file } = await upload(g, `/g/${a.token}`, readFileSync(f))
      expect(await settled(photoId)).toMatchObject({ status: 'READY', sha256: file.sha256 })
      expect(ready).toHaveBeenCalledTimes(2)
      expect(tags(await original(a.id, photoId))).not.toContain('GPS')
    } finally { ready.mockRestore() }
  })

  test.each(['remove', 'keep', 'refuse', 'cut keep', 'cut remove'])('Lightroom replacement before the worker runs: %s', async (mode) => {
    const s = await studio(), a = await album(s, { keepGps: mode.endsWith('keep') }), { key } = (await s.post('/studio/lightroom')).body
    const data = await jpeg(), { photoId } = await upload(s, `/studio/albums/${a.id}`, data), old = await settled(photoId)
    const f = join(dir, 'replacement.jpg')
    writeFileSync(f, await jpeg())
    execFileSync('exiftool', ['-overwrite_original', '-GPSLatitude=50.45', f])
    const bytes = readFileSync(f), body = new FormData(), queue = w.app.get(Queues).all.images
    body.append('file', new Blob([new Uint8Array(mode === 'refuse' ? bytes.subarray(0, 64) : mode.startsWith('cut') ? bytes.subarray(0, bytes.length / 2) : bytes)]), 'edit.jpg')
    await queue.pause()
    const put = vi.spyOn(Storage.prototype, 'put')
    const writes = () => put.mock.calls.filter(([bucket, path]) => bucket === 'originals' && path === `a/${a.id}/o/${photoId}`)
    try {
      const res = await fetch(`http://127.0.0.1:${process.env.PORT}/api/lightroom/albums/${a.id}/photos?name=edit.jpg&replace=${photoId}`, { method: 'POST', headers: { authorization: `Bearer ${key}` }, body })
      const stored = await original(a.id, photoId)
      if (mode === 'refuse' || mode.startsWith('cut')) {
        expect(res.status).toBe(400)
        expect(await res.json()).toMatchObject({ error: 'broken_file' })
        expect(writes()).toHaveLength(0)
        expect(await w.db.photo.findUnique({ where: { id: photoId } })).toEqual(old)
        expect(stored.equals(data)).toBe(true)
        return
      }
      expect(res.status).toBe(200)
      expect(tags(stored).includes('GPS')).toBe(mode === 'keep')
      expect((await sharp(stored).raw().toBuffer()).equals(await sharp(bytes).raw().toBuffer())).toBe(true)
      expect(writes()).toHaveLength(1)
      await queue.resume()
      expect(await settled(photoId)).toMatchObject({ status: 'READY', sha256: describeFile(bytes).sha256 })
      expect(writes()).toHaveLength(1)
    } finally { put.mockRestore(); await queue.resume() }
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
    const report = tags(clean)
    expect(report).not.toMatch(/GPS|SN123456/)
    expect(report).toMatch(/DateTimeOriginal +: 2026:08:15 17:30:00/)
    expect(report).toMatch(/Orientation +: 6/)
  })
  const stamp = '2024:08:15 17:30:00', exif = '-EXIF:DateTimeOriginal=' + stamp
  test.each([
    ['XMP exif', ['-XMP-exif:DateTimeOriginal=' + stamp + '.056+03:00'], '+03:00', '056'],
    ['XMP photoshop', ['-XMP-photoshop:DateCreated=' + stamp + '.12345Z'], '+00:00', '12345'],
    ['IPTC', ['-IPTC:DateCreated=2024:08:15', '-IPTC:TimeCreated=17:30:00-04:30'], '-04:30', ''],
    ['matching EXIF', [exif, '-XMP-exif:DateTimeOriginal=' + stamp + '.056+03:00'], '+03:00', '056'],
    ['different EXIF', [exif, '-XMP-exif:DateTimeOriginal=2023:08:15 17:30:00.056+03:00'], '', ''],
    ['same instant', [exif, '-EXIF:OffsetTimeOriginal=+03:00', '-XMP-photoshop:DateCreated=2024:08:15 14:30:00.007Z'], '+03:00', '007'],
    ['different offset', [exif, '-EXIF:OffsetTimeOriginal=+03:00', '-XMP-photoshop:DateCreated=' + stamp + '.007Z'], '+03:00', ''],
  ] as const)('guest capture time from %s', async (_, fields, offset, fraction) => {
    const a = await album(await studio()), f = join(dir, 'capture.jpg')
    writeFileSync(f, await sharp(photoFile('found-1.jpg')).resize(400).jpeg().toBuffer())
    execFileSync('exiftool', ['-overwrite_original', ...fields, f])
    const { photoId } = await upload(await guest(a.token), `/g/${a.token}`, readFileSync(f))
    const p = await settled(photoId), report = tags(await original(a.id, photoId))
    expect(p.status).toBe('READY')
    expect(report).not.toMatch(/\[(XMP|IPTC)/)
    expect(report).toMatch(/\[ExifIFD\] +DateTimeOriginal +: 2024:08:15 17:30:00/)
    expect(report.match(/OffsetTimeOriginal +: (\S+)/)?.[1] ?? '').toBe(offset)
    expect(report.match(/SubSecTimeOriginal +: (\S+)/)?.[1] ?? '').toBe(fraction)
    expect(p.sortAt.toISOString()).toBe(`2024-08-15T17:30:00.${fraction.padEnd(3, '0').slice(0, 3)}Z`)
    expect(p.takenAt).toEqual(p.sortAt)
  })
  test.each(['guest', 'remove', 'keep'])('WebP original with GPS and camera identifiers: %s', async (mode) => {
    const s = await studio(), a = await album(s, { keepGps: mode !== 'remove' }), isGuest = mode === 'guest'
    const f = join(dir, 'camera.webp')
    writeFileSync(f, await sharp(photoFile('found-1.jpg')).resize(400).withMetadata({ orientation: 6 }).webp().toBuffer())
    execFileSync('exiftool', ['-overwrite_original', '-GPSLatitude=50.45', '-GPSLongitude=30.52', '-SerialNumber=SN123456', '-OwnerName=CameraOwner', '-XMP-aux:LensSerialNumber=Lens123', '-Copyright=StudioTest', '-DateTimeOriginal=2026:08:15 17:30:00', f], { stdio: 'pipe' })
    const data = readFileSync(f)
    const { photoId } = await upload(isGuest ? await guest(a.token) : s, isGuest ? `/g/${a.token}` : `/studio/albums/${a.id}`, data, 'camera.webp', 'image/webp')
    const p = await settled(photoId), clean = await original(a.id, photoId), report = tags(clean)
    expect(p.status).toBe('READY')
    expect(/GPS/.test(report)).toBe(mode === 'keep')
    for (const value of ['SN123456', 'CameraOwner', 'Lens123']) expect(report.includes(value)).toBe(!isGuest)
    expect(report).toContain('StudioTest')
    expect(report).toMatch(/Orientation +: 6/)
    expect(report).toContain('2026:08:15 17:30:00')
    expect(p.takenAt?.toISOString()).toBe('2026-08-15T17:30:00.000Z')
    expect((await sharp(clean).metadata()).icc).toEqual((await sharp(data).metadata()).icc)
    expect((await sharp(clean).raw().toBuffer()).equals(await sharp(data).raw().toBuffer())).toBe(true)
    if (mode === 'keep') expect(clean.equals(data)).toBe(true)
  })
  test.each(['jpeg', 'png'] as const)('guest %s original with location only in XMP', async (format) => {
    const a = await album(await studio()), f = join(dir, `place.${format}`)
    writeFileSync(f, await sharp(photoFile('found-2.jpg')).resize(400).toFormat(format).toBuffer())
    execFileSync('exiftool', ['-overwrite_original', '-XMP-exif:GPSLatitude=50.45', '-XMP-iptcExt:LocationCreatedGPSLatitude=50.45', '-XMP-iptcExt:LocationShownGPSLongitude=30.52', '-XMP-photoshop:City=TestCity', '-XMP-dc:Rights=StudioTest', f])
    const { photoId } = await upload(await guest(a.token), `/g/${a.token}`, readFileSync(f), `place.${format}`, `image/${format}`)
    expect((await settled(photoId)).status).toBe('READY')
    const report = tags(await original(a.id, photoId))
    expect(report).not.toMatch(/GPS|TestCity|50\.45|30\.52/)
    expect(report).toContain('StudioTest')
  })
  test.each(['guest', 'remove', 'keep'])('text coordinates and place names in IPTC and XMP: %s', async (mode) => {
    const s = await studio(), a = await album(s, { keepGps: mode === 'keep' }), f = join(dir, 'places.jpg')
    writeFileSync(f, await sharp(photoFile('found-1.jpg')).resize(400).jpeg().toBuffer())
    const pair = '50.4500, 30.5200', minutes = "50°27' N 30°31' E", iso = '+5027.00+03031.20/', map = 'https://maps.google.com/@50.45,30.52,15z'
    execFileSync('exiftool', ['-overwrite_original', '-IPTC:Sub-location=' + pair, '-XMP-iptcCore:Location=' + pair,
      '-XMP-iptcExt:LocationShownSublocation=' + minutes, '-IPTC:City=' + iso, '-XMP-xmpDM:ShotLocation=' + map,
      '-IPTC:Province-State=TestRegion', '-IPTC:Country-PrimaryLocationName=TestCountry', '-IPTC:ContentLocationName=TestVillage',
      '-XMP-iptcExt:LocationCreatedLocationName=https://maps.example/?ll=50.45,30.52', '-XMP-iptcExt:LocationCreatedLocationName-pl=PolishName',
      '-XMP-iptcExt:LocationShownLocationName=TownName', '-XMP-iptcExt:LocationShownLocationName-uk=https://maps.example/?lat=50.45&lng=30.52',
      '-XMP-iptcExt:LocationShownCity=TestTown', '-XMP-iptcExt:LocationShownCity+=-12.345, 67.891', '-XMP-photoshop:City=TestCity',
      '-IPTC:Caption-Abstract=Caption 12.34, 56.78', '-XMP-dc:Title=Title 12.34, 56.78', '-IPTC:Keywords=Keyword 12.34, 56.78', f])
    const data = readFileSync(f), before = tags(data)
    const { photoId } = await upload(mode === 'guest' ? await guest(a.token) : s, mode === 'guest' ? `/g/${a.token}` : `/studio/albums/${a.id}`, data)
    expect((await settled(photoId)).status).toBe('READY')
    const clean = await original(a.id, photoId), report = tags(clean)
    expect(before.split(pair)).toHaveLength(3)
    for (const value of [pair, minutes, iso, map, '-12.345, 67.891', 'https://maps.example/?ll=50.45,30.52', 'https://maps.example/?lat=50.45&lng=30.52']) {
      expect(before).toContain(value)
      expect(report.includes(value), value).toBe(mode === 'keep')
    }
    for (const name of ['TestRegion', 'TestCountry', 'TestVillage', 'TestTown', 'TestCity', 'TownName', 'PolishName']) expect(report.includes(name), name).toBe(mode !== 'guest')
    for (const label of ['Caption', 'Title', 'Keyword']) expect(report.includes(label + ' 12.34, 56.78')).toBe(mode !== 'guest')
    if (mode === 'keep') expect(clean.equals(data)).toBe(true)
  })
  test.each(['iTXt', 'tEXt', 'zTXt'])('guest PNG text before IDAT: %s', async (name) => {
    const a = await album(await studio()), base = await sharp(photoFile('found-1.jpg')).resize(128).png().toBuffer()
    const text = name === 'zTXt' ? Buffer.concat([Buffer.from('ImageWidth\0\0'), deflateSync('Private')])
      : Buffer.from(name === 'iTXt' ? 'ImageWidth\0\0\0\0\0Private' : 'ImageWidth\0Private')
    const data = Buffer.concat([base.subarray(0, 33), pngChunk(name, text), base.subarray(33)])
    const { photoId } = await upload(await guest(a.token), '/g/' + a.token, data, 'text.png', 'image/png')
    expect((await settled(photoId)).status).toBe('READY')
    expect((await original(a.id, photoId)).equals(base)).toBe(true)
  })

  test.each([['png', 'xyZz'], ['webp', 'xyZz'], ['png', 'tEXt']] as const)('guest %s keeps image data without private chunks %s', async (format, name) => {
    const a = await album(await studio()), b = await sharp(photoFile('found-1.jpg')).resize(400).toFormat(format).toBuffer()
    const chunk = Buffer.from(name + 'Private\0Info'), size = Buffer.alloc(4), crc = Buffer.alloc(4)
    size.writeUInt32BE(chunk.length - 4)
    crc.writeUInt32BE(crc32(chunk))
    const data = format === 'png' ? Buffer.concat([b.subarray(0, -12), size, chunk, crc, b.subarray(-12)])
      : Buffer.concat([b, chunk.subarray(0, 4), size.reverse(), chunk.subarray(4)])
    if (format === 'webp') data.writeUInt32LE(data.length - 8, 4)
    const { photoId } = await upload(await guest(a.token), `/g/${a.token}`, data, 'photo.' + format, 'image/' + format)
    expect((await settled(photoId)).status).toBe('READY')
    expect((await original(a.id, photoId)).equals(b)).toBe(true)
  })
  test.each(['Google', 'Samsung', 'MPF', 'unknown', 'webp', 'png'])('guest image trailer: %s', async (layout) => {
    const a = await album(await studio()), format = layout === 'webp' || layout === 'png' ? layout : 'jpeg'
    const base = await sharp(photoFile('found-1.jpg')).resize(400).toFormat(format).toBuffer()
    const data = await attached(base, layout, true)
    const { photoId } = await upload(await guest(a.token), `/g/${a.token}`, data, 'photo.' + format, 'image/' + format)
    expect((await settled(photoId)).status).toBe('READY')
    const clean = await original(a.id, photoId)
    expect(clean.equals(base)).toBe(true)
    expect(tags(clean)).not.toMatch(/GPS|MPImage|MotionPhoto/)
    expect((await sharp(clean).raw().toBuffer()).equals(await sharp(base).raw().toBuffer())).toBe(true)
  })

  test.each(['Google', 'Samsung', 'MPF'])('photographer image trailer: %s', async (layout) => {
    const s = await studio(), a = await album(s, { keepGps: false })
    const base = await sharp(photoFile('found-1.jpg')).resize(400).jpeg().toBuffer()
    const f = join(dir, 'primary.jpg')
    writeFileSync(f, base)
    execFileSync('exiftool', ['-overwrite_original', '-GPSLatitude=50.45', '-GPSLongitude=30.52', f])
    for (const location of ['attachment', 'neither', 'primary']) {
      const primary = location === 'primary' ? readFileSync(f) : base
      const data = await attached(primary, layout, location === 'attachment')
      const { photoId } = await upload(s, `/studio/albums/${a.id}`, data)
      expect((await settled(photoId)).status).toBe('READY')
      const clean = await original(a.id, photoId)
      if (location === 'primary') {
        const extra = readFileSync(join(dir, layout === 'MPF' ? 'second.jpg' : 'motion.mp4'))
        expect(clean.subarray(-extra.length).equals(extra)).toBe(true)
        if (layout === 'MPF') {
          writeFileSync(f, clean)
          expect(execFileSync('exiftool', ['-b', '-MPImage2', f]).equals(extra)).toBe(true)
        }
      } else expect(clean.equals(location === 'attachment' ? base : data)).toBe(true)
      expect(tags(clean)).not.toMatch(/GPS/)
    }
  })

  test.each(['guest', 'photographer'])('JPEG with ICC clrt: %s', async (mode) => {
    const s = await studio(), a = await album(s, { keepGps: false }), file = join(dir, 'colour.jpg')
    const base = await sharp(photoFile('found-1.jpg')).resize(400).withIccProfile('srgb').jpeg().toBuffer()
    const icc = (await sharp(base).metadata()).icc!, count = icc.readUInt32BE(128), end = 132 + count * 12
    // Insert a directory entry before the existing tag data and append three named colourants.
    const profile = Buffer.concat([icc.subarray(0, end), Buffer.alloc(12), icc.subarray(end), Buffer.alloc(128)])
    profile.writeUInt32BE(profile.length, 0)
    profile.fill(0, 84, 100)
    profile.writeUInt32BE(count + 1, 128)
    for (let i = 136; i < end; i += 12) profile.writeUInt32BE(profile.readUInt32BE(i) + 12, i)
    profile.write('clrt', end)
    profile.writeUInt32BE(icc.length + 12, end + 4)
    profile.writeUInt32BE(126, end + 8)
    profile.write('clrt', icc.length + 12)
    profile.writeUInt32BE(3, icc.length + 20)
    for (const [i, name] of ['Red', 'Green', 'Blue'].entries()) {
      profile.write(name, icc.length + 24 + i * 38)
      profile.writeUInt16BE(32768, icc.length + 56 + i * 40)
    }
    writeFileSync(file + '.icc', profile)
    for (const gps of [false, true]) {
      writeFileSync(file, base)
      execFileSync('exiftool', ['-overwrite_original', '-ICC_Profile<=' + file + '.icc',
        ...(mode === 'photographer' ? ['-EXIF:ISOSpeedLatitudeyyy=100', '-XMP-exifEX:ISOSpeedLatitudezzz=800'] : []),
        ...(gps ? ['-GPSLatitude=50.45', '-GPSLongitude=30.52'] : []), file])
      const data = readFileSync(file)
      expect(tags(data)).toContain('Colorant1Coordinates')
      expect(tags(data).includes('GPSLatitude')).toBe(gps)
      const { photoId } = await upload(mode === 'guest' ? await guest(a.token) : s, mode === 'guest' ? '/g/' + a.token : '/studio/albums/' + a.id, data)
      expect((await settled(photoId)).status).toBe('READY')
      const stored = await original(a.id, photoId), report = tags(stored)
      expect(report).not.toContain('GPS')
      expect((await sharp(stored).metadata()).icc).toEqual(profile)
      if (!gps) expect(stored.equals(data)).toBe(true)
      if (mode === 'photographer') {
        expect(report).toMatch(/ISOSpeedLatitudeyyy +: 100/)
        expect(report).toMatch(/ISOSpeedLatitudezzz +: 800/)
      }
    }
  })
  test('guest camera owner alone requires cleaning', async () => {
    const a = await album(await studio()), f = join(dir, 'owner.jpg')
    writeFileSync(f, await sharp(photoFile('found-1.jpg')).resize(400).jpeg().toBuffer())
    execFileSync('exiftool', ['-overwrite_original', '-OwnerName=CameraOwner', f])
    const { photoId } = await upload(await guest(a.token), `/g/${a.token}`, readFileSync(f))
    expect((await settled(photoId)).status).toBe('READY')
    expect(tags(await original(a.id, photoId))).not.toContain('CameraOwner')
  })
  test.each(['guest', 'photographer', 'unchanged'])('camera JPEG with a maker note warning: %s', async (mode) => {
    const s = await studio(), a = await album(s, { keepGps: false }), f = join(dir, 'camera.jpg')
    const xmp = '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:studio="https://example.org/studio/" studio:Custom="PrivateValue"/></rdf:RDF></x:xmpmeta>'
    writeFileSync(f, await sharp(photoFile('found-1.jpg')).resize(400).withIccProfile('srgb').withXmp(xmp).jpeg().toBuffer())
    execFileSync('exiftool', ['-overwrite_original', '-SerialNumber=Device123', '-OwnerName=CameraOwner', '-Artist=ArtistName', '-Comment=CameraComment',
      '-XMP-iptcExt:LocationCreatedLocationName-pl=PlaceName', '-XMP-dc:Coverage=CoverageValue', '-XMP-dc:Description=TestCaption',
      '-Orientation#=6', '-DateTimeOriginal=2026:08:15 17:30:00', '-OffsetTimeOriginal=+03:00', '-SubSecTimeOriginal=456', '-ISO=400', '-FNumber=2.8', '-Make=Canon', '-UserComment=abcdefghij', '-SubjectLocation=12 34', '-XMP-photoshop:City=Kyiv', ...(mode === 'unchanged' ? [] : ['-GPSLatitude=50.45', '-GPSLongitude=30.52']), f])
    // Use the undefined-type UserComment payload as a malformed Canon maker note.
    const data = readFileSync(f), offset = data.indexOf(Buffer.from('92860007', 'hex'))
    expect(offset).toBeGreaterThan(0)
    data.writeUInt16BE(0x927c, offset)
    const before = tags(data)
    expect(before).toMatch(/Warning .*MakerNotes/)
    const { photoId } = await upload(mode === 'guest' ? await guest(a.token) : s, mode === 'guest' ? `/g/${a.token}` : `/studio/albums/${a.id}`, data)
    expect((await settled(photoId)).status).toBe('READY')
    const clean = await original(a.id, photoId), report = tags(clean)
    expect(report).not.toMatch(/GPS/)
    for (const value of ['PrivateValue', 'PlaceName', 'CoverageValue', 'TestCaption', 'ArtistName', 'Device123', 'CameraOwner', 'CameraComment', 'SubjectLocation']) {
      expect(before).toContain(value)
      expect(report.includes(value), value).toBe(mode !== 'guest')
    }
    expect(clean.includes(Buffer.from('abcdefghij'))).toBe(mode !== 'guest')
    expect(report).toMatch(/Orientation +: 6/)
    expect(report).toMatch(/ISO +: 400/)
    expect(report).toMatch(/FNumber +: 2.8/)
    expect(report).toContain('2026:08:15 17:30:00.456+03:00')
    expect((await sharp(clean).metadata()).icc).toEqual((await sharp(data).metadata()).icc)
    if (mode === 'guest') expect(report).not.toMatch(/XMP|IPTC|MakerNotes/)
    else expect(report).toContain('Kyiv')
    if (mode === 'unchanged') expect(clean.equals(data)).toBe(true)
  })
  test.each([['jpeg', true], ['webp', true], ['jpeg', false]] as const)('a read-only GPS field requires full removal with orientation and capture time preserved: %s guest=%s', async (format, isGuest) => {
    const s = await studio(), a = await album(s, { keepGps: false })
    const xmp = '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:camera="https://example.org/camera/" camera:GPSCoordinates="50.45 30.52"/><rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:photoshop="http://ns.adobe.com/photoshop/1.0/" photoshop:City="TestCity" dc:title="StudioTitle" dc:description="StudioCaption" dc:subject="StudioKeyword"/></rdf:RDF></x:xmpmeta>'
    const data = await sharp(photoFile('found-1.jpg')).resize(400).withMetadata({ orientation: 6 }).withExifMerge({ IFD0: { Copyright: 'StudioTest' }, IFD2: { DateTimeOriginal: '2026:08:15 17:30:00' } }).withXmp(xmp).toFormat(format).toBuffer()
    expect(tags(data)).toContain('GPSCoordinates')
    const { photoId } = await upload(isGuest ? await guest(a.token) : s, isGuest ? `/g/${a.token}` : `/studio/albums/${a.id}`, data, `photo.${format}`, `image/${format}`)
    expect((await settled(photoId)).status).toBe('READY')
    const clean = await original(a.id, photoId), report = tags(clean)
    expect(report).not.toMatch(/GPS/)
    expect(report.includes('TestCity')).toBe(!isGuest)
    for (const value of ['StudioTitle', 'StudioCaption', 'StudioKeyword']) expect(report.includes(value), value).toBe(!isGuest)
    expect(report).toMatch(/Orientation +: 6/)
    expect(report).toContain('StudioTest')
    expect(report).toContain('2026:08:15 17:30:00')
    expect((await sharp(clean).metadata()).icc).toEqual((await sharp(data).metadata()).icc)
    expect((await sharp(clean).raw().toBuffer()).equals(await sharp(data).raw().toBuffer())).toBe(true)
  })
  test('a viewable JPEG with an unreadable metadata directory is cleaned before publication', async () => {
    const a = await album(await studio()), g = await guest(a.token), base = `/g/${a.token}`
    const b = await sharp(photoFile('found-1.jpg')).resize(400).jpeg().toBuffer()
    // EXIF APP1 with the first IFD offset outside the segment.
    const data = Buffer.concat([b.subarray(0, 2), Buffer.from('ffe1001045786966000049492a00ffffffff', 'hex'), b.subarray(2)])
    const { photoId } = await upload(g, base, data)
    expect((await settled(photoId)).status).toBe('READY')
    expect((await sharp(await original(a.id, photoId)).metadata()).exif).toBeUndefined()
  })
  test('failed metadata cleaning blocks publication and download', async () => {
    const a = await album(await studio()), g = await guest(a.token), base = `/g/${a.token}`
    const cleaner = vi.spyOn(metadata, 'cleanMetadata').mockRejectedValueOnce(new metadata.Unprocessable('broken_file'))
    try {
      const { photoId } = await upload(g, base, await jpeg())
      expect(await settled(photoId)).toMatchObject({ status: 'FAILED', error: 'broken_file', readyAt: null })
      expect((await g.get(`${base}/photos/${photoId}/download`)).status).toBe(404)
    } finally { cleaner.mockRestore() }
  })
  test.each([
    ['png', 'colour'], ['png', 'ancillary'], ['png', 'iCCP'], ['png', 'palette'], ['png', 'animated'],
    ['jpeg', 'baseline'], ['jpeg', 'progressive'], ['jpeg', 'grey'], ['jpeg', 'CMYK'], ['jpeg', 'JFIF'], ['jpeg', 'Photoshop'],
    ['webp', 'lossy'], ['webp', 'lossless'], ['webp', 'alpha'], ['webp', 'animated'], ['heic', 'still'],
  ] as const)('guest technical fields in %s %s', async (format, variant) => {
    const a = await album(await studio()), g = await guest(a.token), file = join(dir, 'technical.' + format)
    const pixels = async (data: Buffer) => {
      if (format === 'png' && variant === 'animated') {
        writeFileSync(file, data)
        return execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-fps_mode', 'passthrough', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'])
      }
      if (format !== 'heic') return sharp(data, { animated: format === 'webp' }).raw().toBuffer()
      writeFileSync(file, data)
      const out = join(dir, 'decoded.png')
      execFileSync('heif-convert', [file, out], { stdio: 'pipe' })
      return sharp(out).raw().toBuffer()
    }
    const base = await technicalImage(format, variant), expected = await pixels(base)
    if (format === 'png') {
      const chunks = variant === 'colour' ? 'cHRM gAMA sRGB sBIT bKGD pHYs' : variant === 'ancillary' ? 'cICP tIME sPLT' : variant === 'palette' ? 'PLTE' : variant === 'animated' ? 'acTL fdAT' : 'iCCP'
      for (const chunk of chunks.split(' ')) expect(base.includes(Buffer.from(chunk)), chunk).toBe(true)
    }
    if (variant === 'JFIF') expect(tags(base)).toContain('ThumbnailTIFF')
    if (variant === 'animated') expect(expected.length).toBe(128 * 48 * 2 * (format === 'png' ? 4 : 3))
    for (const gps of [false, true]) {
      writeFileSync(file, base)
      if (gps) execFileSync('exiftool', ['-overwrite_original', '-GPSLatitude=50.45', '-GPSLongitude=30.52', file])
      const data = readFileSync(file)
      if (gps) expect(tags(data)).toContain('GPSLatitude')
      const { photoId } = await upload(g, '/g/' + a.token, data, 'technical.' + format, 'image/' + format)
      expect((await settled(photoId)).status, 'gps=' + gps).toBe('READY')
      const stored = await original(a.id, photoId)
      expect(tags(stored)).not.toMatch(/GPS|ThumbnailTIFF/)
      expect((await pixels(stored)).equals(expected)).toBe(true)
      if (!gps && variant !== 'JFIF') expect(stored.equals(base)).toBe(true)
    }
  })

  test('HEIC, PNG and WebP become previews; broken and disguised files fail with a reason', async () => {
    const s = await studio(), a = await album(s), g = await guest(a.token), base = `/g/${a.token}`
    const png = join(dir, 'x.png'), heic = join(dir, 'x.heic')
    writeFileSync(png, await sharp(photoFile('found-2.jpg')).resize(900).png().toBuffer())
    execFileSync('heif-enc', ['-q', '70', png, '-o', heic], { stdio: 'pipe' })
    execFileSync('exiftool', ['-overwrite_original', '-XMP-iptcExt:LocationShownGPSLongitude=30.52', '-XMP-aux:SerialNumber=Device123', heic])
    const ok = [await upload(g, base, readFileSync(heic), 'IMG_2.HEIC', 'image/heic'), await upload(g, base, readFileSync(png), 'x.png', 'image/png'), await upload(g, base, await sharp(photoFile('found-3.jpg')).webp().toBuffer(), 'x.webp', 'image/webp')]
    for (const u of ok) expect((await settled(u.photoId)).error, u.file.name).toBeNull()
    expect(tags(await original(a.id, ok[0]!.photoId))).not.toMatch(/GPS|Device123/)
    const good = await jpeg()
    const bad = [await upload(g, base, good.subarray(0, good.length / 3), 'cut.jpg'), await upload(g, base, Buffer.from('<svg onload=alert(1)>'.repeat(50)), 'evil.jpg')]
    expect((await settled(bad[0]!.photoId)).error).toBe('broken_file')
    expect((await settled(bad[1]!.photoId)).error).toBe('unsupported_type')
    // A failed file can be sent again.
    expect((await g.post(`${base}/uploads`, { files: [bad[0]!.file] })).body[0].action).toBe('put')
  })
  test.each(['guest', 'photographer'])('HEIF JPEG previews for %s', async (mode) => {
    const s = await studio(), a = await album(s, { keepGps: false }), isGuest = mode === 'guest'
    const client = isGuest ? await guest(a.token) : s, path = isGuest ? '/g/' + a.token : '/studio/albums/' + a.id
    const file = join(dir, 'preview.heic'), thumb = join(dir, 'preview.jpg')
    const pixels = async (data: Buffer) => {
      const input = join(dir, mode + data.length + '.heic'), out = input + '.png'
      writeFileSync(input, data)
      execFileSync('heif-convert', [input, out], { stdio: 'pipe' })
      return sharp(out).raw().toBuffer()
    }
    const base = await technicalImage('heic', 'still'), main = await pixels(base)
    const { data: preview, info } = await sharp(photoFile('found-1.jpg')).resize(64).jpeg().toBuffer({ resolveWithObject: true })
    for (const gps of [false, true]) {
      writeFileSync(thumb, preview)
      if (gps) execFileSync('exiftool', ['-overwrite_original', '-GPSLatitude=50.45', '-GPSLongitude=30.52', '-SerialNumber=Device123', '-XMP-dc:Title=Caption', thumb])
      const embedded = readFileSync(thumb), data = withPreview(Buffer.from(base), embedded, info.width, info.height)
      writeFileSync(file, data)
      expect(execFileSync('exiftool', ['-b', '-PreviewImage', file]).equals(embedded)).toBe(true)
      const { photoId } = await upload(client, path, data, 'preview.heic', 'image/heic')
      expect((await settled(photoId)).status, 'gps=' + gps).toBe('READY')
      const stored = await original(a.id, photoId)
      if (!gps) expect(stored.equals(data)).toBe(true)
      expect((await pixels(stored)).equals(main)).toBe(true)
      writeFileSync(file, stored)
      const item = execFileSync('exiftool', ['-b', '-PreviewImage', file])
      expect(item.length).toBe(embedded.length)
      expect(tags(item)).not.toMatch(/GPS/)
      if (isGuest) expect(tags(item)).not.toMatch(/Device123|Caption|XMP/)
      else if (gps) {
        expect(tags(item)).toContain('Caption')
        expect(tags(item)).toContain('Device123')
      }
      const photo = { source: isGuest ? 'GUEST' : 'PHOTOGRAPHER', kind: 'PHOTO' } as const
      expect((await cleanOriginal(file, photo, false)).changed).toBe(false)
      expect((await sharp(item).raw().toBuffer()).equals(await sharp(preview).raw().toBuffer())).toBe(true)
    }
  })

  test('guest HEIC ends at the last image box', async () => {
    const a = await album(await studio()), png = join(dir, 'still.png'), heic = join(dir, 'still.heic')
    await sharp(photoFile('found-2.jpg')).resize(400).png().toFile(png)
    execFileSync('heif-enc', ['-q', '70', png, '-o', heic], { stdio: 'pipe' })
    const base = readFileSync(heic), data = Buffer.concat([base, Buffer.from('unknown trailer')])
    const { photoId } = await upload(await guest(a.token), `/g/${a.token}`, data, 'still.heic', 'image/heic')
    expect((await settled(photoId)).status).toBe('READY')
    expect((await original(a.id, photoId)).equals(base)).toBe(true)
  })
  test('an unreadable APP1 block is removed even without reported GPS tags', async () => {
    const a = await album(await studio()), g = await guest(a.token), b = await jpeg()
    const data = Buffer.concat([b.subarray(0, 2), Buffer.from('ffe10014457869660000585858585858585858585858', 'hex'), b.subarray(2)])
    expect(tags(data)).toContain('Malformed APP1')
    const { photoId } = await upload(g, `/g/${a.token}`, data)
    expect((await settled(photoId)).status).toBe('READY')
    expect(tags(await original(a.id, photoId))).not.toContain('Malformed APP1')
  })

  test.each(['playable', 'broken'])('video with unreadable user data: %s streams', async (mode) => {
    const a = await album(await studio()), f = join(dir, 'damaged.mp4')
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=320x240:duration=1', '-c:v', 'libx264', f])
    const movie = readFileSync(f), location = 'GPS 50.45,30.52'
    // The child box declares more bytes than its parent contains.
    const box = Buffer.from('0000udta\x00\x00\xff\xffabcd' + location, 'latin1')
    box.writeUInt32BE(box.length)
    if (mode === 'broken') movie.fill(0, movie.indexOf('mdat') + 4, movie.indexOf('moov') - 4)
    const data = Buffer.concat([movie, box])
    expect(tags(data)).toContain("Truncated 'abcd' data")
    const { photoId } = await upload(await guest(a.token), `/g/${a.token}`, data, 'camera.mp4', 'video/mp4')
    const photo = await settled(photoId)
    if (mode === 'broken') return expect(photo).toMatchObject({ status: 'FAILED', error: 'broken_file' })
    expect(photo.status).toBe('READY')
    const stored = await original(a.id, photoId)
    expect(stored.includes(location)).toBe(false)
    expect(tags(stored)).not.toMatch(/Truncated|GPS/)
  })

  test.each(['mebx', 'camm', 'text'])('video without GPS tags drops the %s track', async (kind) => {
    const f = join(dir, kind + '.mov'), sample = join(dir, 'sample.srt')
    const text = kind === 'text'
    writeFileSync(sample, text ? '1\n00:00:00,000 --> 00:00:01,000\nSample\n' : Buffer.alloc(16))
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=160x120:duration=1',
      '-f', text ? 'srt' : 'data', '-i', sample, '-map', '0', '-map', '1', '-c:v', 'libx264',
      ...(text ? ['-c:s', 'mov_text'] : ['-tag:d', 'gpmd', '-c:d', 'copy']), f])
    const data = readFileSync(f)
    if (!text) {
      // Change the sample entry without changing the offsets of the opaque payload.
      data.write(kind, data.indexOf('stsd', data.lastIndexOf('trak')) + 16)
      writeFileSync(f, data)
    }
    const tracks = () => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,codec_tag_string', '-of', 'json', f], { encoding: 'utf8' })).streams
    expect(tracks()).toHaveLength(2)
    expect(tracks()[1]).toMatchObject(text ? { codec_type: 'subtitle' } : { codec_tag_string: kind })
    expect(tags(data)).not.toMatch(/GPSLatitude|GPSLongitude|GPSCoordinates/)
    await metadata.cleanMetadata(f, { kind: 'VIDEO', source: 'GUEST' }, true)
    expect(tracks()).toEqual([{ codec_type: 'video', codec_tag_string: 'avc1' }])
  })

  test('video with an extended mdat over 2 GiB keeps its media and loses location', async (ctx) => {
    const disk = statfsSync(dir), size = 2 ** 31 + 4096
    if (disk.bavail * disk.bsize < 3 * size) return ctx.skip()
    const f = join(dir, 'extended.mp4')
    try {
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=160x120:duration=1',
        '-c:v', 'libx264', '-metadata', 'com.apple.quicktime.location.ISO6709=+50.4500+030.5200/', '-movflags', '+faststart+use_metadata_tags', f])
      const data = readFileSync(f), start = data.indexOf('mdat') - 12
      expect(data.toString('ascii', start + 4, start + 8)).toBe('free')
      data.writeUInt32BE(1, start)
      data.write('mdat', start + 4)
      data.writeBigUInt64BE(BigInt(size), start + 8)
      writeFileSync(f, data)
      truncateSync(f, start + size)
      const location = () => execFileSync('exiftool', ['-api', 'LargeFileSupport=1', '-s3', '-GPSCoordinates', f], { encoding: 'utf8' }).trim()
      expect(location()).toBeTruthy()
      await metadata.cleanMetadata(f, { kind: 'VIDEO', source: 'PHOTOGRAPHER' }, false)
      expect(location()).toBe('')
      expect(statSync(f).size).toBeGreaterThan(2 ** 31)
      execFileSync('ffmpeg', ['-v', 'error', '-xerror', '-i', f, '-f', 'null', '-'])
    } finally { rmSync(f, { force: true }) }
  })

  test.each(['guest', 'remove', 'keep'])('video GPS telemetry track: %s', async (mode) => {
    const s = await studio(), isGuest = mode === 'guest', a = await album(s, { keepGps: mode !== 'remove' })
    const f = join(dir, 'camera.mov'), gps = join(dir, 'sample.gpmd')
    // One GPMF device stream with scale factors and a GPS5 sample.
    writeFileSync(gps, Buffer.from('44455643000100405354524d000100385343414c6c0400050098968000989680000003e8000003e8000003e8475053356c1400011e120f201230fb80000003e80000000000000000', 'hex'))
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=320x240:duration=1', '-f', 'lavfi', '-i', 'sine=duration=1',
      '-f', 'data', '-i', gps, '-map', '0', '-map', '1', '-map', '1', '-map', '2', '-tag:d', 'gpmd', '-c:d', 'copy', '-c:v', 'libx264', '-c:a', 'aac',
      '-x264-params', 'colorprim=bt2020:transfer=smpte2084:colormatrix=bt2020nc:cll=1000,400', '-metadata', 'creation_time=2026-01-02T03:04:05Z', f])
    execFileSync('exiftool', ['-overwrite_original', '-Rotation=90', f])
    const hashes = () => execFileSync('ffmpeg', ['-v', 'error', '-i', f, '-map', '0:v', '-map', '0:a', '-c', 'copy', '-f', 'streamhash', '-']).toString()
    const data = readFileSync(f), before = hashes()
    expect(tags(data)).toMatch(/GPSLatitude\s+: 50\.45/)
    const { photoId } = await upload(isGuest ? await guest(a.token) : s, isGuest ? `/g/${a.token}` : `/studio/albums/${a.id}`, data, 'camera.mov', 'video/quicktime')
    expect((await settled(photoId)).status).toBe('READY')
    const stored = await original(a.id, photoId), report = tags(stored)
    if (mode === 'keep') return expect(stored.equals(data)).toBe(true)
    expect(report).not.toMatch(/GPS|50\.45|30\.52/)
    expect(report).toMatch(/Rotation\s+: 90/)
    expect(report).toMatch(/\] +CreateDate\s+: 2026:01:02 03:04:05/)
    expect(stored.indexOf('moov')).toBeLessThan(stored.indexOf('mdat'))
    writeFileSync(f, stored)
    expect(hashes()).toBe(before)
    const color = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v', '-read_intervals', '%+#1', '-show_entries',
      'frame_side_data=max_content,max_average:stream=color_space,color_transfer,color_primaries', f]).toString()
    for (const field of ['bt2020nc', 'smpte2084', 'color_primaries=bt2020', 'max_content=1000', 'max_average=400']) expect(color).toContain(field)
  })

  test.each(['guest', 'remove', 'keep', 'notes only'])('video user metadata in Keys, UserData and ItemList: %s', async (mode) => {
    const s = await studio(), isGuest = mode === 'guest' || mode === 'notes only', a = await album(s, { keepGps: mode !== 'remove' })
    const f = join(dir, 'phone.mp4')
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=size=320x240:duration=1', '-c:v', 'libx264', f])
    const gps = mode === 'notes only' ? [] : ['Keys', 'UserData', 'ItemList'].map((group) => `-${group}:GPSCoordinates=50.45, 30.52`)
    execFileSync('exiftool', ['-overwrite_original', ...gps, '-Keys:LocationName=TestTown', '-Keys:Description=KeysNote', '-UserData:Description=UserNote', '-ItemList:Comment=ListNote', '-XMP-dc:Description=XmpNote', f])
    const data = readFileSync(f), before = tags(data)
    expect(before.match(/GPSCoordinates/g) ?? []).toHaveLength(gps.length)
    const { photoId } = await upload(isGuest ? await guest(a.token) : s, isGuest ? `/g/${a.token}` : `/studio/albums/${a.id}`, data, 'phone.mp4', 'video/mp4')
    expect((await settled(photoId)).status).toBe('READY')
    const clean = await original(a.id, photoId), report = tags(clean)
    for (const value of ['TestTown', 'KeysNote', 'UserNote', 'ListNote', 'XmpNote']) {
      expect(before).toContain(value)
      expect(report.includes(value), value).toBe(mode === 'keep')
    }
    if (mode === 'keep') expect(clean.equals(data)).toBe(true)
    else expect(report).not.toMatch(/GPS|50\.45|30\.52/)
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
  const on = { enabled: true, coupleAgreed: true, guestsNotified: true }
  test('only literal true enables processing', () => {
    for (const flag of [undefined, '', '1', 'TRUE', 'false', 'true']) {
      const r = parseEnv({ FACES_ENABLED: flag })
      expect(r.success && r.data.FACES_ENABLED).toBe(flag === 'true')
    }
  })
  test('global pause keeps data and permits erasure', async () => {
    const s = await studio(), a = await album(s), g = await guest(a.token), path = `/studio/albums/${a.id}/faces`
    await s.put(path, on)
    await search(g, a.token, 'hide')
    const saved = { FACES_ENABLED: env.FACES_ENABLED, FACES_EU_ENABLED: env.FACES_EU_ENABLED }
    try {
      Object.assign(env, { FACES_ENABLED: false, FACES_EU_ENABLED: true })
      expect((await s.get('/auth/me')).body.facesAvailable).toBe(false)
      expect((await g.get(`/g/${a.token}`)).body.faces).toBe(false)
      for (const kind of ['search', 'hide']) expect((await search(g, a.token, kind)).body.error).toBe('faces_off')
      expect((await s.put(path, on)).status).toBe(403)
      expect(await w.db.faceStop.count({ where: { albumId: a.id } })).toBe(1)
      expect((await s.put(path, { enabled: false })).status).toBe(200)
      expect(await w.db.faceStop.count({ where: { albumId: a.id } })).toBe(0)
    } finally { Object.assign(env, saved) }
  })
  test('a country change disables every album even during enable', async () => {
    const s = await studio()
    await w.db.subscription.update({ where: { photographerId: s.id }, data: { planId: 'pro', status: 'ACTIVE' } })
    const a = await album(s), b = await album(s), service = w.app.get(FacesService), enable = service.enable.bind(service)
    for (const item of [a, b]) await s.put(`/studio/albums/${item.id}/faces`, on)
    const gate = vi.spyOn(service, 'enable').mockImplementationOnce(async (item) => {
      expect((await s.put('/auth/me', { country: 'PL' })).status).toBe(200)
      await enable(item)
    })
    try {
      expect((await s.put(`/studio/albums/${a.id}/faces`, on)).status).toBe(403)
      expect(await w.db.album.count({ where: { photographerId: s.id, faceSearchMode: 'off', faceConsentAt: null } })).toBe(2)
      expect((await s.get('/auth/me')).body).toMatchObject({ faceAlbums: 0, facesAvailable: false })
    } finally { gate.mockRestore() }
  })
  test('versioned consent precedes detection and survives erasure', async () => {
    const s = await studio(), a = await album(s), g = await guest(a.token), path = `/studio/albums/${a.id}/faces`
    await s.put(path, on)
    const h = { 'x-biometric-consent': 'yes', 'x-biometric-version': '2', 'x-biometric-locale': 'pl' }
    expect((await search(g, a.token, 'search', { ...h, 'x-biometric-version': 'unknown' })).body.error).toBe('faces_consent')
    const spy = vi.spyOn(detector, 'detectFaces')
    try {
      vi.spyOn(w.db.faceConsent, 'create').mockRejectedValueOnce(new Error('write failed'))
      expect((await search(g, a.token)).status).toBe(500)
      expect(spy).not.toHaveBeenCalled()
    } finally { vi.restoreAllMocks() }
    await search(g, a.token)
    await search(g, a.token, 'hide', h)
    await g.del(`/g/${a.token}/faces`); await s.put(path, { enabled: false })
    const where = { albumId: a.id }
    expect(await w.db.faceConsent.findMany({ where, orderBy: { createdAt: 'asc' } })).toMatchObject([{ kind: 'SEARCH', version: '1', locale: 'uk' }, { kind: 'HIDE', version: '2', locale: 'pl' }])
    await w.db.album.delete({ where: { id: a.id } })
    expect(await w.db.faceConsent.count({ where })).toBe(0)
  })
  const indexed = async () => {
    const s = await studio(), a = await album(s), g = await guest(a.token), base = `/studio/albums/${a.id}`, albumId = a.id
    const jpeg = await variant('small'), id = (await upload(s, base, jpeg)).photoId
    await settled(id)
    await s.put(`${base}/faces`, on)
    await until(async () => await w.db.face.count({ where: { albumId } }) > 0)
    return { s, a, g, base, albumId, jpeg, id, service: w.app.get(FacesService), storage: w.app.get(Storage) }
  }
  test('country changes respect the final deletion cutoff under the owner lock', async () => {
    const { s, albumId, service } = await indexed(), where = { id: s.id }
    await w.db.photographer.update({ where, data: { deleteAfter: new Date(Date.now() + 86400000) } })
    const update = service.updateAccount.bind(service)
    const gate = vi.spyOn(service, 'updateAccount').mockImplementationOnce(async (id, data) => {
      await w.db.photographer.update({ where, data: { deletionStartedAt: new Date() } })
      await update(id, data)
    })
    try {
      expect(await s.put('/auth/me', { country: 'PL' })).toMatchObject({ status: 409, body: { error: 'deletion_started' } })
      expect(await w.db.face.count({ where: { albumId } })).toBeGreaterThan(0)
    } finally { gate.mockRestore() }
    await w.db.photographer.update({ where, data: { deletionStartedAt: null } })
    expect((await s.put('/auth/me', { country: 'PL' })).status).toBe(200)
    expect(await w.db.face.count({ where: { albumId } })).toBe(0)
  })
  test.each(['account', 'album'])('%s removal clears consents, templates, crops and archives', async (kind) => {
    const { s, a, g, base, albumId, storage, jpeg } = await indexed(), where = { albumId }
    expect((await search(g, a.token)).status).toBe(200)
    expect(await w.db.faceConsent.count({ where })).toBe(1)
    const token = (await g.post(`/g/${a.token}/exports`, { scope: 'ALL' })).body.token
    await until(async () => (await g.get(`/exports/${token}`)).body.status === 'READY')
    await storage.put('originals', (await w.db.face.findFirstOrThrow({ where })).cropKey, jpeg, 'image/jpeg')
    await w.db.album.update({ where: { id: albumId }, data: { faceCleanup: true } })
    if (kind === 'account') {
      await w.db.photographer.update({ where: { id: s.id }, data: { deleteAfter: new Date(0) } })
      await w.worker!.app.get(CronTasks).cleanup('account', { photographerId: s.id })
      expect(await w.db.photographer.findUnique({ where: { id: s.id } })).toBeNull()
    } else {
      expect((await s.del(base)).status).toBe(200)
      await until(async () => !await w.db.album.count({ where: { id: albumId } }))
    }
    expect(await w.db.faceConsent.count({ where })).toBe(0)
    expect(await w.db.face.count({ where })).toBe(0)
    expect(await w.db.export.count({ where })).toBe(0)
    expect(await storage.list('originals', `a/${albumId}/`)).toEqual([])
  })
  test('image retries clean before previews and index only after publication', async () => {
    const s = await studio(), a = await album(s), base = `/studio/albums/${a.id}`, f = join(dir, 'order.jpg')
    await s.put(`${base}/faces`, on)
    writeFileSync(f, await variant('small'))
    execFileSync('exiftool', ['-overwrite_original', '-GPSLatitude=50.45', f])
    const app = w.worker!.app, images = app.get(ImageProcessor)
    const scrub = vi.spyOn(images, 'scrub'), preview = vi.spyOn(images, 'preview').mockRejectedValueOnce(new Error('storage unavailable'))
    const index = vi.spyOn(app.get(FacesService), 'index').mockRejectedValueOnce(new Error('detector unavailable'))
    try {
      const { photoId } = await upload(s, base, readFileSync(f))
      await until(async () => (await w.db.photo.findUniqueOrThrow({ where: { id: photoId } })).facesDone)
      expect(scrub.mock.invocationCallOrder[0]).toBeLessThan(preview.mock.invocationCallOrder[0]!)
      expect(preview.mock.invocationCallOrder[1]).toBeLessThan(index.mock.invocationCallOrder[0]!)
      expect(index).toHaveBeenCalledTimes(2)
      expect(tags(await original(a.id, photoId))).not.toContain('GPS')
      expect((await settled(photoId)).status).toBe('READY')
    } finally { scrub.mockRestore(); preview.mockRestore(); index.mockRestore() }
  })
  test('scheduled face cleanup and account jobs run independently', async () => {
    const app = w.worker!.app, cron = app.get(CronTasks)
    const cancel = vi.spyOn(app.get(BillingService), 'retryCancellations').mockRejectedValueOnce(new Error('provider unavailable'))
    const faces = vi.spyOn(app.get(FacesService), 'retryCleanup'), accounts = vi.spyOn(cron, 'accounts')
    try {
      const queue = app.get(Queues).all.cron, names = ['cancellations', 'stuck', 'accounts']
      expect((await queue.getJobSchedulers()).map((j) => j.name)).toEqual(expect.arrayContaining(names))
      const jobs = await queue.addBulk(names.map((name) => ({ name, data: {}, opts: { attempts: 1, removeOnComplete: false } })))
      await until(async () => await jobs[2]!.isCompleted())
      expect(await Promise.all(jobs.map((job) => job.getState()))).toEqual(['failed', 'completed', 'completed'])
      expect(faces).toHaveBeenCalled()
      expect(accounts).toHaveBeenCalled()
    } finally { cancel.mockRestore(); faces.mockRestore(); accounts.mockRestore() }
  })
  test('forget invalidates a search during detection and permits fresh consent', async () => {
    const { a, g, id } = await indexed()
    const detect = detector.detectFaces
    let release!: () => void, signal!: () => void
    const wait = new Promise<void>((resolve) => { release = resolve }), started = new Promise<void>((resolve) => { signal = resolve })
    const spy = vi.spyOn(detector, 'detectFaces').mockImplementationOnce(async (...args) => { signal(); await wait; return detect(...args) })
    const pending = search(g, a.token)
    try {
      await started
      expect((await g.del(`/g/${a.token}/faces`)).status).toBe(200)
    } finally { release(); spy.mockRestore() }
    expect.soft((await pending).body.found).toBe(0)
    expect.soft(await w.db.faceMatch.count({ where: { photoId: id } })).toBe(0)
    expect((await search(g, a.token)).body.found).toBe(1)
    expect((await g.get(`/g/${a.token}/items?section=mine`)).body.items).toMatchObject([{ id }])
  })
  test('similar stop templates each protect later photos, exact repeats are harmless', async () => {
    const { a, g, albumId, id, service, jpeg } = await indexed()
    await w.db.face.deleteMany({ where: { albumId } })
    const result = (x: number, y: number) => ({ model: 'test', faces: [{ box: [0, 0, 80, 80] as [number, number, number, number], score: 1, crop: '', embedding: [x, y, ...Array<number>(126).fill(0)] }] })
    // The middle vector matches both endpoints, which are orthogonal to each other.
    const spy = vi.spyOn(detector, 'detectFaces').mockResolvedValueOnce(result(1, 0)).mockResolvedValueOnce(result(1, 1)).mockResolvedValueOnce(result(1, 1)).mockResolvedValueOnce(result(0, 1))
    try {
      for (let i = 0; i < 3; i++) expect((await search(g, a.token, 'hide')).status).toBe(200)
      await service.index(albumId, id, jpeg)
      expect.soft(await w.db.faceStop.count({ where: { albumId } })).toBe(2)
      expect.soft(await w.db.face.count({ where: { albumId } })).toBe(0)
      expect((await w.db.photo.findUniqueOrThrow({ where: { id } })).faceHidden).toBe(true)
    } finally { spy.mockRestore() }
  })
  test('index requests no crops and stores only a compatibility key', async () => {
    const { albumId, id, jpeg, service, storage } = await indexed()
    const spy = vi.spyOn(detector, 'detectFaces')
    try {
      await service.index(albumId, id, jpeg)
      expect.soft(spy).toHaveBeenCalledWith(jpeg, { crops: false })
      const face = await w.db.face.findFirstOrThrow({ where: { albumId } })
      expect(face.cropKey).toBe(`a/${albumId}/f/${id}/${face.id}.jpg`)
      expect(await storage.list('originals', `a/${albumId}/f/`)).toEqual([])
      expect((await w.db.album.findUniqueOrThrow({ where: { id: albumId } })).faceCleanup).toBe(false)
    } finally { spy.mockRestore() }
  })
  const archive = (albumId: string, photoIds: string[]) => w.db.export.create({ data: {
    albumId, photoIds, token: crypto.randomUUID(), original: true, email: 'zip@example.com', expiresAt: new Date(Date.now() + 172_800_000),
  } })
  test('saved matches need both switches for the gallery and zip', async () => {
    const { a, g, albumId, id } = await indexed(), path = `/g/${a.token}`
    await search(g, a.token)
    const mine = async () => (await g.get(`${path}/items?section=mine`)).body.items
    expect(await mine()).toMatchObject([{ id }])
    const enabled = env.FACES_ENABLED, version = (await g.get(`${path}/version`)).body.version
    try {
      for (const global of [false, true]) {
        env.FACES_ENABLED = global
        if (!global) expect((await g.get(`${path}/version`)).body.version).not.toBe(version)
        if (global) await w.db.album.update({ where: { id: albumId }, data: { faceSearchMode: 'off' } })
        expect.soft(await mine()).toEqual([])
        expect.soft((await g.post(`${path}/exports`, { scope: 'MINE' })).body.error).toBe('nothing_to_download')
        expect(await w.db.faceMatch.count({ where: { photoId: id } })).toBe(1)
      }
    } finally { env.FACES_ENABLED = enabled }
  })
  test('studio archive includes every ready photo except quarantined and survives a face hide', async () => {
    const { a, g, s, base, albumId, id } = await indexed()
    await w.db.album.update({ where: { id: albumId }, data: { download: 'ORIGINAL' } })
    const request = { scope: 'ALL', email: s.email }
    const token = (await s.post(`${base}/exports`, request)).body.token
    const guestToken = (await g.post(`/g/${a.token}/exports`, request)).body.token
    expect(token).toBeTruthy()
    expect(guestToken).toBeTruthy()
    expect.soft(guestToken).not.toBe(token)
    const legacy = await archive(albumId, [id])
    await w.db.export.update({ where: { id: legacy.id }, data: { email: s.email } })
    await search(g, a.token, 'hide')
    expect.soft((await g.get(`/exports/${token}`)).body.status).not.toBe('EXPIRED')
    expect((await g.get(`/exports/${guestToken}`)).body.status).toBe('EXPIRED')
    await w.app.get(ExportService).build(legacy.id)
    expect.soft((await g.get(`/exports/${legacy.token}`)).body.status).toBe('READY')
    const included = [id]
    for (const visibility of ['HIDDEN', 'PENDING', 'QUARANTINED'] as const) {
      const photo = await settled((await upload(s, base, await jpeg())).photoId)
      if (visibility !== 'QUARANTINED') included.push(photo.id)
      await w.db.photo.update({ where: { id: photo.id }, data: { visibility } })
    }
    const full = (await s.post(`${base}/exports`, request)).body.token
    expect(full).toBeTruthy()
    await until(async () => (await g.get(`/exports/${full}`)).body.status === 'READY')
    expect((await g.get(`/exports/${full}`)).body).toMatchObject({ done: 3, total: 3 })
    expect((await w.db.export.findUniqueOrThrow({ where: { token: full } })).photoIds.sort()).toEqual(included.sort())
    await s.post(`${base}/moderate`, { target: 'PHOTO', ids: [id], action: 'HIDE', reason: null })
    expect((await g.get(`/exports/${full}`)).body.status).toBe('EXPIRED')
  })
  test('archive cleanup protects queued and running folders and retries when they finish', async () => {
    const { albumId, id, storage, service } = await indexed()
    const e = await archive(albumId, [id]), prefix = `a/${albumId}/z/`
    const part = prefix + e.token + '/attempt/1.zip'
    for (const key of [part, prefix + 'unused/1.zip']) await storage.put('originals', key, Buffer.from('partial'), 'application/zip')
    await w.db.album.update({ where: { id: albumId }, data: { faceCleanup: true } })
    for (const status of ['QUEUED', 'RUNNING', 'FAILED'] as const) {
      await w.db.export.update({ where: { id: e.id }, data: { status } })
      await service.retryCleanup()
      const pending = status !== 'FAILED'
      expect.soft(await storage.list('originals', prefix)).toEqual(pending ? [part] : [])
      expect.soft((await w.db.album.findUniqueOrThrow({ where: { id: albumId } })).faceCleanup).toBe(pending)
    }
  })
  test('archive expiry retries the failed folder and finishes the next one in the same run', async () => {
    const { albumId, id, storage } = await indexed(), cron = w.worker!.app.get(CronTasks)
    const rows = [await archive(albumId, [id]), await archive(albumId, [id])]
    const prefix = `a/${albumId}/z/`, keys = rows.map((e) => prefix + e.token + '/1.zip')
    for (const [i, e] of rows.entries()) {
      await storage.put('originals', keys[i]!, Buffer.from('zip'), 'application/zip')
      await w.db.export.update({ where: { id: e.id }, data: { status: 'READY', expiresAt: new Date(0), parts: [{ key: keys[i]! }] } })
    }
    const remove = Storage.prototype.removePrefix
    let failed = ''
    const spy = vi.spyOn(Storage.prototype, 'removePrefix').mockImplementation(async function (this: Storage, bucket, key) {
      if (!failed && key.startsWith(prefix)) {
        failed = key
        throw new Error('storage unavailable')
      }
      return remove.call(this, bucket, key)
    })
    try { await cron.exports() } finally { spy.mockRestore() }
    const status = async () => (await w.db.export.findMany({ where: { albumId } })).map((e) => e.status).sort()
    expect.soft(await status()).toEqual(['EXPIRED', 'READY'])
    expect(await storage.list('originals', prefix)).toEqual([failed + '1.zip'])
    await cron.exports()
    expect(await status()).toEqual(['EXPIRED', 'EXPIRED'])
    expect(await storage.list('originals', prefix)).toEqual([])
  })
  test.each(['revocation', 'empty build'])('archive cleanup is pending at expiry for %s', async (step) => {
    const { albumId, id, storage, service } = await indexed()
    const e = await archive(albumId, [id]), prefix = `a/${albumId}/z/${e.token}/`
    await storage.put('originals', prefix + 'interrupted/1.zip', Buffer.from('zip'), 'application/zip')
    if (step === 'revocation') {
      const spy = vi.spyOn(storage, 'removePrefix').mockResolvedValueOnce([])
      try { await w.app.get(AlbumService).dropArchives(albumId, [id]) } finally { spy.mockRestore() }
    } else {
      await w.db.photo.update({ where: { id }, data: { faceHidden: true } })
      await w.app.get(ExportService).build(e.id)
    }
    expect((await w.db.export.findUniqueOrThrow({ where: { id: e.id } })).status).toBe('EXPIRED')
    expect((await w.db.album.findUniqueOrThrow({ where: { id: albumId } })).faceCleanup).toBe(true)
    await service.retryCleanup()
    expect(await storage.list('originals', prefix)).toEqual([])
  })
  test.each(['winner', 'revocation', 'album'])('archive cleanup retries a failed removal at %s', async (step) => {
    const { albumId, id, storage, service } = await indexed()
    const e = await archive(albumId, [id]), prefix = `a/${albumId}/z/${e.token}/`
    const orphan = prefix + 'interrupted/1.zip', cron = w.worker!.app.get(CronTasks)
    await storage.put('originals', orphan, Buffer.from('partial'), 'application/zip')
    const failure = new Error('storage unavailable')
    const remove = Storage.prototype.removePrefix
    const spy = step === 'winner' ? vi.spyOn(storage, 'remove').mockRejectedValueOnce(failure)
      : vi.spyOn(Storage.prototype, 'removePrefix').mockImplementation(async function (this: Storage, bucket, key) {
        if (bucket === 'originals' && key.startsWith(`a/${albumId}/`)) throw failure
        return remove.call(this, bucket, key)
      })
    try {
      if (step === 'winner') await w.app.get(ExportService).build(e.id)
      if (step === 'revocation') await w.app.get(AlbumService).dropArchives(albumId, [id])
      if (step === 'album') {
        await w.db.album.update({ where: { id: albumId }, data: { deletedAt: new Date() } })
        await expect(cron.cleanup('album', { albumId })).rejects.toThrow(failure)
      }
    } finally { spy.mockRestore() }
    expect(await storage.list('originals', prefix)).toContain(orphan)
    expect((await w.db.album.findUniqueOrThrow({ where: { id: albumId } })).faceCleanup).toBe(true)
    if (step === 'album') await cron.cleanup('album', { albumId })
    else await service.retryCleanup()
    const row = await w.db.export.findUnique({ where: { id: e.id } })
    if (step === 'winner') expect(row?.status).toBe('READY')
    expect(await storage.list('originals', prefix)).toEqual(step === 'winner' ? (row!.parts as { key: string }[]).map((p) => p.key) : [])
  })
  test.each([false, true])('published zip survives a lost READY response (read fails %s)', async (readFails) => {
    const { albumId, id, storage, service } = await indexed()
    const e = await archive(albumId, [id]), prefix = `a/${albumId}/z/${e.token}/`
    const update = w.db.export.updateMany.bind(w.db.export)
    const read = vi.spyOn(w.db.export, 'findUnique')
    const lost = new Error('response lost')
    const spy = vi.spyOn(w.db.export, 'updateMany').mockImplementation((args) => {
      const result = update(args)
      if (args?.data.status !== 'READY') return result
      return result.then(() => {
        if (readFails) read.mockRejectedValueOnce(lost)
        throw lost
      }) as typeof result
    })
    try { await expect(w.app.get(ExportService).build(e.id)).rejects.toThrow(lost) }
    finally { spy.mockRestore(); read.mockRestore() }
    const row = await w.db.export.findUniqueOrThrow({ where: { id: e.id } })
    expect(row.status).toBe('READY')
    const keys = (row.parts as { key: string }[]).map((part) => part.key)
    expect(keys).toHaveLength(1)
    expect(await storage.list('originals', prefix)).toEqual(keys)
    if (readFails) {
      expect((await w.db.album.findUniqueOrThrow({ where: { id: albumId } })).faceCleanup).toBe(true)
      await service.retryCleanup()
      expect(await storage.list('originals', prefix)).toEqual(keys)
    }
  })
  test.each([false, true])('overlapping zip builds publish one complete set of parts (retry %s)', async (retry) => {
    const { s, base, albumId, id, storage } = await indexed()
    const other = await settled((await upload(s, base, await jpeg())).photoId)
    await w.db.photo.update({ where: { id }, data: { bytes: 3_000_000_000n } })
    const e = await archive(albumId, [id, other.id]), prefix = `a/${albumId}/z/${e.token}/`
    await storage.put('originals', prefix + 'interrupted/1.zip', Buffer.from('partial'), 'application/zip')
    const service = w.app.get(ExportService), put = storage.put.bind(storage)
    const remove = vi.spyOn(storage, 'removePrefix')
    const mail = vi.spyOn(w.app.get(Notifier), 'send')
    const spy = vi.spyOn(storage, 'put').mockImplementationOnce(async (...args) => {
      await put(...args)
      await service.build(e.id)
      if (retry) remove.mockRejectedValueOnce(new Error('storage unavailable'))
    })
    try {
      await service.build(e.id)
      const row = await w.db.export.findUniqueOrThrow({ where: { id: e.id } })
      expect(row.status).toBe('READY')
      expect(mail).toHaveBeenCalledTimes(1)
      const keys = (row.parts as { key: string }[]).map((p) => p.key)
      expect(keys).toHaveLength(2)
      if (retry) {
        expect(await storage.list('originals', prefix)).toHaveLength(3)
        expect((await w.db.album.findUniqueOrThrow({ where: { id: albumId } })).faceCleanup).toBe(true)
        await w.app.get(FacesService).retryCleanup()
        expect((await w.db.album.findUniqueOrThrow({ where: { id: albumId } })).faceCleanup).toBe(false)
      }
      expect(await storage.list('originals', prefix)).toEqual(keys)
      expect(new Set(spy.mock.calls.map(([, key]) => key)).size).toBe(4)
    } finally { spy.mockRestore(); mail.mockRestore(); remove.mockRestore() }
  })
  test.each([[true, false], [true, true], [false, false], [false, true]])('second zip part fails (revoked %s, retry cleanup %s)', async (revoked, retry) => {
    const { a, g, s, base, albumId, id, storage, service } = await indexed()
    const other = await settled((await upload(s, base, await jpeg())).photoId)
    await w.db.photo.update({ where: { id }, data: { bytes: 3_000_000_000n } })
    const e = await archive(albumId, [id, other.id]), prefix = `a/${albumId}/z/${e.token}/`
    const put = Storage.prototype.put, remove = vi.spyOn(Storage.prototype, 'removePrefix')
    const spy = vi.spyOn(Storage.prototype, 'put').mockImplementation(async function (this: Storage, ...args) {
      if (args[1].startsWith(prefix) && args[1].endsWith('/2.zip')) {
        if (revoked) await search(g, a.token, 'hide')
        await put.call(this, ...args)
        if (retry) remove.mockRejectedValueOnce(new Error('storage unavailable'))
        throw new Error('part failed')
      }
      await put.call(this, ...args)
    })
    try {
      const job = await w.app.get(Queues).all.exports.add('zip', { id: e.id }, { attempts: 1 })
      await until(async () => await job.isFailed())
      const status = async () => (await w.db.export.findUniqueOrThrow({ where: { id: e.id } })).status
      await until(async () => (await status()) !== 'RUNNING')
      expect.soft(await status()).toBe(revoked || retry ? 'EXPIRED' : 'FAILED')
      if (retry) {
        expect(await storage.list('originals', prefix)).toContainEqual(expect.stringMatching(/\/2\.zip$/))
        await service.retryCleanup()
      }
      expect(await storage.list('originals', prefix)).toEqual([])
    } finally { spy.mockRestore(); remove.mockRestore() }
  })
  test('face archive: an already hidden match revokes only guest zips containing it', async () => {
    const { a, g, s, base, albumId, id, storage } = await indexed()
    const other = await settled((await upload(s, base, await jpeg())).photoId)
    const build = async (photoId: string, studio: boolean) => {
      const e = await archive(albumId, [photoId])
      await w.db.export.update({ where: { id: e.id }, data: { studio } })
      await w.app.get(ExportService).build(e.id)
      const status = async () => (await g.get(`/exports/${e.token}`)).body.status
      const files = () => storage.list('originals', `a/${albumId}/z/${e.token}/`)
      expect(await status()).toBe('READY')
      expect(await files()).toHaveLength(1)
      return { status, files }
    }
    const guestZip = await build(id, false), studioZip = await build(id, true), unrelated = await build(other.id, false)
    await w.db.photo.update({ where: { id }, data: { faceHidden: true } })
    expect((await search(g, a.token, 'hide')).body.hidden).toBe(0)
    expect.soft(await guestZip.status()).toBe('EXPIRED')
    expect.soft(await guestZip.files()).toEqual([])
    for (const zip of [studioZip, unrelated]) {
      expect(await zip.status()).toBe('READY')
      expect(await zip.files()).toHaveLength(1)
    }
  })
  test('face archive: a ready zip expires immediately and file cleanup retries', async () => {
    const { a, g, s, base, albumId, storage, service } = await indexed()
    await settled((await upload(s, base, await jpeg())).photoId)
    const request = async () => (await g.post(`/g/${a.token}/exports`, { scope: 'ALL' })).body.token
    const token = await request(), path = `/exports/${token}`, prefix = `a/${albumId}/z/${token}/`
    await until(async () => (await g.get(path)).body.status === 'READY')
    const remove = storage.remove.bind(storage)
    const spy = vi.spyOn(storage, 'remove').mockImplementation(async (bucket, keys) => {
      if (keys.some((key) => key.startsWith(prefix))) throw new Error('storage unavailable')
      return remove(bucket, keys)
    })
    try { expect((await search(g, a.token, 'hide')).status).toBe(200) } finally { spy.mockRestore() }
    expect.soft((await g.get(path)).body).toMatchObject({ status: 'EXPIRED', parts: [] })
    expect.soft((await w.db.album.findUniqueOrThrow({ where: { id: albumId } })).faceCleanup).toBe(true)
    expect(await storage.list('originals', prefix)).toHaveLength(1)
    await service.retryCleanup()
    expect.soft(await storage.list('originals', prefix)).toEqual([])
    const next = await request()
    expect(next).not.toBe(token)
    await until(async () => (await g.get(`/exports/${next}`)).body.status === 'READY')
    expect((await g.get(`/exports/${next}`)).body.done).toBe(1)
  })
  test.each([false, true])('face archive: a hide during upload discards the late zip without a letter (retry %s)', async (retry) => {
    const { a, g, albumId, id, storage } = await indexed()
    const e = await archive(albumId, [id]), put = storage.put.bind(storage)
    const mail = vi.spyOn(w.app.get(Notifier), 'send'), remove = vi.spyOn(storage, 'removePrefix')
    const spy = vi.spyOn(storage, 'put').mockImplementationOnce(async (...args) => {
      expect((await search(g, a.token, 'hide')).status).toBe(200)
      await put(...args)
      if (retry) remove.mockRejectedValueOnce(new Error('storage unavailable'))
    })
    try {
      await w.app.get(ExportService).build(e.id)
      if (retry) {
        expect((await w.db.album.findUniqueOrThrow({ where: { id: albumId } })).faceCleanup).toBe(true)
        await w.app.get(FacesService).retryCleanup()
      }
      expect.soft((await w.db.export.findUniqueOrThrow({ where: { id: e.id } })).status).toBe('EXPIRED')
      expect.soft(await storage.list('originals', `a/${albumId}/z/${e.token}/`)).toEqual([])
      expect(mail).not.toHaveBeenCalled()
    } finally { spy.mockRestore(); mail.mockRestore(); remove.mockRestore() }
  })
  test('face archive: the builder rechecks visibility for queued photos', async () => {
    const { a, g, albumId, id, s, base } = await indexed()
    const hidden = await settled((await upload(s, base, await jpeg())).photoId)
    const visible = await settled((await upload(s, base, await jpeg())).photoId)
    await search(g, a.token, 'hide')
    await w.db.photo.update({ where: { id: hidden.id }, data: { visibility: 'HIDDEN' } })
    const e = await archive(albumId, [id, hidden.id, visible.id])
    await w.app.get(ExportService).build(e.id)
    expect(await w.db.export.findUniqueOrThrow({ where: { id: e.id } })).toMatchObject({ status: 'READY', done: 1, photoIds: [visible.id] })
  })
  test('a hide during detection hides the new photo and advances the album version', async () => {
    const { a, g, albumId, id, jpeg, service, storage } = await indexed()
    await w.db.face.deleteMany({ where: { albumId } })
    const e = await archive(albumId, [id])
    const result = await detector.detectFaces(jpeg, { crops: false })
    const key = `a/${albumId}/f/${id}/old.jpg`
    await storage.put('originals', key, jpeg, 'image/jpeg')
    let before = 0
    const spy = vi.spyOn(detector, 'detectFaces').mockImplementationOnce(async () => {
      expect((await search(g, a.token, 'hide')).status).toBe(200)
      before = (await w.db.album.findUniqueOrThrow({ where: { id: albumId } })).version
      return result
    })
    try { await service.index(albumId, id, jpeg) } finally { spy.mockRestore() }
    expect(await w.db.face.count({ where: { albumId } })).toBe(0)
    expect((await w.db.photo.findUniqueOrThrow({ where: { id } })).faceHidden).toBe(true)
    expect.soft((await w.db.album.findUniqueOrThrow({ where: { id: albumId } })).version).toBe(before + 1)
    expect((await w.db.export.findUniqueOrThrow({ where: { id: e.id } })).status).toBe('EXPIRED')
    expect(await storage.list('originals', `a/${albumId}/f/`)).toEqual([])
  })
  test('cleanup removes the entire prefix even with search on', async () => {
    const { s, albumId, storage, jpeg, service } = await indexed()
    const face = await w.db.face.findFirstOrThrow({ where: { albumId } })
    await storage.put('originals', face.cropKey, jpeg, 'image/jpeg')
    await w.db.album.update({ where: { id: albumId }, data: { faceCleanup: true } })
    await service.retryCleanup(s.id)
    expect(await storage.list('originals', `a/${albumId}/f/`)).toEqual([])
    expect(await w.db.face.count({ where: { albumId } })).toBeGreaterThan(0)
  })
  test('a new erasure during storage cleanup stays pending if its own sweep fails', async () => {
    const { s, albumId, storage, jpeg, service, base } = await indexed()
    const prefix = `a/${albumId}/f/`
    await w.db.album.update({ where: { id: albumId }, data: { faceCleanup: true, faceSearchMode: 'off' } })
    const remove = storage.removePrefix.bind(storage)
    const spy = vi.spyOn(storage, 'removePrefix').mockImplementationOnce(async (bucket, path) => {
      const keys = await remove(bucket, path)
      await storage.put('originals', prefix + 'old.jpg', jpeg, 'image/jpeg')
      expect((await s.put(`${base}/faces`, { enabled: false })).status).toBe(200)
      return keys
    }).mockRejectedValueOnce(new Error('temporary'))
    try { await service.retryCleanup(s.id) } finally { spy.mockRestore() }
    expect(await storage.list('originals', prefix)).toEqual([prefix + 'old.jpg'])
    expect((await w.db.album.findUniqueOrThrow({ where: { id: albumId } })).faceCleanup).toBe(true)
    await service.retryCleanup(s.id)
    expect(await storage.list('originals', prefix)).toEqual([])
  })
  test.each(['country', 'hide', 'disable'] as const)('index rechecks %s after detection and retries crop removal', async (action) => {
    const { s, a, g, base, albumId, id, jpeg, service, storage } = await indexed()
    const detect = detector.detectFaces
    const result = await detect(jpeg, { crops: false })
    await storage.put('originals', `a/${albumId}/f/${id}/old.jpg`, jpeg, 'image/jpeg')
    let release!: () => void, signal!: () => void
    const wait = new Promise<void>((resolve) => { release = resolve }), started = new Promise<void>((resolve) => { signal = resolve })
    vi.spyOn(detector, 'detectFaces').mockImplementationOnce(async () => { signal(); await wait; return result })
    const pending = service.index(albumId, id, jpeg)
    await started
    const change = () => action === 'country' ? s.put('/auth/me', { country: 'PL' }) : action === 'disable' ? s.put(`${base}/faces`, { enabled: false }) : search(g, a.token, 'hide')
    try {
      vi.spyOn(storage, 'remove').mockRejectedValueOnce(new Error('temporary'))
      const warn = vi.spyOn(log, 'warn')
      expect((await change()).status).toBe(200)
      expect(warn).toHaveBeenCalled()
      expect((await w.db.album.findUniqueOrThrow({ where: { id: albumId } })).faceCleanup).toBe(true)
      expect(await w.db.face.count({ where: { albumId } })).toBe(0)
      await service.retryCleanup(s.id)
      expect(await storage.list('originals', `a/${albumId}/f/`)).toEqual([])
      expect((await w.db.album.findUniqueOrThrow({ where: { id: albumId } })).faceCleanup).toBe(false)
      expect((await change()).status).toBe(200)
      if (action === 'country') {
        expect((await s.get(base)).body.faceSearchMode).toBe('off')
        // An album with its switch still on must also pass the owner check at write time.
        await w.db.album.update({ where: { id: albumId }, data: { faceSearchMode: 'A' } })
      }
    } finally { release(); vi.restoreAllMocks(); await pending }
    expect(await w.db.face.count({ where: { albumId } })).toBe(0)
    expect(await storage.list('originals', `a/${albumId}/f/`)).toEqual([])
    if (action === 'country') {
      const spy = vi.spyOn(detector, 'detectFaces')
      try { await service.index(albumId, id, jpeg); expect(spy).not.toHaveBeenCalled() } finally { spy.mockRestore() }
      await change()
      expect((await s.get(base)).body.faceSearchMode).toBe('A')
      expect((await s.put(`${base}/faces`, { enabled: false })).status).toBe(200)
    } else if (action === 'hide') {
      expect(await w.db.faceStop.count({ where: { albumId } })).toBe(1)
      expect(await w.db.photo.findUnique({ where: { id } })).toMatchObject({ faceHidden: true })
    }
  })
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
    expect(await w.db.face.count({ where: { albumId: a.id, photoId: { in: [...mine, late] } } })).toBe(0)
    expect(await w.db.face.count({ where: { albumId: a.id, photoId: { in: others } } })).toBeGreaterThan(0)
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
    const zip = (await g.post(`${base}/exports`, { scope: 'ALL' })).body.token
    await until(async () => (await g.get(`/exports/${zip}`)).body.status === 'READY')
    for (const x of [g, g2, await guest(a.token)]) expect((await x.post(`${base}/reports`, { target: 'PHOTO', targetId: photoId, reason: 'ME' })).status).toBe(201)
    expect((await g.get(`${base}/photos/${photoId}`)).status).toBe(404)
    expect((await g.get(`/exports/${zip}`)).body).toMatchObject({ status: 'EXPIRED', parts: [] })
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
    expect(await st.list('originals', `a/${a.id}/f/`)).toEqual([])
    const face = await w.db.face.findFirstOrThrow({ where: { albumId: a.id, photoId } })
    await st.put('originals', face.cropKey, await jpeg(), 'image/jpeg')
    expect(await st.list('originals', `a/${a.id}/`)).toHaveLength(3)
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
