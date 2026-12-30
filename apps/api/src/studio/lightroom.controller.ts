import { Body, CanActivate, Controller, Delete, ExecutionContext, Get, HttpCode, Injectable, Param, Post, Query, Res, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common'
import { FileInterceptor } from '@nestjs/platform-express'
import type { Album, Photo, Photographer } from '@prisma/client'
import archiver from 'archiver'
import type { Response } from 'express'
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, readdirSync, readFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import sharp from 'sharp'
import { brand, limits } from '@app/config'
import { lightroomDelete, lightroomUpload, type Locale } from '@app/shared'
import { hash, randomToken } from '../core/crypto'
import { Db, isUnique } from '../core/db'
import { env } from '../core/env'
import { AppError, badRequest, notFound, parse, uuid } from '../core/errors'
import { AlbumParam, checkStudioWrite, Me, StudioGuard, type AppRequest } from '../core/http'
import { Queues } from '../core/queues'
import { Quota } from '../core/quota'
import { originalKey, Storage } from '../core/storage'
import { cleanOriginal, header, sniff, Unprocessable } from '../jobs/images'
import { UploadService } from '../media/upload.service'
import { albumTitle, AlbumService, mediaPath } from './album.service'
import { ModerationService } from './moderation.service'

const MAX_KEYS = 10
const PLUGIN = join(__dirname, '../../lightroom/plugin')
/** Titles that Lightroom reads from Info.lua, where the plug-in's own dictionary is not available yet. */
const menu: Record<Locale, string> = { uk: 'Показати вибір пари', pl: 'Pokaż wybór pary', en: 'Show the couple’s selection' }

/** The key opens these routes only: no billing, no account, no guests' data. */
@Injectable()
export class AppKeyGuard implements CanActivate {
  constructor(private readonly db: Db) {}
  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<AppRequest>(), token = /^Bearer (lr_[\w-]{20,80})$/.exec(req.headers.authorization ?? '')?.[1]
    const key = token && (await this.db.appKey.findUnique({ where: { tokenHash: hash(token) }, include: { photographer: true } }))
    if (!key) throw new AppError(401, 'key_unknown')
    req.me = key.photographer
    checkStudioWrite(req, req.me)
    if (!req.me.deletionStartedAt && (!key.usedAt || Date.now() - key.usedAt.getTime() > 3_600_000)) await this.db.appKey.updateMany({ where: { id: key.id }, data: { usedAt: new Date() } })
    if (req.params.albumId) {
      const album = await this.db.album.findFirst({ where: { id: uuid(String(req.params.albumId)), photographerId: req.me.id, deletedAt: null } })
      if (!album) throw new AppError(404, 'album_gone')
      req.album = album
    }
    return true
  }
}

/** Settings page: keys and the plug-in itself. */
@Controller('api/studio/lightroom')
@UseGuards(StudioGuard)
export class LightroomKeysController {
  constructor(private readonly db: Db) {}
  @Get() list(@Me() me: Photographer) { return this.db.appKey.findMany({ where: { photographerId: me.id }, orderBy: { createdAt: 'asc' }, select: { id: true, createdAt: true, usedAt: true } }) }
  /** The key is shown once, only its hash is stored. */
  @Post()
  async create(@Me() me: Photographer) {
    const token = `lr_${randomToken(24)}`
    await this.db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM "Photographer" WHERE id = ${me.id}::uuid FOR UPDATE`
      if ((await tx.appKey.count({ where: { photographerId: me.id } })) >= MAX_KEYS) throw new AppError(409, 'key_limit')
      await tx.appKey.create({ data: { tokenHash: hash(token), photographerId: me.id } })
    })
    return { key: token }
  }
  @Delete(':id')
  async remove(@Me() me: Photographer, @Param('id') id: string) { if (!(await this.db.appKey.deleteMany({ where: { id: uuid(id), photographerId: me.id } })).count) throw notFound() }

  /** Built on request, so it knows the address of this site and the photographer's language. It holds no key: the file may be passed on. */
  @Get('plugin.zip')
  plugin(@Me() me: Photographer, @Res() res: Response) {
    const locale = (me.locale in menu ? me.locale : 'uk') as Locale, lua = (s: string) => `"${s.replace(/[\\"]/g, '\\$&').replace(/[\r\n]/g, ' ')}"`
    const zip = archiver('zip'), dir = 'novalbum.lrplugin'
    res.setHeader('Content-Type', 'application/zip'); res.setHeader('Content-Disposition', 'attachment; filename="novalbum-lightroom.zip"')
    zip.on('error', () => res.destroy()); zip.pipe(res)
    for (const f of readdirSync(PLUGIN)) zip.append(f === 'Info.lua' ? readFileSync(join(PLUGIN, f), 'utf8').replaceAll('"{{brand}}"', lua(brand.name)).replaceAll('"{{menu}}"', lua(menu[locale])) : readFileSync(join(PLUGIN, f)), { name: `${dir}/${f}` })
    zip.append(`-- Written by the site when the plug-in was downloaded.\nreturn { site = ${lua(env.APP_URL)}, locale = ${lua(locale)}, brand = ${lua(brand.name)} }\n`, { name: `${dir}/Config.lua` })
    void zip.finalize()
  }
}

/** What the plug-in calls. One request carries a finished JPEG: Lightroom has no documented SHA-256, so the server counts it. */
@Controller('api/lightroom')
@UseGuards(AppKeyGuard)
export class LightroomController {
  constructor(private readonly db: Db, private readonly albums: AlbumService, private readonly uploads: UploadService, private readonly moderation: ModerationService, private readonly storage: Storage, private readonly quota: Quota, private readonly queues: Queues) {}

  @Get()
  async home(@Me() me: Photographer) {
    const [b, albums] = await Promise.all([this.db.brand.findUniqueOrThrow({ where: { photographerId: me.id } }), this.db.album.findMany({ where: { photographerId: me.id, deletedAt: null }, orderBy: { eventDate: 'desc' } })])
    return { studio: b.studioName, albums: albums.map((a) => ({ id: a.id, title: albumTitle(a, me.locale), date: a.eventDate.toISOString().slice(0, 10) })) }
  }

  @Post('albums/:albumId/photos') @HttpCode(200)
  @UseInterceptors(FileInterceptor('file', { dest: tmpdir(), limits: { fileSize: limits.photoBytes, files: 1 } }))
  async upload(@AlbumParam() a: Album, @Query() query: unknown, @UploadedFile() file?: { path: string; size: number }) {
    if (!file) throw badRequest('invalid_input')
    try {
      const { name, replace } = parse(lightroomUpload, query)
      if (sniff(await header(file.path)) !== 'jpeg') throw badRequest('unsupported_type')
      const sum = createHash('sha256'); await pipeline(createReadStream(file.path), sum)
      const sha256 = sum.digest('hex'), old = replace && (await this.db.photo.findFirst({ where: { id: replace, albumId: a.id, source: 'PHOTOGRAPHER', kind: 'PHOTO' } }))
      const id = old ? await this.replace(a, old, { path: file.path, size: file.size, sha256, name }) : await this.add(a, { path: file.path, size: file.size, sha256, name })
      return { id, url: `${this.albums.qrLink(a)}?p=${id}` }
    } finally { await rm(file.path, { force: true }) }
  }
  private async add(a: Album, f: { path: string; size: number; sha256: string; name: string }) {
    const id = randomUUID(), r = await this.uploads.ingest(a, { id, name: f.name, size: f.size, mime: 'image/jpeg', sha256: f.sha256 }, f.path)
    if (r === 'added') return id
    if (r !== 'duplicate') throw new AppError(409, r)
    return (await this.db.photo.findFirstOrThrow({ where: { albumId: a.id, sha256: f.sha256 }, select: { id: true } })).id
  }
  /** A new version of the same photo: comments, reactions and the couple's choice stay with it. */
  private async replace(a: Album, old: Photo, f: { path: string; size: number; sha256: string; name: string }) {
    if (old.sha256 === f.sha256 && old.status !== 'FAILED' && old.status !== 'UPLOADING') return old.id
    if (old.archivedAt) throw new AppError(409, 'photo_archived')
    if (old.visibility === 'QUARANTINED') throw new AppError(409, 'blocked')
    const room = await this.quota.album(a), delta = BigInt(f.size) - old.bytes
    if (room.readOnly) throw new AppError(402, 'read_only')
    try { await cleanOriginal(f.path, old, a.keepGps) } catch (e) {
      if (e instanceof Unprocessable) throw badRequest('broken_file')
      throw e
    }
    // stats reads every pixel without returning a full raster to the API.
    try { await sharp(f.path, { failOn: 'error', limitInputPixels: 300_000_000 }).stats() } catch { throw badRequest('broken_file') }
    try {
      await this.db.$transaction(async (tx) => {
        // Only a settled photo is replaced: its jobs read the file that is about to change.
        const r = await tx.photo.updateMany({ where: { id: old.id, sha256: old.sha256, archivedAt: null, status: { in: ['READY', 'FAILED'] } }, data: { sha256: f.sha256, bytes: BigInt(f.size), filename: f.name, mime: 'image/jpeg', secret: randomToken(12), status: 'PROCESSING', error: null, hasLarge: false, facesDone: false } })
        if (!r.count) throw new AppError(409, 'photo_busy')
        if (delta > 0n) await this.quota.reserve(tx, a, room, delta, null)
        else if (delta < 0n) await this.quota.release(tx, { ...old, bytes: -delta })
      })
    } catch (e) { if (isUnique(e)) throw new AppError(409, 'duplicate_photo'); throw e }
    await this.storage.put('originals', originalKey(a.id, old.id), createReadStream(f.path), 'image/jpeg', f.sha256)
    await this.queues.again(old.id)
    await this.albums.dropArchives(a.id, [old.id])
    await this.albums.dropPreviews(mediaPath(a, old))
    return old.id
  }

  @Post('albums/:albumId/photos/delete') @HttpCode(200)
  async remove(@AlbumParam() a: Album, @Body() body: unknown) {
    const { ids } = parse(lightroomDelete, body)
    // A guest's photo with the same content may be linked to the same picture in Lightroom. It is not ours to delete.
    const own = await this.db.photo.findMany({ where: { id: { in: ids }, albumId: a.id, source: 'PHOTOGRAPHER' }, select: { id: true } })
    if (own.length) await this.moderation.apply(a, { target: 'PHOTO', ids: own.map((p) => p.id), action: 'DELETE', reason: null }, 'PHOTOGRAPHER')
  }

  @Get('albums/:albumId/selection')
  async selection(@AlbumParam() a: Album) {
    const rows = await this.db.selection.findMany({ where: { albumId: a.id }, orderBy: { photo: { sortAt: 'asc' } }, include: { photo: { select: { filename: true, takenAt: true } } } })
    return { title: albumTitle(a, a.locale), sent: !!a.selectionSentAt, items: rows.map((s) => ({ id: s.photoId, name: s.photo.filename, note: s.note ?? '', takenAt: s.photo.takenAt?.toISOString().slice(0, 19) ?? '' })) }
  }
}
