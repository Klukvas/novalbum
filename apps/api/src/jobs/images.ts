import { Injectable } from '@nestjs/common'
import type { Album, Photo } from '@prisma/client'
import exifr from 'exifr'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdtemp, open, rm, stat } from 'node:fs/promises'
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
import { originalKey, purgeCdn, Storage } from '../core/storage'
import { FacesService } from '../faces/faces.service'
import { Notifier, wants } from '../notify/notifier'
import { albumTitle, AlbumService, mediaPath } from '../studio/album.service'
import { ProfileService } from '../studio/profile.service'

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
export class Unprocessable extends Error {}

/** Camera clocks have no reliable zone, so wall time is stored as if it were UTC and shown the same way. */
export function cameraTime(v: unknown): Date | null {
  const m = typeof v === 'string' ? /^(\d{4})[:-](\d\d)[:-](\d\d)[ T](\d\d):(\d\d):(\d\d)/.exec(v) : null
  if (!m) return null
  const d = new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +m[6]!))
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
    if (kind === 'faces' && (photo.album.faceSearchMode !== 'A' || photo.facesDone)) return
    const dir = await mkdtemp(join(tmpdir(), 'img-'))
    try {
      const file = join(dir, 'in')
      await this.storage.download('originals', originalKey(photo.albumId, photo.id), file)
      if (kind === 'thumb') await this.thumb(photo, photo.album, file, dir)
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

  private async thumb(photo: Photo, album: Album, file: string, dir: string) {
    const sha = createHash('sha256')
    await pipeline(createReadStream(file), sha)
    if (sha.digest('hex') !== photo.sha256) throw new Unprocessable('broken_file')
    const input = await this.decodable(file, dir)
    const exif = (await exifr.parse(file, { pick: ['DateTimeOriginal', 'CreateDate', 'BodySerialNumber', 'SerialNumber', 'LensSerialNumber', 'GPSLatitude', 'GPSLongitude'], reviveValues: false, gps: true }).catch(() => null)) as Record<string, unknown> | null
    let meta: Awaited<ReturnType<ImageProcessor['preview']>>
    try { meta = await this.preview(album, photo, input) } catch (e) { if (/unsupported|corrupt|premature|Invalid|bad|VipsJpeg|pngload|webp/i.test(String(e))) throw new Unprocessable('broken_file'); throw e }
    await this.scrub(photo, album, file, exif)
    const takenAt = cameraTime(exif?.DateTimeOriginal ?? exif?.CreateDate) ?? photo.takenAt
    await this.ready(photo, album, { ...meta, takenAt })
    await this.queues.image('large', photo.id)
    if (album.faceSearchMode === 'A') await this.queues.image('faces', photo.id)
  }
  /** Guests: location and serial numbers always go. Photographer: location goes unless the album keeps it. */
  async scrub(photo: Photo, album: Album, file: string, exif: Record<string, unknown> | null | 'always') {
    const guest = photo.source === 'GUEST'
    if (!guest && album.keepGps) return
    const has = exif === 'always' || (exif && ('GPSLatitude' in exif || 'latitude' in exif || (guest && ('SerialNumber' in exif || 'BodySerialNumber' in exif || 'LensSerialNumber' in exif))))
    if (!has && !(guest && sniff(await header(file)) === 'heif')) return
    // Phones write a video's place into several vendor tags, so for videos every user tag goes. Creation time is kept by the container.
    const tags = exif === 'always' ? ['-gps:all=', '-xmp:all=', '-Keys:all=', '-UserData:all=', '-ItemList:all=']
      : ['-gps:all=', '-xmp-exif:gps*=', ...(guest ? ['-SerialNumber=', '-InternalSerialNumber=', '-LensSerialNumber=', '-BodySerialNumber=', '-ExifIFD:SerialNumber=', '-CameraOwnerName=', '-OwnerName='] : [])]
    await run('exiftool', ['-q', '-q', '-m', '-overwrite_original', ...tags, file], { timeout: 120_000 })
    await this.storage.put('originals', originalKey(album.id, photo.id), createReadStream(file), photo.mime)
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
    await purgeCdn(await this.storage.removePrefix('media', mediaPath(album, photo) + '/'))
  }
  async fail(photoId: string, reason: string) {
    const r = await this.db.photo.updateMany({ where: { id: photoId, status: 'PROCESSING' }, data: { status: 'FAILED', error: reason } })
    if (r.count) { const p = await this.db.photo.findUniqueOrThrow({ where: { id: photoId } }); await this.db.album.update({ where: { id: p.albumId }, data: { version: { increment: 1 } } }) }
  }
}
