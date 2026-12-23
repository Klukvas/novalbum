import { Body, Controller, Delete, Get, Param, Post, Put, Req, UseGuards } from '@nestjs/common'
import type { Photographer } from '@prisma/client'
import sharp from 'sharp'
import { brandInput, leadStatus } from '@app/shared'
import { randomToken } from '../core/crypto'
import { Db, isUnique } from '../core/db'
import { env } from '../core/env'
import { AppError, badRequest, parse, uuid, notFound } from '../core/errors'
import { AppRequest, Me, StudioGuard } from '../core/http'
import { Quota } from '../core/quota'
import { Storage } from '../core/storage'

@Controller('api/studio')
@UseGuards(StudioGuard)
export class BrandController {
  constructor(private readonly db: Db, private readonly storage: Storage, private readonly quota: Quota) {}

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
  }
  /** Body is the raw image. It is always re-encoded, so nothing uploaded is ever served as is. */
  @Post('brand/logo')
  async logo(@Me() me: Photographer, @Req() req: AppRequest) {
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw badRequest('unsupported_file')
    let out: Buffer
    try { out = await sharp(req.body, { limitInputPixels: 40_000_000, density: 200 }).resize({ width: 640, height: 240, fit: 'inside', withoutEnlargement: true }).png({ compressionLevel: 9 }).toBuffer() } catch { throw badRequest('unsupported_file') }
    const logoKey = `logos/${me.id}/${randomToken(9)}.png`
    await this.storage.put('media', logoKey, out, 'image/png')
    const old = await this.db.brand.findUniqueOrThrow({ where: { photographerId: me.id } })
    await this.db.brand.update({ where: { photographerId: me.id }, data: { logoKey } })
    if (old.logoKey) await this.storage.remove('media', [old.logoKey])
    return { logo: `${env.MEDIA_URL}/${logoKey}` }
  }
  @Delete('brand/logo')
  async removeLogo(@Me() me: Photographer) {
    const old = await this.db.brand.findUniqueOrThrow({ where: { photographerId: me.id } })
    await this.db.brand.update({ where: { photographerId: me.id }, data: { logoKey: null } })
    if (old.logoKey) await this.storage.remove('media', [old.logoKey])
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
  @Delete('leads/:id')
  async deleteLead(@Me() me: Photographer, @Param('id') id: string) { await this.db.lead.deleteMany({ where: { id: uuid(id), photographerId: me.id } }) }
}
