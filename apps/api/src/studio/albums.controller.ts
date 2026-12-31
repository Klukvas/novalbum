import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query, Res, UseGuards } from '@nestjs/common'
import { Prisma, type Album, type Photographer } from '@prisma/client'
import type { Response } from 'express'
import { buffer } from 'node:stream/consumers'
import * as argon2 from 'argon2'
import sharp from 'sharp'
import QRCode from 'qrcode'
import { albumCreate, albumUpdate, announceInput, cardQuery, facesEnable, inviteInput, pinInput, qrStyle, qrStyleInput, qrUnprintable, stripInvisible, TEMPLATE_KEYS, templateInput, type AlbumTemplate, type Locale } from '@app/shared'
import { GB, limits } from '@app/config'
import { randomToken } from '../core/crypto'
import { Db } from '../core/db'
import { env } from '../core/env'
import { AppError, badRequest, notFound, parse, uuid } from '../core/errors'
import { AlbumParam, Me, StudioGuard } from '../core/http'
import { Queues } from '../core/queues'
import { Storage } from '../core/storage'
import { Quota } from '../core/quota'
import { Notifier } from '../notify/notifier'
import { phrases } from '../notify/copy'
import { FacesService } from '../faces/faces.service'
import { albumTitle, AlbumService, mediaPath, VISIBLE } from './album.service'
import { canProcessFaces } from './eu'
import { ProfileService } from './profile.service'
import { qrCard } from './qr-card'
import { qrReadable } from './qr-check'
import { qrPicture, qrPng, qrSvg } from './qr-image'


@Controller('api/studio/albums')
@UseGuards(StudioGuard)
export class AlbumsController {
  constructor(private readonly db: Db, private readonly albums: AlbumService, private readonly quota: Quota, private readonly queues: Queues, private readonly notifier: Notifier, private readonly faces: FacesService, private readonly storage: Storage, private readonly profiles: ProfileService) {}

  @Get()
  async list(@Me() me: Photographer) {
    const albums = await this.db.album.findMany({ where: { photographerId: me.id, deletedAt: null }, orderBy: { eventDate: 'desc' } })
    const ids = albums.map((a) => a.id)
    const [counts, views, covers] = await Promise.all([
      this.db.photo.groupBy({ by: ['albumId', 'source'], where: { albumId: { in: ids }, status: 'READY' }, _count: true }),
      this.db.dailyStat.groupBy({ by: ['albumId'], where: { albumId: { in: ids } }, _sum: { views: true } }),
      this.covers(albums),
    ])
    const n = (id: string, s: string) => counts.find((c) => c.albumId === id && c.source === s)?._count ?? 0
    return albums.map((a) => ({ id: a.id, token: a.token, nameA: a.nameA, nameB: a.nameB, eventDate: a.eventDate, stage: a.stage, usedBytes: a.usedBytes, cover: covers.get(a.id) ?? null, photographer: n(a.id, 'PHOTOGRAPHER'), guests: n(a.id, 'GUEST'), views: views.find((v) => v.albumId === a.id)?._sum.views ?? 0 }))
  }
  private async covers(albums: Album[]) {
    const chosen = await this.db.photo.findMany({ where: { id: { in: albums.flatMap((a) => (a.coverId ? [a.coverId] : [])) }, kind: 'PHOTO', ...VISIBLE } })
    const rest = albums.filter((a) => !chosen.some((p) => p.id === a.coverId)).map((a) => a.id)
    const first = rest.length ? await this.db.photo.findMany({ where: { albumId: { in: rest }, kind: 'PHOTO', ...VISIBLE }, orderBy: [{ albumId: 'asc' }, { source: 'asc' }, { sortAt: 'asc' }], distinct: ['albumId'] }) : []
    return new Map([...chosen, ...first].map((p) => [p.albumId, { k: mediaPath(albums.find((a) => a.id === p.albumId)!, p), r: p.width! / p.height!, h: p.thumbhash }]))
  }

  @Post()
  async create(@Me() me: Photographer, @Body() body: unknown) {
    const v = parse(albumCreate, body)
    const q = await this.quota.assertWritable(me.id)
    const { guestAlbumGb, locale, qrStyle: look, ...preset } = me.template ? templateInput.parse(me.template) : ({} as ReturnType<typeof templateInput.parse>)
    const album = await this.db.$transaction(async (tx) => {
      // Serialises creations per account, so two tabs cannot exceed the plan.
      const [owner] = await tx.$queryRaw<Pick<Photographer, 'deletionStartedAt'>[]>`SELECT "deletionStartedAt" FROM "Photographer" WHERE id = ${me.id}::uuid FOR UPDATE`
      if (!owner || owner.deletionStartedAt) throw new AppError(409, 'deletion_started')
      const count = await tx.album.count({ where: { photographerId: me.id, deletedAt: null, passUntil: null } })
      if (q.plan.albums !== null && count >= q.plan.albums) throw new AppError(409, 'album_limit', { limit: q.plan.albums })
      return tx.album.create({ data: { ...this.albums.newTokens(), photographerId: me.id, nameA: v.nameA, nameB: v.nameB, eventDate: new Date(v.eventDate), videoSeconds: limits.videoSeconds, ...preset, ...(look ? { qrStyle: look } : {}), locale: v.locale ?? locale ?? me.locale, guestAlbumBytes: guestAlbumGb ? BigInt(guestAlbumGb) * BigInt(GB) : BigInt(limits.guestAlbumBytes) } })
    })
    return { id: album.id }
  }

  @Get(':albumId')
  async one(@Me() me: Photographer, @AlbumParam() a: Album) {
    const [groups, pending, reports, selected, guests, stats, leads, won, comments, couple, processing, link, cover, wishes, moving] = await Promise.all([
      this.db.photo.groupBy({ by: ['source'], where: { albumId: a.id, status: 'READY', visibility: { not: 'QUARANTINED' } }, _count: true }),
      this.db.photo.count({ where: { albumId: a.id, visibility: 'PENDING', status: 'READY' } }),
      this.db.report.count({ where: { albumId: a.id, resolvedAt: null } }),
      this.db.selection.count({ where: { albumId: a.id } }),
      this.db.guest.count({ where: { albumId: a.id, role: 'GUEST' } }),
      this.db.dailyStat.aggregate({ where: { albumId: a.id }, _sum: { views: true, visitors: true, searches: true } }),
      this.db.lead.count({ where: { albumId: a.id } }), this.db.lead.count({ where: { albumId: a.id, status: 'WON' } }),
      this.db.comment.count({ where: { photo: { albumId: a.id } } }),
      this.db.guest.count({ where: { albumId: a.id, role: 'COUPLE' } }),
      this.db.photo.count({ where: { albumId: a.id, status: 'PROCESSING' } }),
      this.albums.link(a), this.covers([a]), this.db.wish.count({ where: { albumId: a.id, status: 'READY' } }),
      this.db.import.findFirst({ where: { albumId: a.id }, orderBy: { createdAt: 'desc' }, omit: { url: true, albumId: true } }),
    ])
    const n = (s: string) => groups.find((g) => g.source === s)?._count ?? 0
    const logoKey = (await this.db.brand.findUnique({ where: { photographerId: a.photographerId }, select: { logoKey: true } }))?.logoKey
    const { pinHash, mediaKey: _m, faceConsentAt, faceCleanup: _cleanup, ...rest } = a
    return {
      ...rest, title: albumTitle(a, a.locale), hasPin: !!pinHash, link, invite: `${env.APP_URL}/a/${a.token}/join?i=${a.inviteToken}`, live: `${env.APP_URL}/live/${a.liveToken}`,
      facesAvailable: canProcessFaces(me.country), faceConsentAt, cover: cover.get(a.id) ?? null, guestAlbumGb: Math.round(Number(a.guestAlbumBytes) / GB),
      counts: { photographer: n('PHOTOGRAPHER'), guests: n('GUEST'), pending, reports, selected, comments, processing, couple, wishes }, import: moving, driveImport: !!env.GOOGLE_API_KEY,
      stats: { views: stats._sum.views ?? 0, visitors: stats._sum.visitors ?? 0, guests, uploads: n('GUEST'), searches: stats._sum.searches ?? 0, leads, won },
      checklist: { peek: n('PHOTOGRAPHER') > 0, couple: couple > 0, faces: a.faceSearchMode !== 'off' },
      // The address inside the code and the studio's logo let the studio draw every look itself, without a request per choice.
      qrLink: this.albums.qrLink(a), qrLogo: logoKey ? `${env.MEDIA_URL}/${logoKey}` : null,
    }
  }

  @Put(':albumId')
  async update(@AlbumParam() a: Album, @Body() body: unknown) {
    const { guestAlbumGb, eventDate, expiresAt, coverId, ...v } = parse(albumUpdate, body)
    const data: Prisma.AlbumUncheckedUpdateInput = { ...v, version: { increment: 1 } }
    if (guestAlbumGb) data.guestAlbumBytes = BigInt(guestAlbumGb) * BigInt(GB)
    if (eventDate) data.eventDate = new Date(eventDate)
    if (expiresAt !== undefined) data.expiresAt = expiresAt ? new Date(expiresAt) : null
    if (coverId !== undefined) {
      if (coverId && !(await this.db.photo.count({ where: { id: coverId, albumId: a.id, kind: 'PHOTO' } }))) throw badRequest('invalid_input')
      data.coverId = coverId
    }
    await this.db.album.update({ where: { id: a.id }, data })
    if (v.premoderate === false && a.premoderate) await this.db.photo.updateMany({ where: { albumId: a.id, visibility: 'PENDING' }, data: { visibility: 'VISIBLE' } })
    if (v.watermark !== undefined && v.watermark !== a.watermark) {
      const ids = await this.db.photo.findMany({ where: { albumId: a.id, source: 'PHOTOGRAPHER', kind: 'PHOTO', status: 'READY', archivedAt: null }, select: { id: true } })
      await this.queues.images('rerender', ids.map((p) => p.id))
    }
  }
  /** New albums start with the settings of this one. Existing albums do not change. */
  @Put(':albumId/template')
  async saveTemplate(@Me() me: Photographer, @AlbumParam() a: Album) {
    const from = { ...a, guestAlbumGb: Math.max(1, Math.round(Number(a.guestAlbumBytes) / GB)) }
    const template: AlbumTemplate = { ...templateInput.parse(Object.fromEntries(TEMPLATE_KEYS.map((k) => [k, from[k]]))), savedAt: new Date().toISOString() }
    await this.db.photographer.update({ where: { id: me.id }, data: { template } })
  }
  @Delete(':albumId/template')
  async dropTemplate(@Me() me: Photographer) { await this.db.photographer.update({ where: { id: me.id }, data: { template: Prisma.DbNull } }) }

  @Put(':albumId/pin')
  async pin(@AlbumParam() a: Album, @Body() body: unknown) {
    const { pin } = parse(pinInput, body)
    await this.db.album.update({ where: { id: a.id }, data: { pinHash: pin ? await argon2.hash(pin) : null } })
    if (pin) await this.profiles.tidy(a.id)
  }
  @Put(':albumId/faces')
  async facesMode(@Me() me: Photographer, @AlbumParam() a: Album, @Body() body: unknown) {
    const v = parse(facesEnable, body)
    if (!v.enabled) { await this.faces.disable(a); return }
    if (!canProcessFaces(me.country)) throw new AppError(403, 'faces_region')
    if (!v.coupleAgreed || !v.guestsNotified) throw badRequest('faces_consent')
    await this.faces.enable(a)
  }
  @Delete(':albumId')
  async remove(@AlbumParam() a: Album) { await this.albums.markDeleted(a) }

  @Get(':albumId/qr.svg')
  async qr(@AlbumParam() a: Album, @Query('quiet') quiet: string | undefined, @Res() res: Response) {
    const look = await this.look(a)
    // No style: the very bytes every album had before, so nothing already shown or printed moves.
    // `?quiet=1` asks for the quiet zone; `?quiet=0`, or none, means the bare code the card places itself.
    const margin = quiet && quiet !== '0' && quiet !== 'false' ? 4 : 0
    if (!look) { res.type('image/svg+xml').end(await QRCode.toString(this.albums.qrLink(a), { type: 'svg', margin, errorCorrectionLevel: 'M' })); return }
    res.type('image/svg+xml').end(qrSvg(look, margin))
  }
  /** The code alone for one's own invitation: 1024 px and more, four modules of quiet zone. */
  @Get(':albumId/qr.png')
  async qrPng(@AlbumParam() a: Album, @Res() res: Response) {
    const look = await this.look(a), link = this.albums.qrLink(a)
    res.setHeader('Content-Disposition', `attachment; filename="qr-${a.eventDate.toISOString().slice(0, 10)}.png"`)
    res.type('image/png').end(look ? await qrPng(look) : await QRCode.toBuffer(link, { errorCorrectionLevel: 'M', margin: 4, width: 1024 }))
  }
  /** Saved only when the drawing reads back as the album's link at print and at screen size; null puts back the plain code. */
  @Put(':albumId/qr-style')
  async saveQrStyle(@AlbumParam() a: Album, @Body() body: unknown) {
    // A caption the print cannot draw gets its own answer naming the character, the same sentence the sheet shows.
    const raw = (body as { qrStyle?: { caption?: unknown } } | null)?.qrStyle?.caption, char = typeof raw === 'string' ? qrUnprintable(stripInvisible(raw).trim()) : null
    if (char) throw new AppError(422, 'qr_caption_char', { char })
    const { qrStyle: style } = parse(qrStyleInput, body)
    if (style) {
      const link = this.albums.qrLink(a), look = qrPicture(link, style, a, await this.logo(a.photographerId))
      if (!(await qrReadable(look, link))) throw new AppError(422, 'qr_unreadable')
    }
    await this.db.album.update({ where: { id: a.id }, data: { qrStyle: style ?? Prisma.DbNull } })
  }
  private async look(a: Album) {
    const style = a.qrStyle ? qrStyle.safeParse(a.qrStyle) : null
    return style?.success ? qrPicture(this.albums.qrLink(a), style.data, a, style.data.centre === 'logo' ? await this.logo(a.photographerId) : null) : null
  }
  /** The studio's own logo from our storage, never from outside. Gone or broken, the centre falls back to initials. */
  private async logo(photographerId: string) {
    const brand = await this.db.brand.findUnique({ where: { photographerId }, select: { logoKey: true } })
    if (!brand?.logoKey) return null
    const file = await this.storage.stream('media', brand.logoKey).then(buffer, () => null)
    return file && (await sharp(file).png().toBuffer().catch(() => null))
  }
  @Get(':albumId/card.pdf')
  async card(@AlbumParam() a: Album, @Query() query: unknown, @Res() res: Response) {
    const { size, design: wanted } = parse(cardQuery, query)
    const [brand, cover] = await Promise.all([this.db.brand.findUniqueOrThrow({ where: { photographerId: a.photographerId } }), wanted === 'photo' ? this.coverFile(a) : null])
    const design = wanted === 'photo' && !cover ? 'journal' : wanted
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `attachment; filename="qr-${a.eventDate.toISOString().slice(0, 10)}-${size === 'sheet' ? 'A4' : size}.pdf"`)
    // Hosts without a photographer are named in the title already.
    res.end(await qrCard({ album: a, studio: brand.leadMode === 'OFF' ? null : brand.studioName, accent: brand.accent, link: this.albums.qrLink(a), size, design, cover, look: await this.look(a) }))
  }
  private async coverFile(a: Album) {
    const c = (await this.covers([a])).get(a.id)
    // The large picture is made last, so right after an upload only the smaller one is there.
    for (const size of c ? ['l', 'g'] : []) { const file = await this.storage.stream('media', `${c!.k}/${size}.jpg`).then(buffer, () => null); if (file) return file }
    return null
  }

  @Post(':albumId/invite') @HttpCode(200)
  async invite(@Me() me: Photographer, @AlbumParam() a: Album, @Body() body: unknown) {
    const { email } = parse(inviteInput, body)
    const url = `${env.APP_URL}/a/${a.token}/join?i=${a.inviteToken}`
    if (email) {
      const brand = await this.db.brand.findUniqueOrThrow({ where: { photographerId: me.id } })
      await this.db.subscriber.upsert({ where: { albumId_email: { albumId: a.id, email } }, create: { albumId: a.id, email, role: 'COUPLE', locale: a.locale, unsubToken: randomToken() }, update: { role: 'COUPLE' } })
      await this.notifier.send({ kind: 'coupleInvite', to: email, locale: a.locale as Locale, photographerId: me.id, replyTo: me.email, data: { album: albumTitle(a, a.locale), studio: brand.studioName, url } }, `invite-${a.id}-${email}-${Math.floor(Date.now() / 60_000)}`)
    }
    return { url }
  }
  /** Who holds the couple's access. */
  @Get(':albumId/couple')
  async couple(@AlbumParam() a: Album) { return this.db.guest.findMany({ where: { albumId: a.id, role: 'COUPLE' }, orderBy: { createdAt: 'asc' }, select: { id: true, name: true, createdAt: true } }) }
  /** Takes the access from one person. The link changes too, or they would simply open it again. The others stay in. */
  @Delete(':albumId/couple/:guestId')
  async revoke(@AlbumParam() a: Album, @Param('guestId') id: string) {
    await this.db.$transaction(async (tx) => {
      await tx.album.update({ where: { id: a.id }, data: { inviteToken: randomToken(24) } })
      const r = await tx.guest.updateMany({ where: { id: uuid(id), albumId: a.id, role: 'COUPLE' }, data: { role: 'GUEST' } })
      if (!r.count) throw notFound()
    })
  }

  /** Makes every previously shared invite and couple session useless. */
  @Post(':albumId/invite/reset') @HttpCode(200)
  async resetInvite(@AlbumParam() a: Album) {
    await this.db.$transaction([this.db.album.update({ where: { id: a.id }, data: { inviteToken: randomToken(24) } }), this.db.guest.updateMany({ where: { albumId: a.id, role: 'COUPLE' }, data: { role: 'GUEST' } })])
  }

  /** Tells the couple and subscribed guests. Repeating the same stage never sends a second letter. */
  @Post(':albumId/announce') @HttpCode(200)
  async announce(@Me() me: Photographer, @AlbumParam() a: Album, @Body() body: unknown) {
    const { stage } = parse(announceInput, body)
    if (!(await this.db.photo.count({ where: { albumId: a.id, source: 'PHOTOGRAPHER', ...VISIBLE } }))) throw badRequest('nothing_to_announce')
    await this.db.album.update({ where: { id: a.id }, data: { stage, version: { increment: 1 } } })
    const field = stage === 'PEEK' ? 'notifiedPeek' : 'notifiedFull'
    const brand = await this.db.brand.findUniqueOrThrow({ where: { photographerId: me.id } })
    const link = await this.albums.link(a)
    const subs = await this.db.subscriber.findMany({ where: { albumId: a.id, unsubscribed: false, [field]: null } })
    for (const s of subs) {
      const locale = s.locale as Locale
      const what = stage === 'PEEK' ? phrases[locale].peek : phrases[locale].full
      await this.notifier.send({ kind: s.role === 'COUPLE' ? 'albumReady' : 'guestReady', to: s.email, locale, photographerId: me.id, albumId: a.id, unsubToken: s.unsubToken, data: { album: albumTitle(a, locale), studio: brand.studioName, what, url: link + (s.role === 'COUPLE' || !canProcessFaces(me.country) || a.faceSearchMode === 'off' ? '' : '?tab=mine') } }, `${stage}-${s.id}`)
      await this.db.subscriber.updateMany({ where: { id: s.id }, data: { [field]: new Date() } })
    }
    return { sent: subs.length }
  }
}
