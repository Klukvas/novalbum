import { Body, Controller, Get, HttpCode, Post, Put, Query, Res, UseGuards } from '@nestjs/common'
import type { Album } from '@prisma/client'
import type { Response } from 'express'
import { moderateInput } from '@app/shared'
import { Db } from '../core/db'
import { parse } from '../core/errors'
import { AlbumParam, StudioGuard } from '../core/http'
import { ModerationService } from './moderation.service'
import { mediaPath } from './album.service'
import { animalOf } from '../guest/claim-name'

const filters = {
  photographer: { source: 'PHOTOGRAPHER', visibility: { not: 'QUARANTINED' } },
  guests: { source: 'GUEST', visibility: { notIn: ['QUARANTINED', 'PENDING'] } },
  pending: { visibility: 'PENDING' }, hidden: { visibility: 'HIDDEN' }, quarantine: { visibility: 'QUARANTINED' },
} as const

@Controller('api/studio/albums/:albumId')
@UseGuards(StudioGuard)
export class ModerationController {
  constructor(private readonly db: Db, private readonly moderation: ModerationService) {}

  @Get('photos')
  async photos(@AlbumParam() a: Album, @Query('filter') filter: string) {
    const where = filters[filter as keyof typeof filters] ?? filters.photographer
    const rows = await this.db.photo.findMany({ where: { albumId: a.id, status: { in: ['READY', 'PROCESSING', 'FAILED'] }, ...where } as object, orderBy: [{ sortAt: 'asc' }, { id: 'asc' }], select: { id: true, secret: true, width: true, height: true, thumbhash: true, status: true, visibility: true, faceHidden: true, filename: true, kind: true, error: true, takenAt: true, guestId: true, guest: { select: { name: true, animal: true } } } })
    return rows.map((p) => ({ id: p.id, k: mediaPath(a, p), r: p.width && p.height ? p.width / p.height : 1.5, h: p.thumbhash, status: p.status, visibility: p.visibility, faceHidden: p.faceHidden, name: p.filename, video: p.kind === 'VIDEO', error: p.error, author: p.guest?.name ?? null, guestId: p.guestId, animal: animalOf(p.guest), takenAt: p.takenAt }))
  }
  @Get('comments')
  async comments(@AlbumParam() a: Album) {
    const rows = await this.db.comment.findMany({ where: { photo: { albumId: a.id } }, orderBy: { createdAt: 'desc' }, take: 500, include: { guest: { select: { name: true, animal: true } }, photo: { select: { id: true, secret: true } } } })
    return rows.map((c) => ({ id: c.id, body: c.body, at: c.createdAt, visibility: c.visibility, author: c.guest?.name ?? null, animal: animalOf(c.guest), role: c.role, photo: { id: c.photo.id, k: mediaPath(a, c.photo) } }))
  }
  @Get('reports')
  async reports(@AlbumParam() a: Album) {
    const rows = await this.db.report.findMany({ where: { albumId: a.id, resolvedAt: null }, orderBy: { createdAt: 'desc' } })
    const photos = await this.db.photo.findMany({ where: { albumId: a.id, id: { in: rows.filter((r) => r.target === 'PHOTO').map((r) => r.targetId) } } })
    const comments = await this.db.comment.findMany({ where: { id: { in: rows.filter((r) => r.target === 'COMMENT').map((r) => r.targetId) } } })
    const groups = new Map<string, { target: string; targetId: string; reasons: { reason: string; note: string | null; at: Date }[] }>()
    for (const r of rows) { const g = groups.get(r.targetId) ?? { target: r.target, targetId: r.targetId, reasons: [] }; g.reasons.push({ reason: r.reason, note: r.note, at: r.createdAt }); groups.set(r.targetId, g) }
    return [...groups.values()].map((g) => { const p = photos.find((x) => x.id === g.targetId), c = comments.find((x) => x.id === g.targetId); return { ...g, k: p ? mediaPath(a, p) : null, body: c?.body ?? null, hidden: (p ?? c)?.visibility === 'HIDDEN' } })
  }
  @Get('decisions')
  decisions(@AlbumParam() a: Album) { return this.db.decision.findMany({ where: { albumId: a.id }, orderBy: { createdAt: 'desc' }, take: 200 }) }
  @Post('moderate') @HttpCode(200)
  moderate(@AlbumParam() a: Album, @Body() body: unknown) { return this.moderation.apply(a, parse(moderateInput, body), 'PHOTOGRAPHER') }

  @Get('selection')
  async selection(@AlbumParam() a: Album) {
    const rows = await this.db.selection.findMany({ where: { albumId: a.id }, orderBy: { photo: { sortAt: 'asc' } }, include: { photo: true } })
    return { sentAt: a.selectionSentAt, limit: a.selectionLimit, items: rows.map((s) => ({ id: s.photoId, k: mediaPath(a, s.photo), r: s.photo.width! / s.photo.height!, h: s.photo.thumbhash, name: s.photo.filename, note: s.note })) }
  }
  @Get('selection/export')
  async export(@AlbumParam() a: Album, @Query('format') format: string, @Res() res: Response) {
    const rows = await this.db.selection.findMany({ where: { albumId: a.id }, orderBy: { photo: { sortAt: 'asc' } }, include: { photo: { select: { filename: true } } } })
    const csv = format === 'csv'
    // A leading apostrophe stops spreadsheet apps from running a note as a formula.
    const cell = (v: string) => `"${(/^[=+\-@\t\r]/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"`
    const body = csv ? '\uFEFFfilename,note\r\n' + rows.map((r) => `${cell(r.photo.filename)},${cell(r.note ?? '')}`).join('\r\n') : rows.map((r) => r.photo.filename.replace(/\.[^.]+$/, '')).join(', ')
    res.setHeader('Content-Type', csv ? 'text/csv; charset=utf-8' : 'text/plain; charset=utf-8')
    res.setHeader('Content-Disposition', `attachment; filename="selection.${csv ? 'csv' : 'txt'}"`)
    res.end(body)
  }
  @Get('stats')
  stats(@AlbumParam() a: Album) { return this.db.dailyStat.findMany({ where: { albumId: a.id }, orderBy: { day: 'asc' } }) }
  @Put('selection/reopen')
  async reopen(@AlbumParam() a: Album) { await this.db.album.update({ where: { id: a.id }, data: { selectionSentAt: null, version: { increment: 1 } } }) }
}
