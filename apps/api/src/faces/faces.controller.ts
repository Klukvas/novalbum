import { Controller, Delete, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common'
import type { Album, Guest, Photographer } from '@prisma/client'
import { Db } from '../core/db'
import { env } from '../core/env'
import { AppError, badRequest, uuid } from '../core/errors'
import { AlbumParam, AppRequest, GuestGuard, GuestParam } from '../core/http'
import { RedisService } from '../core/redis'
import { isEu } from '../studio/eu'
import { FacesService } from './faces.service'

@Controller('api/g/:token/faces')
@UseGuards(GuestGuard)
export class FacesController {
  constructor(private readonly faces: FacesService, private readonly redis: RedisService, private readonly db: Db) {}
  private async check(a: Album, g: Guest, req: AppRequest) {
    const owner: Photographer = await this.db.photographer.findUniqueOrThrow({ where: { id: a.photographerId } })
    if (a.faceSearchMode !== 'A' || (!env.FACES_EU_ENABLED && isEu(owner.country))) throw new AppError(403, 'faces_off')
    // Explicit consent travels with every selfie, it is never assumed from an earlier one.
    if (req.headers['x-biometric-consent'] !== 'yes') throw badRequest('faces_consent')
    await this.redis.limit('faces', [g.id], 10, 3600)
    await this.redis.limit('faces-ip', [`${a.id}:${req.ip}`], 300, 3600)
  }
  @Post('search') @HttpCode(200)
  async search(@AlbumParam() a: Album, @GuestParam() g: Guest, @Req() req: AppRequest) { await this.check(a, g, req); return this.faces.search(a, g, req.body) }
  @Post('hide') @HttpCode(200)
  async hide(@AlbumParam() a: Album, @GuestParam() g: Guest, @Req() req: AppRequest) { await this.check(a, g, req); return this.faces.hideMe(a, g, req.body) }
  @Delete('matches/:id')
  reject(@GuestParam() g: Guest, @Param('id') id: string) { return this.faces.reject(g, uuid(id)) }
  @Delete()
  forget(@GuestParam() g: Guest) { return this.faces.forget(g) }
}
