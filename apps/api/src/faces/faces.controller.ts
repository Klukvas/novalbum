import { Controller, Delete, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common'
import type { Album, Guest } from '@prisma/client'
import { FACE_CONSENT_VERSION, locale } from '@app/shared'
import { Db } from '../core/db'
import { AppError, badRequest, uuid } from '../core/errors'
import { AlbumParam, AppRequest, GuestGuard, GuestParam } from '../core/http'
import { RedisService } from '../core/redis'
import { FacesService } from './faces.service'

@Controller('api/g/:token/faces')
@UseGuards(GuestGuard)
export class FacesController {
  constructor(private readonly faces: FacesService, private readonly redis: RedisService, private readonly db: Db) {}
  private async check(a: Album, g: Guest, req: AppRequest, kind: 'SEARCH' | 'HIDE') {
    if (g.under16 || !await this.faces.active(a.id)) throw new AppError(403, 'faces_off')
    // Explicit consent travels with every selfie, it is never assumed from an earlier one.
    const version = req.headers['x-biometric-version'], language = locale.safeParse(req.headers['x-biometric-locale'] ?? a.locale)
    if (req.headers['x-biometric-consent'] !== 'yes' || (version !== undefined && version !== FACE_CONSENT_VERSION) || !language.success) throw badRequest('faces_consent')
    await this.redis.limit('faces', [g.id], 10, 3600)
    await this.redis.limit('faces-ip', [`${a.id}:${req.ip}`], 300, 3600)
    await this.db.faceConsent.create({ data: { albumId: a.id, guestId: g.id, kind, version: version ?? '1', locale: language.data } })
  }
  @Post('search') @HttpCode(200)
  async search(@AlbumParam() a: Album, @GuestParam() g: Guest, @Req() req: AppRequest) { await this.check(a, g, req, 'SEARCH'); return this.faces.search(a, g, req.body) }
  @Post('hide') @HttpCode(200)
  async hide(@AlbumParam() a: Album, @GuestParam() g: Guest, @Req() req: AppRequest) { await this.check(a, g, req, 'HIDE'); return this.faces.hideMe(a, g, req.body) }
  @Delete('matches/:id')
  reject(@GuestParam() g: Guest, @Param('id') id: string) { return this.faces.reject(g, uuid(id)) }
  @Delete()
  forget(@GuestParam() g: Guest) { return this.faces.forget(g) }
}
