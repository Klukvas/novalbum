import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Req, Res, UseGuards } from '@nestjs/common'
import type { Photographer } from '@prisma/client'
import * as argon2 from 'argon2'
import type { Response } from 'express'
import { type AlbumTemplate, accountInput, defaultNotify, deleteAccountInput, forgotInput, loginInput, registerInput, resetInput, tokenInput, type Locale } from '@app/shared'
import { hash, issueSigned, randomToken, verifySigned } from '../core/crypto'
import { Db, isUnique } from '../core/db'
import { env } from '../core/env'
import { AppError, badRequest, notFound, parse } from '../core/errors'
import { AppRequest, cookie, Me, SESSION, StudioGuard } from '../core/http'
import { Quota } from '../core/quota'
import { RedisService } from '../core/redis'
import { FacesService } from '../faces/faces.service'
import { Notifier } from '../notify/notifier'
import { BillingService } from '../billing/billing.service'
import { canProcessFaces } from './eu'

const DAYS = 60
// Compared against when the account does not exist, so timing does not reveal registered emails.
const decoy = argon2.hash('decoy-password')

@Controller('api/auth')
export class AuthController {
  constructor(private readonly db: Db, private readonly redis: RedisService, private readonly notifier: Notifier, private readonly quota: Quota, private readonly billing: BillingService, private readonly faces: FacesService) {}

  private async open(id: string, res: Response) {
    const token = issueSigned()
    await this.db.session.create({ data: { id: hash(token), photographerId: id, expiresAt: new Date(Date.now() + DAYS * 86_400_000) } })
    res.cookie(SESSION, token, cookie(DAYS))
  }
  private async mailToken(p: Photographer, kind: 'verify' | 'reset', hours: number) {
    const token = randomToken()
    await this.db.authToken.create({ data: { id: hash(token), photographerId: p.id, kind, expiresAt: new Date(Date.now() + hours * 3_600_000) } })
    // A host gets no enquiries, so their letter does not promise any.
    await this.notifier.send({ kind, to: p.email, locale: p.locale as Locale, data: { url: `${env.APP_URL}/${p.locale}/${kind}?token=${token}`, host: p.kind === 'EVENT' ? 1 : undefined } }, `${kind}-${hash(token)}`)
  }

  @Post('register')
  async register(@Body() body: unknown, @Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    const v = parse(registerInput, body)
    if (env.LEGAL_PUBLISHED && (!env.LEGAL_DATE || v.termsVersion !== env.LEGAL_DATE)) throw new AppError(409, 'terms_changed')
    const terms = env.LEGAL_PUBLISHED ? { termsAcceptedAt: new Date(), termsVersion: env.LEGAL_DATE } : {}
    await this.redis.limit('register', [req.ip], 10, 3600)
    const passwordHash = await argon2.hash(v.password)
    const invitedBy = v.ref ? await this.db.photographer.findUnique({ where: { refCode: v.ref }, select: { id: true } }) : null
    let p: Photographer
    try {
      p = await this.db.photographer.create({ data: { ...terms, email: v.email, passwordHash, locale: v.locale, country: v.country, notify: defaultNotify, invitedById: invitedBy?.id, kind: v.kind ?? null, brand: { create: { studioName: v.studio, leadMode: v.own || v.kind === 'EVENT' ? 'OFF' : 'FORM' } }, subscription: { create: { planId: 'trial' } } } })
    } catch (e) { if (isUnique(e)) throw new AppError(409, 'email_taken'); throw e }
    await this.open(p.id, res)
    await this.mailToken(p, 'verify', 72)
  }

  @Post('login') @HttpCode(200)
  async login(@Body() body: unknown, @Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    const v = parse(loginInput, body)
    await this.redis.limit('login', [req.ip], 30, 900)
    await this.redis.limit('login-email', [v.email], 10, 900)
    const p = await this.db.photographer.findUnique({ where: { email: v.email } })
    const ok = await argon2.verify(p?.passwordHash ?? (await decoy), v.password)
    if (!p || !ok) throw new AppError(401, 'wrong_credentials')
    await this.open(p.id, res)
  }

  @Post('logout') @HttpCode(200)
  async logout(@Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    const token = verifySigned(req.cookies?.[SESSION])
    if (token) await this.db.session.deleteMany({ where: { id: hash(token) } })
    res.clearCookie(SESSION, { path: '/' })
  }

  /** Always succeeds, so it cannot be used to probe for accounts. */
  @Post('forgot') @HttpCode(200)
  async forgot(@Body() body: unknown, @Req() req: AppRequest) {
    const v = parse(forgotInput, body)
    await this.redis.limit('forgot', [req.ip, v.email], 5, 3600)
    const p = await this.db.photographer.findUnique({ where: { email: v.email } })
    if (p) await this.mailToken(p, 'reset', 1)
  }
  /** An invited colleague gets the free month once the address is real. */
  private async welcome(id: string) {
    await this.db.$transaction(async (tx) => {
      const claimed = await tx.photographer.updateMany({ where: { id, invitedById: { not: null }, inviteeRewardedAt: null }, data: { inviteeRewardedAt: new Date() } })
      if (claimed.count) await this.quota.grantMonth(tx, id)
    })
  }
  /** Name of the inviter for the sign-up page. */
  @Get('invite/:code')
  async invite(@Param('code') code: string) {
    const p = await this.db.photographer.findUnique({ where: { refCode: code }, include: { brand: true } })
    if (!p) throw notFound()
    return { studio: p.brand!.studioName }
  }
  private async consume(token: string, kind: string) {
    const id = hash(token)
    const used = await this.db.authToken.updateMany({ where: { id, kind, usedAt: null, expiresAt: { gt: new Date() } }, data: { usedAt: new Date() } })
    if (!used.count) throw badRequest('link_expired')
    return (await this.db.authToken.findUniqueOrThrow({ where: { id } })).photographerId
  }
  @Post('reset') @HttpCode(200)
  async reset(@Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const v = parse(resetInput, body)
    const id = await this.consume(v.token, 'reset')
    await this.db.$transaction([this.db.photographer.update({ where: { id }, data: { passwordHash: await argon2.hash(v.password), emailVerifiedAt: new Date() } }), this.db.session.deleteMany({ where: { photographerId: id } }), this.db.appKey.deleteMany({ where: { photographerId: id } })])
    await this.welcome(id)
    await this.open(id, res)
  }
  @Post('verify') @HttpCode(200)
  async verify(@Body() body: unknown) {
    const id = await this.consume(parse(tokenInput, body).token, 'verify')
    await this.db.photographer.update({ where: { id }, data: { emailVerifiedAt: new Date() } })
    await this.welcome(id)
  }
  @Post('verify/resend') @UseGuards(StudioGuard) @HttpCode(200)
  async resend(@Me() me: Photographer) {
    await this.redis.limit('verify', [me.id], 3, 3600)
    if (!me.emailVerifiedAt) await this.mailToken(me, 'verify', 72)
  }

  @Get('me') @UseGuards(StudioGuard)
  async me(@Me() me: Photographer) {
    const [brand, q, newLeads, plans, invited, paid, faceAlbums] = await Promise.all([
      this.db.brand.findUniqueOrThrow({ where: { photographerId: me.id } }), this.quota.for(me.id),
      this.db.lead.count({ where: { photographerId: me.id, status: 'NEW' } }), this.db.plan.findMany({ where: { active: true }, orderBy: { sort: 'asc' } }),
      this.db.photographer.count({ where: { invitedById: me.id } }), this.db.photographer.count({ where: { invitedById: me.id, inviterRewardedAt: { not: null } } }),
      this.db.album.count({ where: { photographerId: me.id, faceSearchMode: { not: 'off' } } }),
    ])
    return {
      id: me.id, email: me.email, kind: me.kind, verified: !!me.emailVerifiedAt, locale: me.locale, country: me.country, notify: { ...defaultNotify, ...(me.notify as object) }, deleteAfter: me.deleteAfter, newLeads,
      template: (me.template as AlbumTemplate | null) && { savedAt: (me.template as AlbumTemplate).savedAt, locale: (me.template as AlbumTemplate).locale ?? me.locale },
      brand: { ...brand, logo: brand.logoKey ? `${env.MEDIA_URL}/${brand.logoKey}` : null },
      facesAvailable: canProcessFaces(me.country), faceAlbums, facesEnabled: env.FACES_ENABLED, facesEu: env.FACES_EU_ENABLED,
      plan: { id: q.plan.id, name: q.plan.name, bytes: q.plan.bytes, albums: q.plan.albums, customDomain: q.plan.customDomain, status: q.sub.status, interval: q.sub.interval, readOnly: q.readOnly, graceUntil: q.graceUntil, bonusUntil: q.bonusUntil, periodEnd: q.sub.periodEnd, cancelAt: q.sub.cancelAt, hasCustomer: !!q.sub.customerId, subscribed: !!q.sub.externalId && q.sub.status !== 'CANCELED' },
      referral: { link: `${env.APP_URL}/${me.locale}/register?ref=${me.refCode}`, invited, paid, kept: me.bonusMonths },
      usedBytes: q.usedBytes, albums: q.albums, paidAlbums: q.paidAlbums, plans, yearly: process.env.YEARLY_BILLING === 'true', onboarded: q.albums + q.paidAlbums > 0, pass: this.billing.offer(),
    }
  }
  @Put('me') @UseGuards(StudioGuard)
  async update(@Me() me: Photographer, @Body() body: unknown) {
    // The kind only changes what the studio shows, so it is saved on its own and never touches faces, plans or limits.
    const { kind, ...rest } = parse(accountInput, body)
    if (kind) await this.db.photographer.update({ where: { id: me.id }, data: { kind } })
    if (Object.keys(rest).length) await this.faces.updateAccount(me.id, rest)
  }

  @Delete('me') @UseGuards(StudioGuard)
  async remove(@Me() me: Photographer, @Body() body: unknown) {
    if (!(await argon2.verify(me.passwordHash, parse(deleteAccountInput, body).password))) throw new AppError(401, 'wrong_credentials')
    const { deleteAfter, externalId } = await this.billing.requestDeletion(me.id)
    const locale = me.locale as Locale
    await this.notifier.send({ kind: 'deletion', to: me.email, locale, data: { subscribed: externalId ? 1 : undefined, date: deleteAfter.toLocaleDateString(me.locale), url: `${env.APP_URL}/${me.locale}/studio/settings` } }, `deletion-${me.id}-${deleteAfter.getTime()}`)
    return { deleteAfter }
  }
  @Post('me/restore') @UseGuards(StudioGuard) @HttpCode(200)
  async restore(@Me() me: Photographer) { await this.billing.restore(me.id) }
}
