import { Body, Controller, Delete, Get, HttpCode, Param, Post, Query, Res, UseGuards } from '@nestjs/common'
import type { Album, Guest } from '@prisma/client'
import archiver from 'archiver'
import type { Response } from 'express'
import { limits } from '@app/config'
import type { WishView } from '@app/shared'
import { Db } from '../core/db'
import { AppError, badRequest, forbidden, notFound, uuid } from '../core/errors'
import { AlbumParam, CoupleGuard, GuestGuard, GuestParam } from '../core/http'
import { Queues } from '../core/queues'
import { Quota } from '../core/quota'
import { RedisService } from '../core/redis'
import { Storage } from '../core/storage'
import { albumTitle, AlbumService } from '../studio/album.service'
import { wishKey } from '../jobs/voice'
import { animalOf, requireName } from './claim-name'

/** Voice messages. Other guests never see that they exist: files are private and every query is limited to the couple or the author. */
@Controller('api/g/:token/wishes')
@UseGuards(GuestGuard)
export class WishesController {
  constructor(private readonly db: Db, private readonly storage: Storage, private readonly quota: Quota, private readonly queues: Queues, private readonly redis: RedisService, private readonly albums: AlbumService) {}

  @Get()
  async list(@AlbumParam() a: Album, @GuestParam() g: Guest): Promise<WishView[]> {
    const rows = await this.db.wish.findMany({ where: { albumId: a.id, ...(g.role === 'COUPLE' ? { OR: [{ status: 'READY' }, { guestId: g.id }] } : { guestId: g.id }) }, orderBy: { createdAt: 'desc' }, include: { guest: { select: { name: true, animal: true } } } })
    return rows.map((w) => ({ id: w.id, author: w.guest?.name ?? null, animal: animalOf(w.guest), mine: w.guestId === g.id, status: w.status as WishView['status'], seconds: Math.max(1, Math.round((w.durationMs ?? 0) / 1000)), peaks: w.peaks, at: w.createdAt.toISOString() }))
  }
  @Post()
  async add(@AlbumParam() a: Album, @GuestParam() g: Guest, @Body() body: unknown) {
    if (!a.wishes) throw forbidden('wishes_off')
    requireName(a, g)
    if (!Buffer.isBuffer(body) || body.length < 500) throw badRequest('wish_broken')
    const room = await this.quota.album(a)
    if (room.readOnly) throw new AppError(402, 'read_only')
    await this.redis.limit('wish', [g.id], 20, 3600)
    const wish = await this.db.$transaction(async (tx) => {
      // Two taps on "Send" must not slip past the limit together.
      await tx.$executeRaw`SELECT 1 FROM "Album" WHERE id = ${a.id}::uuid FOR NO KEY UPDATE`
      await tx.$executeRaw`SELECT 1 FROM "Guest" WHERE id = ${g.id}::uuid FOR UPDATE`
      if ((await tx.wish.count({ where: { guestId: g.id, status: { not: 'FAILED' } } })) >= limits.wishesPerGuest) throw new AppError(409, 'wish_limit')
      await this.quota.reserve(tx, a, room, BigInt(body.length), g.id)
      return tx.wish.create({ data: { albumId: a.id, guestId: g.id, bytes: BigInt(body.length) } })
    })
    try { await this.storage.put('originals', wishKey(a.id, wish.id, true), body, 'application/octet-stream') } catch (e) { await this.drop(wish.id); throw e }
    await this.queues.voice(wish.id)
    return { id: wish.id }
  }
  private async find(a: Album, g: Guest, id: string) {
    const w = await this.db.wish.findFirst({ where: { id: uuid(id), albumId: a.id, ...(g.role === 'COUPLE' ? {} : { guestId: g.id }) }, include: { guest: { select: { name: true } } } })
    if (!w) throw notFound()
    return w
  }
  @Get('all.zip') @UseGuards(CoupleGuard)
  async zip(@AlbumParam() a: Album, @Res() res: Response) {
    const rows = await this.db.wish.findMany({ where: { albumId: a.id, status: 'READY' }, orderBy: { createdAt: 'asc' }, include: { guest: { select: { name: true } } } })
    if (!rows.length) throw notFound()
    const name = `${albumTitle(a, a.locale)}.zip`, zip = archiver('zip', { store: true })
    res.setHeader('Content-Type', 'application/zip')
    res.setHeader('Content-Disposition', `attachment; filename="wishes.zip"; filename*=UTF-8''${encodeURIComponent(name)}`)
    zip.on('error', () => res.destroy()); res.on('close', () => zip.abort())
    zip.pipe(res)
    for (const [i, w] of rows.entries()) {
      const s = await this.storage.stream('originals', wishKey(a.id, w.id))
      await new Promise<void>((ok, no) => { s.on('error', no); zip.once('entry', () => ok()); zip.once('error', no); res.once('close', () => no(new Error('closed'))); zip.append(s, { name: `${String(i + 1).padStart(2, '0')} ${fileName(w.guest?.name)}.m4a`, date: w.createdAt }) }).catch((e) => { if (!res.destroyed) res.destroy(); throw e })
    }
    await zip.finalize()
  }
  @Get(':id/audio')
  async audio(@AlbumParam() a: Album, @GuestParam() g: Guest, @Param('id') id: string, @Query('save') _save: string | undefined, @Res() res: Response) {
    const w = await this.find(a, g, id)
    if (w.status !== 'READY') throw notFound()
    res.redirect(302, await this.storage.presignGet(wishKey(a.id, w.id), `${fileName(w.guest?.name)}.m4a`, 'originals', 3600))
  }
  @Delete(':id') @HttpCode(200)
  async remove(@AlbumParam() a: Album, @GuestParam() g: Guest, @Param('id') id: string) {
    const w = await this.find(a, g, id)
    await this.drop(w.id)
    await this.storage.remove('originals', [wishKey(a.id, w.id), wishKey(a.id, w.id, true)])
    await this.albums.bump(a.id)
  }
  private async drop(id: string) {
    await this.db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM "Wish" WHERE id = ${id}::uuid FOR UPDATE`
      const w = await tx.wish.findUnique({ where: { id } })
      if (!w) return
      await tx.wish.delete({ where: { id } })
      // A failed recording gave its space back when it failed.
      if (w.status !== 'FAILED') await this.quota.release(tx, { albumId: w.albumId, bytes: w.bytes, guestId: w.guestId, source: 'GUEST', archivedAt: null })
    })
  }
}
const fileName = (n: string | null | undefined) => (n ?? '').replace(/[/\\:*?"<>|\x00-\x1f]/g, '').trim() || 'guest' // eslint-disable-line no-control-regex
