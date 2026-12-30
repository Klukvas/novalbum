import { Body, Controller, Delete, Get, Param, Post, Put, Query, Req, UseGuards } from '@nestjs/common'
import type { Photographer } from '@prisma/client'
import sharp from 'sharp'
import { brandInput, leadStatus, reportPeriod } from '@app/shared'
import { randomToken } from '../core/crypto'
import { Cdn } from '../core/cdn'
import { Db, isUnique } from '../core/db'
import { env } from '../core/env'
import { AppError, badRequest, parse, uuid, notFound } from '../core/errors'
import { AppRequest, Me, StudioGuard } from '../core/http'
import { Quota } from '../core/quota'
import { Storage } from '../core/storage'

@Controller('api/studio')
@UseGuards(StudioGuard)
export class BrandController {
  constructor(private readonly db: Db, private readonly storage: Storage, private readonly quota: Quota, private readonly cdn: Cdn) {}

  @Put('brand')
  async update(@Me() me: Photographer, @Body() body: unknown) {
    const v = parse(brandInput, body)
    if (v.leadMode === 'LINK' && !v.leadUrl) throw badRequest('invalid_input', { fields: ['leadUrl'] })
    const now = await this.db.brand.findUniqueOrThrow({ where: { photographerId: me.id } }), moved = (v.customDomain ?? null) !== now.customDomain
    if (v.customDomain && moved && !(await this.quota.for(me.id)).plan.customDomain) throw new AppError(402, 'plan_required')
    if (v.customDomain && (v.customDomain === new URL(env.APP_URL).hostname || env.APP_URL.endsWith(`.${v.customDomain}`))) throw badRequest('invalid_input', { fields: ['customDomain'] })
    try { await this.db.brand.update({ where: { photographerId: me.id }, data: { ...v, accent: v.accent ?? null, linkUrl: v.linkUrl ?? null, leadUrl: v.leadUrl ?? null, customDomain: v.customDomain ?? null, ...(moved && { domainReadyAt: null }) } }) }
    catch (e) { if (isUnique(e)) throw new AppError(409, 'domain_taken'); throw e }
    await this.db.album.updateMany({ where: { photographerId: me.id }, data: { version: { increment: 1 } } })
    await this.db.profile.updateMany({ where: { photographerId: me.id }, data: { updatedAt: new Date() } })
  }
  /** Body is the raw image. It is always re-encoded, so nothing uploaded is ever served as is. */
  @Post('brand/logo')
  async logo(@Me() me: Photographer, @Req() req: AppRequest) {
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw badRequest('unsupported_file')
    let out: Buffer
    try { out = await sharp(req.body, { limitInputPixels: 40_000_000, density: 200 }).resize({ width: 640, height: 240, fit: 'inside', withoutEnlargement: true }).png({ compressionLevel: 9 }).toBuffer() } catch { throw badRequest('unsupported_file') }
    const logoKey = `logos/${me.id}/${randomToken(9)}.png`
    await this.storage.put('media', logoKey, out, 'image/png')
    const old = await this.db.$transaction(async (tx) => {
      const [owner] = await tx.$queryRaw<Pick<Photographer, 'deletionStartedAt'>[]>`SELECT "deletionStartedAt" FROM "Photographer" WHERE id = ${me.id}::uuid FOR UPDATE`
      if (!owner || owner.deletionStartedAt) return null
      const previous = await tx.brand.findUniqueOrThrow({ where: { photographerId: me.id } })
      await tx.brand.update({ where: { photographerId: me.id }, data: { logoKey } })
      return previous
    })
    if (!old) {
      await this.storage.remove('media', [logoKey])
      throw new AppError(409, 'deletion_started')
    }
    if (old.logoKey) { await this.storage.remove('media', [old.logoKey]); await this.cdn.forget(old.logoKey) }
    return { logo: `${env.MEDIA_URL}/${logoKey}` }
  }
  @Delete('brand/logo')
  async removeLogo(@Me() me: Photographer) {
    const old = await this.db.brand.findUniqueOrThrow({ where: { photographerId: me.id } })
    await this.db.brand.update({ where: { photographerId: me.id }, data: { logoKey: null } })
    if (old.logoKey) { await this.storage.remove('media', [old.logoKey]); await this.cdn.forget(old.logoKey) }
  }

  @Get('leads')
  async leads(@Me() me: Photographer) {
    const rows = await this.db.lead.findMany({ where: { photographerId: me.id }, orderBy: { createdAt: 'desc' }, take: 1000, include: { album: { select: { id: true, nameA: true, nameB: true } } } })
    return rows
  }
  @Put('leads/:id')
  async setLead(@Me() me: Photographer, @Param('id') id: string, @Body() body: unknown) {
    const r = await this.db.lead.updateMany({ where: { id: uuid(id), photographerId: me.id }, data: parse(leadStatus, body) })
    if (!r.count) throw notFound()
  }
  /** What the albums brought: from guests to signed contracts. */
  @Get('report')
  async report(@Me() me: Photographer, @Query() query: unknown) {
    const { period } = parse(reportPeriod, query), from = period === 'all' ? new Date(0) : new Date(Date.now() - (period === 'year' ? 365 : 30) * 86_400_000), mine = { photographerId: me.id, deletedAt: null }
    const [albums, stats, uploads, leads] = await Promise.all([
      this.db.album.findMany({ where: mine, select: { id: true, nameA: true, nameB: true, eventDate: true }, orderBy: { eventDate: 'desc' } }),
      this.db.dailyStat.groupBy({ by: ['albumId'], where: { album: mine, day: { gte: from } }, _sum: { views: true, visitors: true } }),
      this.db.photo.groupBy({ by: ['albumId'], where: { album: mine, source: 'GUEST', status: 'READY', readyAt: { gte: from } }, _count: true }),
      this.db.lead.findMany({ where: { photographerId: me.id, createdAt: { gte: from } }, select: { albumId: true, status: true, amount: true, currency: true } }),
    ])
    const sums = (rows: typeof leads) => { const m = new Map<string, number>(); for (const r of rows) if (r.status === 'WON' && r.amount && r.currency) m.set(r.currency, (m.get(r.currency) ?? 0) + r.amount); return [...m].map(([currency, amount]) => ({ currency, amount })) }
    const count = (rows: typeof leads) => ({ leads: rows.length, won: rows.filter((r) => r.status === 'WON').length, sums: sums(rows) })
    const rows = albums.map((a) => { const s = stats.find((x) => x.albumId === a.id)?._sum; return { ...a, visitors: s?.visitors ?? 0, views: s?.views ?? 0, uploads: uploads.find((x) => x.albumId === a.id)?._count ?? 0, ...count(leads.filter((x) => x.albumId === a.id)) } })
    const total = (k: 'visitors' | 'views' | 'uploads') => rows.reduce((n, r) => n + r[k], 0)
    return { period, total: { visitors: total('visitors'), views: total('views'), uploads: total('uploads'), ...count(leads) }, albums: rows.filter((r) => r.visitors || r.views || r.uploads || r.leads) }
  }
  @Delete('leads/:id')
  async deleteLead(@Me() me: Photographer, @Param('id') id: string) { await this.db.lead.deleteMany({ where: { id: uuid(id), photographerId: me.id } }) }
}
