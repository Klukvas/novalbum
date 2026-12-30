import { Injectable } from '@nestjs/common'
import type { Album, Photo } from '@prisma/client'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdtemp, open, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'
import sharp from 'sharp'
import { rgbaToThumbHash } from 'thumbhash'
import type { Locale } from '@app/shared'
import { randomToken } from '../core/crypto'
import { Db } from '../core/db'
import { env } from '../core/env'
import { Queues, type ImageJob } from '../core/queues'
import { originalKey, Storage } from '../core/storage'
import { FacesService } from '../faces/faces.service'
import { Notifier, wants } from '../notify/notifier'
import { albumTitle, AlbumService, mediaPath } from '../studio/album.service'
import { ProfileService } from '../studio/profile.service'
import { cleanMetadata, heifPreview, metadataClean, Unprocessable } from './metadata'

const run = promisify(execFile)
/** Widths by long edge. Keep in sync with `imageUrl` in the web app. */
export const SIZES = { t: 480, m: 720, g: 1080, l: 2400 } as const
sharp.concurrency(1) // parallelism comes from the job pool
sharp.cache(false)

/** File type from magic bytes, never from the name. */
export function sniff(b: Buffer): 'jpeg' | 'png' | 'webp' | 'heif' | 'video' | null {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg'
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png'
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'webp'
  if (b.toString('latin1', 4, 8) === 'ftyp') { const brand = b.toString('latin1', 8, 12); if (/^(heic|heix|hevc|hevx|heim|heis|mif1|msf1)$/.test(brand)) return 'heif'; if (/^(isom|iso[2-9]|mp4[12]|qt {2}|M4V |avc1|MSNV|3gp|dash)/.test(brand) || brand.startsWith('mp4')) return 'video' }
  if (['moov', 'mdat', 'wide', 'free'].includes(b.toString('latin1', 4, 8))) return 'video'
  return null
}
export async function header(file: string) { const h = await open(file); try { const b = Buffer.alloc(16); await h.read(b, 0, 16, 0); return b } finally { await h.close() } }
export { Unprocessable }

// ExifTool passes unknown PNG and RIFF chunks through, even with -all=.
// Keep image structure and the metadata blocks that ExifTool will process.
const pngChunks = new Set('IHDR PLTE IDAT IEND tRNS cHRM gAMA iCCP sBIT sRGB cICP mDCV cLLI bKGD pHYs tIME hIST sPLT acTL fcTL fdAT eXIf iTXt tEXt zTXt'.split(' '))
const webpChunks = new Set(['VP8 ', 'VP8L', 'VP8X', 'ALPH', 'ANIM', 'ANMF', 'ICCP', 'EXIF', 'XMP '])
// Skip length-delimited segments (including thumbnails) and stuffed scan bytes.
// A progressive JPEG may have several scans before the primary EOI.
function jpegEnd(data: Buffer, indexes: number[], segments?: Buffer[]) {
  for (let pos = 2; pos < data.length;) {
    const marker = data.indexOf(0xff, pos)
    if (marker < 0) break
    pos = marker + 1
    while (data[pos] === 0xff) pos++
    const code = data[pos++]
    if (code === 0xd9) return pos
    if (!code || code === 1 || (code >= 0xd0 && code <= 0xd7)) continue
    if (pos + 2 > data.length || data.readUInt16BE(pos) < 2) break
    if (segments && ((code >= 0xe0 && code <= 0xef) || code === 0xfe)) segments.push(data.subarray(pos - 1, pos + data.readUInt16BE(pos)))
    if (code === 0xe2 && data.toString('latin1', pos + 2, pos + 6) === 'MPF\0') indexes.push(marker, pos + data.readUInt16BE(pos))
    pos += data.readUInt16BE(pos)
  }
  throw new Unprocessable('broken_file')
}

// Motion photos may have a vendor header before the movie. Inspect the payload
// separately because the outer container need not advertise the attachment.
async function keepTrailer(file: string, tail: Buffer) {
  const extra = file + '.attachment', soi = Buffer.from([0xff, 0xd8, 0xff])
  while (tail.length) {
    const movie = tail.indexOf('ftyp'), image = tail.indexOf(soi)
    const video = movie >= 4 && (image < 0 || movie < image)
    if (!video && image < 0) break
    const payload = tail.subarray(video ? movie - 4 : image)
    const end = video ? payload.length : jpegEnd(payload, [])
    try {
      await writeFile(extra, payload.subarray(0, end))
      if (!await metadataClean(extra)) return false
    } finally { await rm(extra, { force: true }) }
    tail = payload.subarray(end)
  }
  return true
}

// MP entries point from the TIFF header to each additional image. Rebase
// them when editing the primary image changes the length of its metadata.
async function restoreMpf(file: string, index: Buffer, tail: Buffer, distance: number) {
  const primary = await readFile(file), tiff = index.subarray(8)
  const le = tiff.toString('ascii', 0, 2) === 'II'
  const read = (p: number) => le ? tiff.readUInt32LE(p) : tiff.readUInt32BE(p)
  const write = (p: number, n: number) => le ? tiff.writeUInt32LE(n, p) : tiff.writeUInt32BE(n, p)
  const size = primary.length + index.length
  try {
    const ifd = read(4), count = le ? tiff.readUInt16LE(ifd) : tiff.readUInt16BE(ifd)
    for (let i = ifd + 2; i < ifd + 2 + count * 12; i += 12) {
      if ((le ? tiff.readUInt16LE(i) : tiff.readUInt16BE(i)) !== 0xb002) continue
      const start = read(i + 8), end = start + read(i + 4)
      write(start + 4, size)
      for (let p = start + 24; p < end; p += 16) write(p, read(p) + size - 10 - distance)
      await writeFile(file, Buffer.concat([primary.subarray(0, 2), index, primary.subarray(2), tail]))
      if (await metadataClean(file)) return
      break
    }
  } catch (e) { if (!(e instanceof RangeError)) throw e }
  throw new Unprocessable('broken_file')
}

// Item offsets in HEIF must stay fixed. Keep the JPEG markers and lengths,
// zero each removed payload and put back the fields that still fit its slot.
function patchPreview(item: Buffer, cleaned: Buffer) {
  const slots: Buffer[] = [], kept: Buffer[] = []
  const end = jpegEnd(item, [], slots)
  jpegEnd(cleaned, [], kept)
  for (const slot of slots) {
    const match = kept.findIndex((b) => b.equals(slot) || (b[0] === slot[0] && b.length <= slot.length &&
      b.subarray(3, 8).equals(slot.subarray(3, 8))))
    slot.fill(0, 3)
    if (match >= 0) kept.splice(match, 1)[0]!.copy(slot, 3, 3)
  }
  item.fill(0, end)
}

async function cleanPreviews(file: string, data: Buffer, guest: boolean) {
  const { stdout } = await run('exiftool', ['-j', '-b', '-a', '-G0:4:5', '-PreviewImage', '-ThumbnailImage', '-OtherImage', file],
    { timeout: 120_000, maxBuffer: data.length * 2 + 65536 })
  const temp = file + '.preview.jpg'
  let changed = false
  try {
    for (const [key, value] of Object.entries<string>(JSON.parse(stdout)[0])) {
      if (!heifPreview.test(key) || !value.startsWith('base64:')) continue
      const item = Buffer.from(value.slice(7), 'base64')
      if (sniff(item) !== 'jpeg') continue
      await writeFile(temp, item)
      const result = await cleanMetadata(temp, { source: guest ? 'GUEST' : 'PHOTOGRAPHER', kind: 'PHOTO' }, false)
      if (!result.changed) continue
      const pos = data.indexOf(item)
      if (pos < 0) throw new Unprocessable('broken_file')
      patchPreview(item, await readFile(temp))
      await writeFile(temp, item)
      if (!await metadataClean(temp, guest, true)) throw new Unprocessable('broken_file')
      if (item.equals(data.subarray(pos, pos + item.length))) continue
      item.copy(data, pos)
      changed = true
    }
  } finally { await rm(temp, { force: true }) }
  return changed
}

function imageChunks(data: Buffer, guest: boolean) {
  const type = sniff(data)
  const indexes: number[] = []
  let end = 0
  if (type === 'jpeg') end = jpegEnd(data, indexes)
  if (type === 'heif') {
    // HEIF has no end marker. Stop at an appended movie or non-box data.
    let meta = false
    for (let p = 0; p + 8 <= data.length;) {
      const name = data.toString('latin1', p + 4, p + 8)
      if (p && name === 'ftyp') break
      let size = data.readUInt32BE(p) || data.length - p
      if (size === 1 && p + 16 <= data.length) size = Number(data.readBigUInt64BE(p + 8))
      if (size < 8 || p + size > data.length) break
      p += size
      if (name === 'meta') meta = true
      if (name === 'meta' || name === 'mdat' || name === 'moov') end = p
    }
    if (!meta) throw new Unprocessable('broken_file')
  }
  const png = type === 'png', limit = type === 'webp' ? data.readUInt32LE(4) + 8 : data.length
  if (png || type === 'webp') end = png ? 8 : 12
  let pos = end
  for (; (png || type === 'webp') && pos < limit;) {
    if (pos + 8 > data.length) throw new Unprocessable('broken_file')
    const name = data.toString('latin1', pos + (png ? 4 : 0), pos + (png ? 8 : 4))
    const size = png ? data.readUInt32BE(pos) : data.readUInt32LE(pos + 4)
    const next = pos + size + (png ? 12 : 8 + size % 2)
    if (next > limit || next > data.length) throw new Unprocessable('broken_file')
    if (!guest || (png ? pngChunks : webpChunks).has(name)) {
      if (pos !== end) data.copy(data, end, pos, next)
      end += next - pos
    }
    pos = next
    if (png && name === 'IEND') break
  }
  return { type, indexes, end, pos, tail: data.subarray(pos) }
}

export function imageTrailer(data: Buffer) { return imageChunks(data, false).tail }

async function filterChunks(file: string, guest: boolean) {
  const data = await readFile(file), chunks = imageChunks(data, guest)
  const { type, indexes, pos, tail } = chunks
  let end = chunks.end
  const patched = type === 'heif' && await cleanPreviews(file, data, guest)
  if (patched && !guest) await writeFile(file, data)
  let restore
  if (!guest && (!tail.length || await keepTrailer(file, tail))) {
    if (!tail.length || indexes.length !== 2 || await metadataClean(file)) return patched
    const index = Buffer.from(data.subarray(indexes[0], indexes[1]))
    restore = () => restoreMpf(file, index, tail, pos - indexes[0]! - 8)
  }
  if (!patched && end === data.length && !indexes.length) return false
  for (let i = indexes.length - 2; i >= 0; i -= 2) {
    data.copy(data, indexes[i]!, indexes[i + 1]!, end)
    end -= indexes[i + 1]! - indexes[i]!
  }
  if (type === 'webp') data.writeUInt32LE(end - 8, 4)
  await writeFile(file, data.subarray(0, end))
  return restore ?? true
}

export async function cleanOriginal(file: string, photo: Pick<Photo, 'kind' | 'source'>, keepGps: boolean) {
  const filtered = photo.kind === 'PHOTO' && (photo.source === 'GUEST' || !keepGps) && await filterChunks(file, photo.source === 'GUEST')
  const { date, changed } = await cleanMetadata(file, photo, keepGps)
  if (typeof filtered === 'function') await filtered()
  return { date, changed: !!filtered || changed }
}

/** Camera clocks have no reliable zone, so wall time is stored as if it were UTC and shown the same way. */
export function cameraTime(v: unknown, milliseconds = false): Date | null {
  const m = typeof v === 'string' ? /^(\d{4})[:-](\d\d)[:-](\d\d)[ T](\d\d):(\d\d):(\d\d)(?:\.(\d{1,3}))?/.exec(v) : null
  if (!m) return null
  const d = new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +m[6]!, milliseconds ? Number(m[7]?.padEnd(3, '0') ?? 0) : 0))
  return Number.isNaN(d.getTime()) || d.getUTCFullYear() < 1995 || d.getTime() > Date.now() + 2 * 86_400_000 ? null : d
}
const xml = (s: string) => s.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`)
const watermark = (text: string, w: number, h: number) => { const s = Math.round(Math.min(w, h) * 0.034); return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><text x="${w - s}" y="${h - s}" text-anchor="end" font-family="DejaVu Serif, serif" font-size="${s}" fill="#fff" fill-opacity=".78" stroke="#000" stroke-opacity=".22" stroke-width="${s / 26}" paint-order="stroke">${xml(text)}</text></svg>`) }

@Injectable()
export class ImageProcessor {
  constructor(private readonly db: Db, private readonly storage: Storage, private readonly queues: Queues, private readonly faces: FacesService, private readonly notifier: Notifier, private readonly albums: AlbumService, private readonly profiles: ProfileService) {}

  async run(kind: ImageJob, photoId: string) {
    const photo = await this.db.photo.findUnique({ where: { id: photoId }, include: { album: true } })
    if (!photo || photo.album.deletedAt || photo.archivedAt) return
    if (kind === 'thumb' && photo.status !== 'PROCESSING') return
    if (kind === 'faces' && (photo.facesDone || !await this.faces.active(photo.albumId))) return
    const dir = await mkdtemp(join(tmpdir(), 'img-'))
    try {
      const file = join(dir, 'in')
      const source = await this.storage.download('originals', originalKey(photo.albumId, photo.id), file)
      if (kind === 'thumb') await this.thumb(photo, photo.album, file, dir, source)
      else {
        const input = await this.decodable(file, dir)
        if (kind === 'large') await this.large(photo, photo.album, input, photo.secret)
        else if (kind === 'faces') await this.faces.index(photo.albumId, photo.id, await this.open(input).resize(1600, 1600, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 90 }).toBuffer())
        else await this.rerender(photo, photo.album, input)
      }
    } finally { await rm(dir, { recursive: true, force: true }); await this.albums.sweepAfterJob(photo) }
    if (kind === 'large' || kind === 'rerender') await this.profiles.refresh(photo.id)
  }
  /** libvips cannot open HEVC images, libheif can. Rotation is applied during conversion. */
  private async decodable(file: string, dir: string): Promise<{ file: string; rotated: boolean }> {
    const type = sniff(await header(file))
    if (!type || type === 'video') throw new Unprocessable('unsupported_type')
    if (type !== 'heif') return { file, rotated: false }
    const out = join(dir, 'heic.jpg')
    try { await run('heif-convert', ['-q', '95', file, out], { timeout: 60_000 }) } catch { throw new Unprocessable('broken_file') }
    return { file: (await stat(out).then(() => out).catch(() => join(dir, 'heic-1.jpg'))), rotated: true }
  }
  private open(input: { file: string; rotated: boolean }) { const s = sharp(input.file, { failOn: 'error', limitInputPixels: 300_000_000 }); return input.rotated ? s : s.rotate() }

  private async render(album: Album, photo: Photo, input: { file: string; rotated: boolean }, sizes: (keyof typeof SIZES)[], secret: string) {
    const top = Math.max(...sizes.map((s) => SIZES[s])), prefix = mediaPath(album, { secret })
    // One decode at the largest size (JPEG shrink-on-load), the rest is derived from memory.
    const { data, info } = await this.open(input).resize(top, top, { fit: 'inside', withoutEnlargement: true }).toColourspace('srgb').flatten({ background: '#fff' }).raw().toBuffer({ resolveWithObject: true })
    const raw = { width: info.width, height: info.height, channels: info.channels }
    const mark = album.watermark && photo.source === 'PHOTOGRAPHER' ? (await this.db.brand.findUniqueOrThrow({ where: { photographerId: album.photographerId } })).studioName : null
    for (const s of sizes) {
      let base = sharp(data, { raw }).resize(SIZES[s], SIZES[s], { fit: 'inside', withoutEnlargement: true })
      if (mark && s !== 't') { const r = await base.toBuffer({ resolveWithObject: true }); base = sharp(r.data, { raw: { width: r.info.width, height: r.info.height, channels: r.info.channels } }).composite([{ input: watermark(mark, r.info.width, r.info.height) }]) }
      // JPEG is the fallback for old browsers and link previews; the in-between size does not need one.
      const [webp, jpg] = await Promise.all([base.clone().webp({ quality: s === 't' ? 72 : 78, effort: s === 'l' ? 2 : 3 }).toBuffer(), s === 'm' ? null : base.clone().jpeg({ quality: s === 'l' ? 86 : 78, progressive: s === 'l' }).toBuffer()])
      await Promise.all([this.storage.put('media', `${prefix}/${s}.webp`, webp, 'image/webp'), jpg && this.storage.put('media', `${prefix}/${s}.jpg`, jpg, 'image/jpeg')])
    }
    return { data, raw }
  }
  /** Everything the gallery grid needs, in one pass. */
  async preview(album: Album, photo: Photo, input: { file: string; rotated: boolean }) {
    const { data, raw } = await this.render(album, photo, input, ['g', 'm', 't'], photo.secret)
    const small = await sharp(data, { raw }).resize(96, 96, { fit: 'inside' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    return { width: raw.width, height: raw.height, thumbhash: Buffer.from(rgbaToThumbHash(small.info.width, small.info.height, small.data)).toString('base64') }
  }

  private async thumb(photo: Photo, album: Album, file: string, dir: string, source?: string) {
    const sha = createHash('sha256')
    await pipeline(createReadStream(file), sha)
    if (sha.digest('hex') !== photo.sha256 && source !== photo.sha256) throw new Unprocessable('broken_file')
    const input = await this.decodable(file, dir)
    const takenAt = cameraTime(await this.scrub(photo, album, file), photo.source === 'GUEST') ?? photo.takenAt
    let meta: Awaited<ReturnType<ImageProcessor['preview']>>
    try { meta = await this.preview(album, photo, input) } catch (e) { if (/unsupported|corrupt|premature|Invalid|bad|VipsJpeg|pngload|webp/i.test(String(e))) throw new Unprocessable('broken_file'); throw e }
    await this.ready(photo, album, { ...meta, takenAt })
    await this.queues.image('large', photo.id)
    if (album.faceSearchMode === 'A' && await this.faces.active(album.id)) await this.queues.image('faces', photo.id)
  }
  async scrub(photo: Photo, album: Album, file: string) {
    const { date, changed } = await cleanOriginal(file, photo, album.keepGps)
    if (changed) await this.storage.put('originals', originalKey(album.id, photo.id), createReadStream(file), photo.mime, photo.kind === 'PHOTO' ? photo.sha256 : undefined)
    return date
  }
  async ready(photo: Photo, album: Album, data: { width: number; height: number; thumbhash: string; takenAt: Date | null; durationMs?: number; hls?: boolean }) {
    const flipped = await this.db.photo.updateMany({ where: { id: photo.id, status: 'PROCESSING' }, data: { ...data, sortAt: data.takenAt ?? photo.sortAt, status: 'READY', readyAt: new Date() } })
    if (!flipped.count) return
    await this.db.album.update({ where: { id: album.id }, data: { version: { increment: 1 } } })
    if (photo.source !== 'GUEST') return
    const owner = await this.db.photographer.findUniqueOrThrow({ where: { id: album.photographerId } }), locale = owner.locale as Locale
    const others = await this.db.photo.count({ where: { albumId: album.id, source: 'GUEST', readyAt: { lt: new Date(Date.now() - 3_600_000) } } })
    if (!others && wants(owner.notify, 'firstUpload')) await this.notifier.send({ kind: 'firstUpload', to: owner.email, locale, data: { album: albumTitle(album, locale), url: `${env.APP_URL}/${locale}/studio/albums/${album.id}?tab=guests` } }, `first-${album.id}`)
  }
  private async large(photo: Photo, album: Album, input: { file: string; rotated: boolean }, secret: string) {
    if (photo.hasLarge) return
    await this.render(album, photo, input, ['l'], secret)
    await this.db.photo.update({ where: { id: photo.id }, data: { hasLarge: true } })
  }
  /** Previews are cached forever, so changed pixels get a new path. */
  private async rerender(photo: Photo, album: Album, input: { file: string; rotated: boolean }) {
    const secret = randomToken(12)
    await this.render(album, photo, input, ['l', 'g', 'm', 't'], secret)
    await this.db.$transaction([this.db.photo.update({ where: { id: photo.id }, data: { secret, hasLarge: true } }), this.db.album.update({ where: { id: album.id }, data: { version: { increment: 1 } } })])
    await this.albums.dropPreviews(mediaPath(album, photo))
  }
  async fail(photoId: string, reason: string) {
    const r = await this.db.photo.updateMany({ where: { id: photoId, status: 'PROCESSING' }, data: { status: 'FAILED', error: reason } })
    if (r.count) { const p = await this.db.photo.findUniqueOrThrow({ where: { id: photoId } }); await this.db.album.update({ where: { id: p.albumId }, data: { version: { increment: 1 } } }) }
  }
}
