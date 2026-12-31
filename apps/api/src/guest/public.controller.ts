import { Body, Controller, Get, HttpCode, Param, Post, Query, Req } from '@nestjs/common'
import { noticeInput, qrStyle, type Locale } from '@app/shared'
import { brand } from '@app/config'
import { Db } from '../core/db'
import { env } from '../core/env'
import { notFound, parse } from '../core/errors'
import { AppRequest, expired } from '../core/http'
import { RedisService } from '../core/redis'
import { Notifier } from '../notify/notifier'
import { Quota } from '../core/quota'
import { BillingService } from '../billing/billing.service'
import { AlbumService } from '../studio/album.service'
import { toItem } from './guest.controller'

@Controller('api')
export class PublicController {
  constructor(private readonly db: Db, private readonly redis: RedisService, private readonly notifier: Notifier, private readonly albums: AlbumService, private readonly quota: Quota, private readonly billing: BillingService) {}

  @Get('plans')
  plans() { return this.db.plan.findMany({ where: { active: true }, orderBy: { sort: 'asc' }, select: { id: true, name: true, priceMonth: true, priceYear: true, currency: true, bytes: true, albums: true, customDomain: true, fullBranding: true } }) }

  /** The one-time price, or null while it is not on sale. */
  @Get('plans/event')
  event() { return { offer: this.billing.offer() } }

  /** Feed for the projector screen. Only published photos, newest guests last. */
  @Get('live/:token')
  async live(@Param('token') token: string, @Query('mode') mode: string) {
    const a = await this.db.album.findUnique({ where: { liveToken: token }, include: { photographer: { include: { brand: true } } } })
    if (!a || a.deletedAt || expired(a)) throw notFound()
    const source = mode === 'photographer' ? 'PHOTOGRAPHER' : mode === 'guests' ? 'GUEST' : undefined
    const rows = await this.db.photo.findMany({ where: { albumId: a.id, kind: 'PHOTO', status: 'READY', visibility: 'VISIBLE', faceHidden: false, source }, orderBy: { readyAt: 'desc' }, take: 400 })
    // The saved look, resolved: a logo only as the studio's public picture, none left means initials, as qr.svg does.
    const look = a.qrStyle ? qrStyle.safeParse(a.qrStyle) : null, logoKey = a.photographer.brand!.logoKey
    const qr = look?.success ? { style: look.data.centre === 'logo' && !logoKey ? { ...look.data, centre: 'initials' as const } : look.data, logo: look.data.centre === 'logo' && logoKey ? `${env.MEDIA_URL}/${logoKey}` : null } : null
    return { nameA: a.nameA, nameB: a.nameB, eventDate: a.eventDate, locale: a.locale, link: this.albums.qrLink(a), studio: a.photographer.brand!.studioName, fontPair: a.photographer.brand!.fontPair, qr, items: rows.reverse().map((p) => ({ ...toItem(a, p), guest: p.source === 'GUEST' })) }
  }

  @Post('unsubscribe/:token') @HttpCode(200)
  async unsubscribe(@Param('token') token: string) { await this.db.subscriber.deleteMany({ where: { unsubToken: token, unsubscribed: false } }) }

  /** DSA notice and action. Stored first, then both sides get a letter. */
  @Post('legal/notice')
  async notice(@Body() body: unknown, @Req() req: AppRequest) {
    const { goodFaith: _, ...v } = parse(noticeInput, body)
    await this.redis.limit('notice', [req.ip], 10, 3600)
    const token = /\/a\/([\w-]+)/.exec(v.url)?.[1]
    const album = token ? await this.db.album.findUnique({ where: { token } }) : null
    const n = await this.db.legalNotice.create({ data: { ...v, albumId: album?.id } })
    const locale = (album?.locale ?? 'en') as Locale
    await this.notifier.send({ kind: 'notice', to: v.email, locale, data: { id: n.id } }, `notice-${n.id}`)
    await this.notifier.send({ kind: 'report', to: brand.abuseEmail, locale: 'en', replyTo: v.email, data: { album: v.url, target: 'page', note: `${n.id}: ${v.reason}`, url: v.url } }, `notice-abuse-${n.id}`)
    return { id: n.id }
  }

  /** Asked by the edge proxy before it requests a certificate for a studio domain. */
  @Get('internal/domain')
  async domain(@Query('domain') domain: string) {
    if (domain === new URL(env.APP_URL).hostname) return
    const b = await this.db.brand.findFirst({ where: { customDomain: String(domain).toLowerCase() } })
    if (!b || !(await this.quota.for(b.photographerId)).plan.customDomain) throw notFound()
    // The question itself means that DNS already leads here.
    if (!b.domainReadyAt) await this.db.brand.update({ where: { photographerId: b.photographerId }, data: { domainReadyAt: new Date() } })
  }
}
