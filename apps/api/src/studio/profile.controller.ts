import { Body, Controller, Get, Header, Param, Post, Put, Query, Req, UseGuards } from '@nestjs/common'
import type { Album, Photographer } from '@prisma/client'
import { leadInput, profileInput, type Locale } from '@app/shared'
import { Db } from '../core/db'
import { env } from '../core/env'
import { notFound, parse } from '../core/errors'
import { AlbumParam, AppRequest, Me, StudioGuard } from '../core/http'
import { RedisService } from '../core/redis'
import { phrases } from '../notify/copy'
import { Notifier, wants } from '../notify/notifier'
import { ProfileService } from './profile.service'

@Controller('api/studio/profile')
@UseGuards(StudioGuard)
export class ProfileController {
  constructor(private readonly profiles: ProfileService) {}
  @Get() mine(@Me() me: Photographer) { return this.profiles.mine(me) }
  @Get('preview') preview(@Me() me: Photographer) { return this.profiles.preview(me) }
  @Get('albums/:albumId/photos') choice(@AlbumParam() a: Album) { return this.profiles.choice(a.id) }
  @Put()
  async save(@Me() me: Photographer, @Body() body: unknown) { await this.profiles.save(me, parse(profileInput, body)); return this.profiles.mine(me) }
}

@Controller('api')
export class PublicProfileController {
  constructor(private readonly db: Db, private readonly redis: RedisService, private readonly notifier: Notifier, private readonly profiles: ProfileService) {}

  /** For the sitemap. */
  @Get('profiles') @Header('Cache-Control', 'public, max-age=300')
  list(@Query('page') page: string | undefined) { return this.profiles.list(Math.min(1000, Math.max(1, Math.floor(Number(page)) || 1))) }

  @Get('s/:slug') page(@Param('slug') slug: string) { return this.profiles.page(slug) }

  @Post('s/:slug/leads')
  async lead(@Param('slug') slug: string, @Body() body: unknown, @Req() req: AppRequest) {
    const { consent: _, eventDate, ...v } = parse(leadInput, body), owner = await this.profiles.owner(slug), locale = owner.locale as Locale
    if (owner.brand!.leadMode !== 'FORM') throw notFound()
    // The address is open to everyone, unlike an album, so the studio has a ceiling of its own.
    await this.redis.limit('lead', [`s:${owner.id}:${req.ip}`], 5, 3600)
    await this.redis.limit('lead-profile', [owner.id], 60, 3600)
    const lead = await this.db.lead.create({ data: { ...v, eventDate: eventDate ? new Date(eventDate) : null, photographerId: owner.id, source: 'PROFILE' } })
    if (wants(owner.notify, 'leads')) await this.notifier.send({ kind: 'lead', to: owner.email, locale, replyTo: v.contact.includes('@') ? v.contact : undefined, data: { name: v.name, contact: v.contact, details: [v.eventType, eventDate, phrases[locale].profile].filter(Boolean).join(', '), message: v.message ?? '', url: `${env.APP_URL}/${locale}/studio/leads` } }, `lead-${lead.id}`)
  }
}
