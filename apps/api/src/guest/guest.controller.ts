import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query, Req, Res, UseGuards } from '@nestjs/common'
import type { Album, Guest, Prisma } from '@prisma/client'
import * as argon2 from 'argon2'
import type { Response } from 'express'
import { limits } from '@app/config'
import { commentInput, guestName, guestStart, leadInput, moderateInput, nameKey, pinTry, reactionInput, reportInput, selectInput, subscribeInput, type AlbumPublic, type CommentView, type GalleryItem, type GuestFilterItem, type Locale, type PhotoDetail } from '@app/shared'
import { hash, issueSigned, randomToken, safeEqual, verifySigned } from '../core/crypto'
import { Db, isUnique, type Tx } from '../core/db'
import { env } from '../core/env'
import { AppError, badRequest, forbidden, notFound, parse, uuid } from '../core/errors'
import { AlbumGuard, AlbumParam, AppRequest, cookie, CoupleGuard, expired, guestCookie, GuestGuard, GuestParam, pinCookie, pinProof } from '../core/http'
import { Quota } from '../core/quota'
import { RedisService } from '../core/redis'
import { originalKey, Storage } from '../core/storage'
import { FacesService } from '../faces/faces.service'
import { Notifier, wants } from '../notify/notifier'
import { phrases } from '../notify/copy'
import { albumTitle, AlbumService, GUEST_READY as READY, mediaPath, VISIBLE } from '../studio/album.service'
import { ModerationService } from '../studio/moderation.service'
import { ProfileService, studioView } from '../studio/profile.service'
import { canProcessFaces } from '../studio/eu'
import { isProfane } from './profanity'
import { animalOf, claimName, requireName, type NameFields } from './claim-name'

// A deployment can pause search without changing any album rows.
const guestVersion = (version: number) => env.FACES_ENABLED ? String(version) : `${version}-off`
const DAYS = 365
const ageRestriction = (under16?: boolean) => under16 === true ? { under16: true } : {}
const itemSelect = { id: true, secret: true, width: true, height: true, thumbhash: true, takenAt: true, kind: true, durationMs: true, hls: true, guestId: true } as const
type ItemRow = Prisma.PhotoGetPayload<{ select: typeof itemSelect }>
/** `viewerId` marks the viewer's own items. The projector passes none, so it never shows whose photo is whose. */
export const toItem = (album: Album, p: ItemRow, viewerId?: string): GalleryItem => ({
  id: p.id, r: Math.round((p.width! / p.height!) * 1000) / 1000, h: p.thumbhash ?? '', k: mediaPath(album, p), t: p.takenAt ? p.takenAt.getTime() : null,
  ...(p.kind === 'VIDEO' ? { v: Math.max(1, Math.round((p.durationMs ?? 0) / 1000)) } : {}), ...(p.hls ? { s: 1 as const } : {}),
  ...(viewerId && p.guestId === viewerId ? { m: 1 as const } : {}),
})
const authorSelect = { select: { name: true, animal: true } } as const
const named = (f: NameFields) => ({ name: f.name, animal: f.animal })

@Controller('api/g/:token')
export class GuestController {
  constructor(
    private readonly db: Db, private readonly redis: RedisService, private readonly quota: Quota, private readonly storage: Storage,
    private readonly albums: AlbumService, private readonly notifier: Notifier, private readonly moderation: ModerationService, private readonly profiles: ProfileService, private readonly faces: FacesService,
  ) {}

  private async cover({ id: albumId, coverId }: Album) {
    const where = { albumId, kind: 'PHOTO' as const, ...VISIBLE }
    if (coverId) {
      const chosen = await this.db.photo.findFirst({ where: { ...where, id: coverId }, select: itemSelect })
      if (chosen) return chosen
    }
    return this.db.photo.findFirst({ where: { ...where, source: 'PHOTOGRAPHER' }, orderBy: { sortAt: 'asc' }, select: itemSelect })
  }

  /** Public shell of the album. With a PIN it only reveals the names and the studio. */
  @Get()
  async album(@Param('token') token: string, @Req() req: AppRequest): Promise<AlbumPublic> {
    const album = await this.db.album.findUnique({ where: { token }, include: { photographer: { include: { brand: true, profile: true } } } })
    if (!album || album.deletedAt || expired(album)) throw notFound()
    const signed = verifySigned(req.cookies?.[guestCookie(album)])
    const found = signed ? await this.db.guest.findUnique({ where: { tokenHash: hash(signed) } }) : null
    const guest = found?.albumId === album.id ? found : null
    const pinRequired = !!album.pinHash && guest?.role !== 'COUPLE' && req.cookies?.[pinCookie(album)] !== pinProof(album)
    const b = album.photographer.brand!
    const [counts, q, cover, selected, wishes] = await Promise.all([
      this.db.photo.groupBy({ by: ['source'], where: { albumId: album.id, ...VISIBLE }, _count: true }),
      this.quota.album(album),
      pinRequired ? null : this.cover(album),
      guest?.role === 'COUPLE' ? this.db.selection.count({ where: { albumId: album.id } }) : 0,
      guest?.role === 'COUPLE' ? this.db.wish.count({ where: { albumId: album.id, status: 'READY' } }) : 0,
    ])
    const n = (s: string) => counts.find((c) => c.source === s)?._count ?? 0
    const c = cover ? toItem(album, cover) : null
    return {
      token, nameA: album.nameA, nameB: album.nameB, eventDate: album.eventDate.toISOString().slice(0, 10), locale: album.locale as Locale, stage: album.stage, cover: c && { k: c.k, r: c.r, h: c.h },
      studio: { ...studioView(b), profile: album.photographer.profile?.enabled && !album.photographer.deleteAfter ? album.photographer.profile.slug : null },
      guestUploads: album.guestUploads && !q.readOnly, comments: album.comments, download: album.download, downloadScope: album.downloadScope, premoderate: album.premoderate, readOnly: q.readOnly, videoSeconds: album.videoSeconds,
      faces: album.faceSearchMode === 'A' && canProcessFaces(album.photographer.country) && !guest?.under16,
      counts: pinRequired ? { photographer: 0, guests: 0 } : { photographer: n('PHOTOGRAPHER'), guests: n('GUEST') }, version: guestVersion(album.version), pinRequired,
      viewer: { role: guest ? (guest.role as 'GUEST' | 'COUPLE') : null, name: guest?.name ?? null, animal: animalOf(guest), started: !!guest, under16: guest?.under16 ?? false, filesLeft: Math.max(0, limits.guestFiles - (guest?.files ?? 0)) },
      selection: guest?.role === 'COUPLE' ? { limit: album.selectionLimit, count: selected, sentAt: album.selectionSentAt?.toISOString() ?? null } : null,
      wishes: { on: album.wishes && !q.readOnly && !pinRequired, count: wishes }, nicknames: album.nicknames,
    }
  }
  @Get('version')
  async version(@Param('token') token: string) {
    const a = await this.db.album.findUnique({ where: { token }, select: { version: true, deletedAt: true, expiresAt: true } })
    if (!a || a.deletedAt || expired(a)) throw notFound()
    return { version: guestVersion(a.version) }
  }

  @Post('pin') @HttpCode(200)
  async pin(@Param('token') token: string, @Body() body: unknown, @Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    const album = await this.db.album.findUnique({ where: { token } })
    if (!album || album.deletedAt || expired(album)) throw notFound()
    if (!album.pinHash) return
    const { pin } = parse(pinTry, body)
    const key = `pin:${album.id}:${req.ip}`
    if (Number((await this.redis.client.get(`rl:${key}`)) ?? 0) >= 5) throw new AppError(429, 'pin_locked', { retryAfter: await this.redis.client.ttl(`rl:${key}`) })
    const n = await this.redis.hit(key, 900)
    if (n > 5) throw new AppError(429, 'pin_locked', { retryAfter: 900 })
    if (!(await argon2.verify(album.pinHash, pin))) throw new AppError(403, n >= 5 ? 'pin_locked' : 'wrong_pin', { left: 5 - n })
    await this.redis.client.del(`rl:${key}`)
    res.cookie(pinCookie(album), pinProof(album), cookie(90))
  }

  /** Counts one view per device per day. Called by the page after it has loaded. */
  @Post('view') @HttpCode(200) @UseGuards(AlbumGuard)
  async view(@AlbumParam() a: Album, @Req() req: AppRequest) {
    const day = new Date(new Date().toISOString().slice(0, 10))
    const visitor = req.guest?.id ?? hash(`${req.ip}|${req.headers['user-agent']}|${env.APP_SECRET}`).slice(0, 24)
    const first = await this.redis.once(`visit:${a.id}:${visitor}`, 90 * 86_400), counted = await this.redis.once(`view:${a.id}:${visitor}`, 600)
    if (!counted) return
    await this.db.dailyStat.upsert({ where: { albumId_day: { albumId: a.id, day } }, create: { albumId: a.id, day, views: 1, visitors: first ? 1 : 0 }, update: { views: { increment: 1 }, visitors: { increment: first ? 1 : 0 } } })
  }

  @Post('session') @HttpCode(200) @UseGuards(AlbumGuard)
  async start(@AlbumParam() a: Album, @Body() body: unknown, @Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    const v = parse(guestStart, body)
    if (v.name && isProfane(v.name)) throw badRequest('rude')
    const under16 = ageRestriction(v.under16)
    if (req.guest) {
      const g = req.guest
      // No name keeps the one the guest has: begin() starts a nameless session for reactions and faces.
      if (!v.name) { const kept = await this.db.guest.update({ where: { id: g.id }, data: under16 }); return { name: kept.name, animal: animalOf(kept) } }
      // A rename by this route counts against the same budget as PUT name.
      if (v.name !== g.name) await this.redis.limit('name', [g.id], 10, 3600)
      return named((await claimName(this.db, a, v, (f) => this.db.guest.update({ where: { id: g.id }, data: { ...f, ...under16 } }), g.id)).fields)
    }
    // Generous per IP: a whole wedding can sit behind one router.
    await this.redis.limit('session', [`${a.id}:${req.ip}`], 400, 3600)
    await this.turnstile(v.turnstile, req.ip)
    const { result } = await claimName(this.db, a, v, (f) => this.createGuest(this.db, a, { ...f, under16: v.under16 ?? false }))
    res.cookie(guestCookie(a), result.token, cookie(DAYS))
    return { name: result.guest.name, animal: animalOf(result.guest) }
  }
  private async createGuest(db: Tx, a: Album, data: NameFields & { under16?: boolean; role?: 'COUPLE' }) {
    const token = issueSigned()
    const guest = await db.guest.create({ data: { albumId: a.id, tokenHash: hash(token), ...data } })
    return { guest, token }
  }
  private async turnstile(token: string | null | undefined, ip?: string) {
    if (!env.TURNSTILE_SECRET) return
    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: new URLSearchParams({ secret: env.TURNSTILE_SECRET, response: token ?? '', remoteip: ip ?? '' }), signal: AbortSignal.timeout(5000) }).then((x) => x.json() as Promise<{ success: boolean }>).catch(() => ({ success: true }))
    if (!r.success) throw forbidden('robot')
  }
  @Put('name') @UseGuards(GuestGuard)
  async rename(@AlbumParam() a: Album, @GuestParam() g: Guest, @Body() body: unknown) {
    const v = parse(guestName, body)
    await this.redis.limit('name', [g.id], 10, 3600)
    if (v.name && isProfane(v.name)) throw badRequest('rude')
    const under16 = ageRestriction(v.under16)
    return named((await claimName(this.db, a, v, (f) => this.db.guest.update({ where: { id: g.id }, data: { ...f, ...under16 } }), g.id)).fields)
  }

  @Post('join') @HttpCode(200)
  async join(@Param('token') token: string, @Body() body: { invite?: string; name?: string | null }, @Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    const a = await this.db.album.findUnique({ where: { token } })
    if (!a || a.deletedAt) throw notFound()
    await this.redis.limit('join', [req.ip], 20, 900)
    if (typeof body?.invite !== 'string' || !safeEqual(body.invite, a.inviteToken)) throw badRequest('link_expired')
    // A cookie that fails the signature (e.g. after APP_SECRET changed) counts as absent, as on every other route.
    const { name } = parse(guestName, { name: body.name }), signed = verifySigned(req.cookies?.[guestCookie(a)])
    if (name && isProfane(name)) throw badRequest('rude')
    const identity = signed ? { tokenHash: hash(signed), albumId: a.id } : null
    const hint = identity && name ? await this.db.guest.findFirst({ where: identity, select: { id: true } }) : null
    // Each name collision rolls back the whole attempt. Recheck the invitation under the same lock on every retry.
    const { result } = await claimName(this.db, a, { name }, (fields) => this.db.$transaction(async (tx) => {
      const [current] = await tx.$queryRaw<Pick<Album, 'deletedAt' | 'inviteToken'>[]>`SELECT "deletedAt", "inviteToken" FROM "Album" WHERE token = ${token} FOR NO KEY UPDATE`
      if (!current || current.deletedAt) throw notFound()
      if (!safeEqual(body.invite!, current.inviteToken)) throw badRequest('link_expired')
      const known = identity ? await tx.guest.findFirst({ where: identity }) : null
      // Only the requested name can be shared on a second device. The first device keeps the unique key.
      const twin = name ? await tx.guest.findFirst({ where: { albumId: a.id, role: 'COUPLE', nameKey: nameKey(name), ...(known ? { id: { not: known.id } } : {}) }, select: { name: true, animal: true } }) : null
      const chosen = twin?.name ? { name: twin.name, nameKey: null, animal: animalOf(twin) } : fields
      if (!known) return this.createGuest(tx, a, { role: 'COUPLE', ...chosen })
      const guest = await tx.guest.update({ where: { id: known.id }, data: { role: 'COUPLE', ...(name ? chosen : {}) } })
      return { guest, token: null }
    }, { isolationLevel: 'ReadCommitted' }), hint?.id)
    if (result.token) res.cookie(guestCookie(a), result.token, cookie(DAYS))
    return { name: result.guest.name, animal: animalOf(result.guest) }
  }

  @Get('items') @UseGuards(AlbumGuard)
  async items(@AlbumParam() a: Album, @Query('section') section: string, @Query('limit') limit: string | undefined, @Query('guest') author: string | undefined, @Req() req: AppRequest): Promise<{ version: string; items: GalleryItem[] }> {
    const g = req.guest, couple = g?.role === 'COUPLE'
    // "Shared by" is the couple's filter; anyone else asking gets the plain list.
    const by = couple && author && (section === 'guests' || section === 'pending') ? { guestId: uuid(author) } : {}
    const orderBy: Prisma.PhotoOrderByWithRelationInput[] = [{ sortAt: 'asc' }, { id: 'asc' }]
    let where: Prisma.PhotoWhereInput
    if (section === 'photographer') where = { source: 'PHOTOGRAPHER', visibility: 'VISIBLE' }
    else if (section === 'guests') where = { source: 'GUEST', OR: [{ visibility: 'VISIBLE' }, ...(g ? [{ guestId: g.id, visibility: 'PENDING' as const }] : [])] }
    else if (section === 'pending' && couple) where = { visibility: 'PENDING' }
    else if (section === 'selection' && couple) where = { visibility: 'VISIBLE', selections: { some: {} } }
    else if (section === 'mine' && g) {
      if (g.under16 || !await this.faces.active(a.id)) return { version: guestVersion(a.version), items: [] }
      where = { visibility: 'VISIBLE', matches: { some: { guestId: g.id } } }
    } else if (section === 'uploads' && g) where = { guestId: g.id, visibility: { in: ['VISIBLE', 'PENDING'] } }
    else throw notFound()
    const rows = await this.db.photo.findMany({ where: { albumId: a.id, ...READY, ...where, ...by }, orderBy, select: itemSelect, ...(Number(limit) > 0 ? { take: Math.min(200, Math.floor(Number(limit))) } : {}) })
    return { version: guestVersion(a.version), items: rows.map((p) => toItem(a, p, g?.id)) }
  }
  /** Guests whose photos everyone can see, with how many. Hidden and pending photos are not counted. Same order as the studio filter (web lib/guest-order.ts): most photos first, named before unnamed, then name, then id. */
  @Get('guests') @UseGuards(CoupleGuard)
  async guests(@AlbumParam() a: Album): Promise<GuestFilterItem[]> {
    const counts = await this.db.photo.groupBy({ by: ['guestId'], where: { albumId: a.id, source: 'GUEST', guestId: { not: null }, ...VISIBLE }, _count: true })
    const people = await this.db.guest.findMany({ where: { albumId: a.id, id: { in: counts.flatMap((c) => (c.guestId ? [c.guestId] : [])) } }, select: { id: true, name: true, animal: true } })
    const count = new Map(counts.map((c) => [c.guestId, c._count]))
    const collator = new Intl.Collator(a.locale)
    return people.map((p) => ({ id: p.id, name: p.name, animal: animalOf(p), count: count.get(p.id) ?? 0 }))
      .sort((x, y) => y.count - x.count || (x.name === null ? 1 : 0) - (y.name === null ? 1 : 0) || collator.compare(x.name ?? '', y.name ?? '') || x.id.localeCompare(y.id))
  }
  /** Favourites live on the device, so the page asks for the ids it remembers. */
  @Post('items') @HttpCode(200) @UseGuards(AlbumGuard)
  async byIds(@AlbumParam() a: Album, @Body() body: { ids?: unknown }, @Req() req: AppRequest) {
    const ids = Array.isArray(body?.ids) ? body.ids.filter((x): x is string => typeof x === 'string' && /^[0-9a-f-]{36}$/i.test(x)).slice(0, 2000) : []
    const rows = await this.db.photo.findMany({ where: { albumId: a.id, id: { in: ids }, ...VISIBLE }, orderBy: [{ sortAt: 'asc' }, { id: 'asc' }], select: itemSelect })
    return { version: guestVersion(a.version), items: rows.map((p) => toItem(a, p, req.guest?.id)) }
  }

  private async visiblePhoto(a: Album, id: string, g?: Guest | null) {
    const p = await this.db.photo.findFirst({ where: { id: uuid(id), albumId: a.id, ...READY }, include: { guest: authorSelect } })
    if (!p || p.visibility === 'QUARANTINED' || (p.visibility !== 'VISIBLE' && g?.role !== 'COUPLE' && !(g && p.guestId === g.id))) throw notFound()
    return p
  }
  private canDownload(a: Album, source: string) { return a.download !== 'OFF' && (a.downloadScope === 'ALL' || source === 'GUEST') }

  @Get('photos/:id') @UseGuards(AlbumGuard)
  async photo(@AlbumParam() a: Album, @Param('id') id: string, @Req() req: AppRequest): Promise<PhotoDetail> {
    const g = req.guest, p = await this.visiblePhoto(a, id, g)
    const [reactions, mine, comments, sel] = await Promise.all([
      this.db.reaction.groupBy({ by: ['kind'], where: { photoId: p.id }, _count: true }),
      g ? this.db.reaction.findUnique({ where: { photoId_guestId: { photoId: p.id, guestId: g.id } } }) : null,
      a.comments ? this.db.comment.findMany({ where: { photoId: p.id, visibility: 'VISIBLE' }, orderBy: { createdAt: 'asc' }, take: 500, include: { guest: authorSelect } }) : [],
      g?.role === 'COUPLE' ? this.db.selection.findUnique({ where: { albumId_photoId: { albumId: a.id, photoId: p.id } } }) : null,
    ])
    return {
      id: p.id, section: p.source === 'PHOTOGRAPHER' ? 'photographer' : 'guests', author: p.guest?.name ?? null, authorAnimal: animalOf(p.guest), takenAt: p.takenAt?.toISOString() ?? null, mine: !!g && p.guestId === g.id, canDownload: this.canDownload(a, p.source),
      reactions: Object.fromEntries(reactions.map((r) => [r.kind, r._count])), myReaction: mine?.kind ?? null, selected: !!sel, note: sel?.note ?? null,
      comments: comments.map((c): CommentView => ({ id: c.id, parentId: c.parentId, author: c.guest?.name ?? null, animal: animalOf(c.guest), role: c.role, body: c.body, at: c.createdAt.toISOString(), mine: !!g && c.guestId === g.id })),
    }
  }
  @Get('photos/:id/download') @UseGuards(AlbumGuard)
  async download(@AlbumParam() a: Album, @Param('id') id: string, @Req() req: AppRequest, @Res() res: Response) {
    const p = await this.visiblePhoto(a, id, req.guest)
    const own = req.guest && p.guestId === req.guest.id
    if (!own && !this.canDownload(a, p.source)) throw forbidden('download_off')
    const stem = p.filename.replace(/\.[^.]+$/, '')
    if ((a.download === 'ORIGINAL' || own) && !p.archivedAt && (own || !a.watermark || p.source === 'GUEST')) return res.redirect(302, await this.storage.presignGet(originalKey(a.id, p.id), p.filename))
    const file = p.kind === 'VIDEO' ? 'v.mp4' : p.hasLarge ? 'l.jpg' : 'g.jpg'
    res.redirect(302, await this.storage.presignGet(`${mediaPath(a, p)}/${file}`, stem + (p.kind === 'VIDEO' ? '.mp4' : '.jpg'), 'media'))
  }
  @Delete('photos/:id') @UseGuards(GuestGuard)
  async removeOwn(@AlbumParam() a: Album, @GuestParam() g: Guest, @Param('id') id: string) {
    const p = await this.db.photo.findFirst({ where: { id: uuid(id), albumId: a.id, guestId: g.id, visibility: { not: 'QUARANTINED' } } })
    if (!p) throw notFound()
    await this.albums.deletePhotos(a, [p])
  }
  @Put('photos/:id/reaction') @UseGuards(GuestGuard)
  async react(@AlbumParam() a: Album, @GuestParam() g: Guest, @Param('id') id: string, @Body() body: unknown) {
    const { kind } = parse(reactionInput, body)
    await this.redis.limit('react', [g.id], 120, 60)
    const p = await this.visiblePhoto(a, id, g)
    if (!kind) await this.db.reaction.deleteMany({ where: { photoId: p.id, guestId: g.id } })
    else await this.db.reaction.upsert({ where: { photoId_guestId: { photoId: p.id, guestId: g.id } }, create: { photoId: p.id, guestId: g.id, kind }, update: { kind } })
  }
  @Post('photos/:id/comments') @UseGuards(GuestGuard)
  async comment(@AlbumParam() a: Album, @GuestParam() g: Guest, @Param('id') id: string, @Body() body: unknown, @Req() req: AppRequest) {
    if (!a.comments) throw forbidden('comments_off')
    requireName(a, g)
    const v = parse(commentInput, body)
    await this.redis.limit('comment', [g.id], 20, 60)
    await this.redis.limit('comment-ip', [`${a.id}:${req.ip}`], 200, 60)
    if (isProfane(v.body)) throw badRequest('rude')
    const p = await this.visiblePhoto(a, id, g)
    let parentId = v.parentId ?? null
    if (parentId) {
      const parent = await this.db.comment.findFirst({ where: { id: parentId, photoId: p.id } })
      if (!parent) throw notFound()
      parentId = parent.parentId ?? parent.id // one level of nesting
    }
    const c = await this.db.comment.create({ data: { photoId: p.id, guestId: g.id, parentId, body: v.body, role: g.role } })
    return { id: c.id }
  }
  @Delete('comments/:id') @UseGuards(GuestGuard)
  async removeComment(@AlbumParam() a: Album, @GuestParam() g: Guest, @Param('id') id: string) {
    if (g.role === 'COUPLE') { await this.moderation.apply(a, { target: 'COMMENT', ids: [uuid(id)], action: 'DELETE', reason: null }, 'COUPLE'); return }
    const r = await this.db.comment.deleteMany({ where: { id: uuid(id), guestId: g.id, photo: { albumId: a.id } } })
    if (!r.count) throw notFound()
  }

  @Post('reports') @UseGuards(GuestGuard)
  async report(@AlbumParam() a: Album, @GuestParam() g: Guest, @Body() body: unknown) {
    const v = parse(reportInput, body)
    await this.redis.limit('report', [g.id], 20, 3600)
    const exists = v.target === 'PHOTO' ? await this.db.photo.count({ where: { id: v.targetId, albumId: a.id } }) : await this.db.comment.count({ where: { id: v.targetId, photo: { albumId: a.id } } })
    if (!exists) throw notFound()
    try { await this.db.report.create({ data: { albumId: a.id, guestId: g.id, ...v } }) } catch (e) { if (isUnique(e)) return; throw e }
    const count = await this.db.report.count({ where: { targetId: v.targetId, resolvedAt: null } })
    // Hidden, not deleted, and the reports stay open: a person still has to decide.
    if (count >= limits.reportsToHide) {
      if (v.target === 'PHOTO') await this.albums.hidePhotos(a.id, [v.targetId], true)
      else await this.db.comment.updateMany({ where: { id: v.targetId, visibility: 'VISIBLE' }, data: { visibility: 'HIDDEN' } })
      if (count === limits.reportsToHide) await this.db.decision.create({ data: { albumId: a.id, target: v.target, targetId: v.targetId, action: 'HIDE', actor: 'SYSTEM', reason: `${count} reports` } })
      if (v.target === 'PHOTO') await this.profiles.tidy(a.id)
      else await this.albums.bump(a.id)
    }
    const owner = await this.db.photographer.findUniqueOrThrow({ where: { id: a.photographerId } })
    const locale = owner.locale as Locale
    if (count === 1 && wants(owner.notify, 'reports')) await this.notifier.send({ kind: 'report', to: owner.email, locale, data: { album: albumTitle(a, locale), target: v.target === 'PHOTO' ? phrases[locale].photo : phrases[locale].comment, note: v.note ?? '', url: `${env.APP_URL}/${locale}/studio/albums/${a.id}?tab=reports` } }, `report-${v.targetId}`)
  }

  @Post('subscribe') @HttpCode(200) @UseGuards(AlbumGuard)
  async subscribe(@AlbumParam() a: Album, @Body() body: unknown, @Req() req: AppRequest) {
    const v = parse(subscribeInput, body)
    await this.redis.limit('subscribe', [`${a.id}:${req.ip}`], 200, 3600)
    await this.db.subscriber.upsert({ where: { albumId_email: { albumId: a.id, email: v.email } }, create: { albumId: a.id, email: v.email, locale: a.locale, unsubToken: randomToken(), role: req.guest?.role === 'COUPLE' ? 'COUPLE' : 'GUEST' }, update: { unsubscribed: false, consentAt: new Date() } })
  }
  @Post('leads') @UseGuards(AlbumGuard)
  async lead(@AlbumParam() a: Album, @Body() body: unknown, @Req() req: AppRequest) {
    const { consent: _, eventDate, ...v } = parse(leadInput, body)
    await this.redis.limit('lead', [`${a.id}:${req.guest?.id ?? req.ip}`], 5, 3600)
    const lead = await this.db.lead.create({ data: { ...v, eventDate: eventDate ? new Date(eventDate) : null, photographerId: a.photographerId, albumId: a.id } })
    const owner = await this.db.photographer.findUniqueOrThrow({ where: { id: a.photographerId } })
    if (wants(owner.notify, 'leads')) await this.notifier.send({ kind: 'lead', to: owner.email, locale: owner.locale as Locale, replyTo: v.contact.includes('@') ? v.contact : undefined, data: { name: v.name, contact: v.contact, details: [v.eventType, eventDate, albumTitle(a, owner.locale)].filter(Boolean).join(', '), message: v.message ?? '', url: `${env.APP_URL}/${owner.locale}/studio/leads` } }, `lead-${lead.id}`)
  }

  // --- the couple
  @Put('selection/:id') @UseGuards(CoupleGuard)
  async select(@AlbumParam() a: Album, @Param('id') id: string, @Body() body: unknown) {
    const v = parse(selectInput, body)
    if (a.selectionSentAt) throw new AppError(409, 'selection_sent')
    const p = await this.visiblePhoto(a, id, null)
    await this.db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM "Album" WHERE id = ${a.id}::uuid FOR UPDATE`
      if (!v.selected) { await tx.selection.deleteMany({ where: { albumId: a.id, photoId: p.id } }); return }
      const exists = await tx.selection.count({ where: { albumId: a.id, photoId: p.id } })
      if (!exists && (await tx.selection.count({ where: { albumId: a.id } })) >= a.selectionLimit) throw new AppError(409, 'selection_full', { limit: a.selectionLimit })
      await tx.selection.upsert({ where: { albumId_photoId: { albumId: a.id, photoId: p.id } }, create: { albumId: a.id, photoId: p.id, note: v.note }, update: { note: v.note } })
    })
    return { count: await this.db.selection.count({ where: { albumId: a.id } }) }
  }
  @Post('selection/send') @HttpCode(200) @UseGuards(CoupleGuard)
  async send(@AlbumParam() a: Album) {
    const count = await this.db.selection.count({ where: { albumId: a.id } })
    if (!count) throw badRequest('selection_empty')
    const sent = await this.db.album.updateMany({ where: { id: a.id, selectionSentAt: null }, data: { selectionSentAt: new Date(), version: { increment: 1 } } })
    if (!sent.count) return
    const owner = await this.db.photographer.findUniqueOrThrow({ where: { id: a.photographerId } })
    await this.notifier.send({ kind: 'selection', to: owner.email, locale: owner.locale as Locale, data: { album: albumTitle(a, owner.locale), count, url: `${env.APP_URL}/${owner.locale}/studio/albums/${a.id}?tab=selection` } }, `selection-${a.id}-${Date.now()}`)
  }
  @Post('moderate') @HttpCode(200) @UseGuards(CoupleGuard)
  moderate(@AlbumParam() a: Album, @Body() body: unknown) { return this.moderation.apply(a, parse(moderateInput, body), 'COUPLE') }
}
