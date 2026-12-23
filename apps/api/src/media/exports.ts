import { Body, Controller, Get, HttpCode, Injectable, Param, Post, Req, UseGuards } from '@nestjs/common'
import type { Album, Prisma } from '@prisma/client'
import archiver from 'archiver'
import { PassThrough } from 'node:stream'
import { limits } from '@app/config'
import { exportInput, type Locale } from '@app/shared'
import { hash, randomToken } from '../core/crypto'
import { Db } from '../core/db'
import { env } from '../core/env'
import { badRequest, forbidden, notFound, parse } from '../core/errors'
import { AlbumGuard, AlbumParam, AppRequest, StudioGuard } from '../core/http'
import { Queues } from '../core/queues'
import { RedisService } from '../core/redis'
import { originalKey, Storage } from '../core/storage'
import { Notifier } from '../notify/notifier'
import { albumTitle, mediaPath } from '../studio/album.service'

interface Part { key: string; bytes: number; files: number }

/** Greedy split that keeps order. One file larger than the limit gets its own part. */
export function splitParts<T extends { bytes: number }>(items: T[], max: number): T[][] {
  const out: T[][] = []
  let size = 0
  for (const i of items) { if (!out.length || (size + i.bytes > max && size > 0)) { out.push([]); size = 0 } out[out.length - 1]!.push(i); size += i.bytes }
  return out
}
/** IMG_1.jpg, IMG_1 (2).jpg: names inside an archive never collide, case-insensitively. */
export function uniqueNames(names: string[]) {
  const seen = new Set<string>()
  return names.map((n) => { const dot = n.lastIndexOf('.'), stem = dot > 0 ? n.slice(0, dot) : n, ext = dot > 0 ? n.slice(dot) : ''; let c = n, i = 2; while (seen.has(c.toLowerCase())) c = `${stem} (${i++})${ext}`; seen.add(c.toLowerCase()); return c })
}

@Injectable()
export class ExportService {
  constructor(private readonly db: Db, private readonly storage: Storage, private readonly queues: Queues, private readonly notifier: Notifier) {}

  async request(a: Album, where: Prisma.PhotoWhereInput, opts: { original: boolean; email?: string | null; locale: string }) {
    const photos = await this.db.photo.findMany({ where: { albumId: a.id, status: 'READY', ...where }, select: { id: true }, orderBy: [{ sortAt: 'asc' }, { id: 'asc' }] })
    if (!photos.length) throw badRequest('nothing_to_download')
    const photoIds = photos.map((p) => p.id)
    // The same request while an archive is fresh returns that archive instead of building it again.
    const same = (await this.db.export.findMany({ where: { albumId: a.id, original: opts.original, email: opts.email ?? null, status: { in: ['QUEUED', 'RUNNING', 'READY'] }, expiresAt: { gt: new Date(Date.now() + 86_400_000) } }, orderBy: { createdAt: 'desc' }, take: 20 })).find((e) => hash(e.photoIds.join()) === hash(photoIds.join()))
    if (same) return { token: same.token }
    const e = await this.db.export.create({ data: { token: randomToken(24), albumId: a.id, photoIds, original: opts.original, email: opts.email, locale: opts.locale, expiresAt: new Date(Date.now() + limits.exportDays * 86_400_000) } })
    await this.queues.export(e.id)
    return { token: e.token }
  }

  /** Streams storage → zip → storage. Nothing touches the disk and memory stays flat. */
  async build(id: string) {
    const e = await this.db.export.findUnique({ where: { id }, include: { album: true } })
    if (!e || e.status === 'READY' || e.status === 'EXPIRED' || e.album.deletedAt) return
    await this.db.export.update({ where: { id }, data: { status: 'RUNNING', done: 0 } })
    const rows = await this.db.photo.findMany({ where: { id: { in: e.photoIds }, status: 'READY', visibility: { not: 'QUARANTINED' } }, orderBy: [{ sortAt: 'asc' }, { id: 'asc' }] })
    const names = uniqueNames(rows.map((p) => { const orig = e.original && !p.archivedAt; return orig ? p.filename : p.filename.replace(/\.[^.]+$/, '') + (p.kind === 'VIDEO' ? '.mp4' : '.jpg') }))
    const files = await Promise.all(rows.map(async (p, i) => {
      const orig = e.original && !p.archivedAt
      const key = orig ? originalKey(e.albumId, p.id) : `${mediaPath(e.album, p)}/${p.kind === 'VIDEO' ? 'v.mp4' : p.hasLarge ? 'l.jpg' : 'g.jpg'}`
      return { bucket: orig ? ('originals' as const) : ('media' as const), key, name: names[i]!, date: p.takenAt ?? p.createdAt, bytes: orig ? Number(p.bytes) : (await this.storage.size('media', key)) ?? 0 }
    }))
    const parts: Part[] = []
    let done = 0
    for (const [n, group] of splitParts(files, limits.exportPartBytes).entries()) {
      const key = `a/${e.albumId}/z/${e.token}/${n + 1}.zip`
      // Photos are already compressed: store only.
      const zip = archiver('zip', { store: true }), out = new PassThrough({ highWaterMark: 1 << 20 })
      let bytes = 0
      out.on('data', (c: Buffer) => { bytes += c.length })
      zip.on('error', (err) => out.destroy(err))
      zip.pipe(out)
      const upload = this.storage.put('originals', key, out, 'application/zip')
      upload.catch(() => zip.abort())
      for (const f of group) {
        const body = await this.storage.stream(f.bucket, f.key)
        await new Promise<void>((resolve, reject) => { body.on('error', reject); zip.once('entry', () => resolve()); zip.once('error', reject); zip.append(body, { name: f.name, date: f.date }) })
        if (++done % 20 === 0) await this.db.export.update({ where: { id }, data: { done } })
      }
      await zip.finalize()
      await upload
      parts.push({ key, bytes, files: group.length })
    }
    // The album may have been deleted while the archive was being written.
    if (!(await this.db.export.count({ where: { id, album: { deletedAt: null } } }))) { await this.storage.removePrefix('originals', `a/${e.albumId}/z/${e.token}/`); return }
    await this.db.export.update({ where: { id }, data: { status: 'READY', done, parts: parts as unknown as Prisma.InputJsonValue } })
    if (e.email) await this.notifier.send({ kind: 'export', to: e.email, locale: e.locale as Locale, photographerId: e.album.photographerId, data: { album: albumTitle(e.album, e.locale), count: done, date: e.expiresAt.toLocaleDateString(e.locale), url: `${env.APP_URL}/download/${e.token}` } }, `export-${e.id}`)
  }
}

@Controller('api')
export class ExportsController {
  constructor(private readonly db: Db, private readonly exports: ExportService, private readonly storage: Storage, private readonly redis: RedisService) {}

  @Post('g/:token/exports') @HttpCode(200) @UseGuards(AlbumGuard)
  async guest(@AlbumParam() a: Album, @Body() body: unknown, @Req() req: AppRequest) {
    const v = parse(exportInput, body), g = req.guest
    if (a.download === 'OFF') throw forbidden('download_off')
    await this.redis.limit('zip', [`${a.id}:${g?.id ?? req.ip}`], 6, 3600)
    const where: Prisma.PhotoWhereInput = { visibility: 'VISIBLE', faceHidden: false }
    if (a.downloadScope === 'GUESTS') where.source = 'GUEST'
    if (v.scope === 'PHOTOGRAPHER') { if (a.downloadScope === 'GUESTS') throw forbidden('download_off'); where.source = 'PHOTOGRAPHER' }
    if (v.scope === 'GUESTS') where.source = 'GUEST'
    if (v.scope === 'SELECTED') where.id = { in: v.ids ?? [] }
    if (v.scope === 'MINE') { if (!g) throw forbidden(); where.matches = { some: { guestId: g.id } } }
    return this.exports.request(a, where, { original: a.download === 'ORIGINAL' && !a.watermark, email: v.email, locale: a.locale })
  }
  @Post('studio/albums/:albumId/exports') @HttpCode(200) @UseGuards(StudioGuard)
  async studio(@AlbumParam() a: Album, @Body() body: unknown, @Req() req: AppRequest) {
    const v = parse(exportInput, body)
    await this.redis.limit('zip', [req.me!.id], 20, 3600)
    const where: Prisma.PhotoWhereInput = { visibility: { not: 'QUARANTINED' } }
    if (v.scope === 'PHOTOGRAPHER') where.source = 'PHOTOGRAPHER'
    if (v.scope === 'GUESTS') where.source = 'GUEST'
    if (v.scope === 'SELECTED') where.id = { in: v.ids ?? [] }
    return this.exports.request(a, where, { original: true, email: v.email ?? req.me!.email, locale: req.me!.locale })
  }
  @Get('exports/:token')
  async status(@Param('token') token: string) {
    const e = await this.db.export.findUnique({ where: { token }, include: { album: true } })
    if (!e || e.album.deletedAt) throw notFound()
    const expired = e.expiresAt < new Date() || e.status === 'EXPIRED'
    const parts = e.parts as unknown as Part[], stem = albumTitle(e.album, e.locale)
    return {
      status: expired ? 'EXPIRED' : e.status, total: e.photoIds.length, done: e.done, expiresAt: e.expiresAt, title: stem, locale: e.locale, album: e.album.token,
      parts: expired || e.status !== 'READY' ? [] : await Promise.all(parts.map(async (p, i) => ({ bytes: p.bytes, files: p.files, url: await this.storage.presignGet(p.key, parts.length > 1 ? `${stem} ${i + 1}-${parts.length}.zip` : `${stem}.zip`, 'originals', 6 * 3600) }))),
    }
  }
}
