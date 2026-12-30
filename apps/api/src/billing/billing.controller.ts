import { Body, Controller, Headers, HttpCode, Post, Req, UseGuards } from '@nestjs/common'
import type { Album, Photographer } from '@prisma/client'
import { checkoutInput } from '@app/shared'
import { Db } from '../core/db'
import { env } from '../core/env'
import { AppError, badRequest, notFound, parse } from '../core/errors'
import { AlbumParam, AppRequest, Me, StudioGuard } from '../core/http'
import { Quota } from '../core/quota'
import { BillingService } from './billing.service'
import { FakeProvider } from './fake'

@Controller('api')
export class BillingController {
  constructor(private readonly billing: BillingService, private readonly db: Db, private readonly quota: Quota) {}

  @Post('webhooks/billing') @HttpCode(200)
  async webhook(@Req() req: AppRequest, @Headers('creem-signature') signature?: string) {
    if (!req.rawBody) throw badRequest('invalid_input')
    return { outcome: await this.billing.handle(this.billing.provider.parseWebhook(req.rawBody, signature)) }
  }

  @Post('studio/billing/checkout') @HttpCode(200) @UseGuards(StudioGuard)
  async checkout(@Me() me: Photographer, @Body() body: unknown) {
    if (me.deleteAfter) throw new AppError(409, 'deletion_pending')
    const v = parse(checkoutInput, body)
    const plan = await this.db.plan.findFirst({ where: { id: v.planId, active: true, priceMonth: { gt: 0 } } })
    if (!plan) throw notFound()
    if (v.interval === 'year' && process.env.YEARLY_BILLING !== 'true') throw badRequest('invalid_input')
    const sub = await this.db.subscription.findUniqueOrThrow({ where: { photographerId: me.id } })
    if (sub.externalId && sub.status !== 'CANCELED') {
      if (sub.planId === plan.id && sub.interval === v.interval) throw new AppError(409, 'same_plan')
      const q = await this.quota.for(me.id)
      if (q.usedBytes > plan.bytes) throw new AppError(409, 'plan_too_small')
      await this.billing.provider.change(sub.externalId, plan.id, v.interval)
      return { changed: true }
    }
    return { url: await this.billing.provider.checkout({ photographerId: me.id, email: me.email, planId: plan.id, interval: v.interval, successUrl: `${env.APP_URL}/${me.locale}/studio/billing?paid=1` }) }
  }
  /** One payment for one album. The album itself changes only when the provider confirms. */
  @Post('studio/albums/:albumId/pass') @HttpCode(200) @UseGuards(StudioGuard)
  async pass(@Me() me: Photographer, @AlbumParam() a: Album) {
    if (me.deleteAfter) throw new AppError(409, 'deletion_pending')
    if (!this.billing.offer()) throw new AppError(503, 'billing_unavailable')
    const c = await this.billing.provider.checkoutPass({ photographerId: me.id, albumId: a.id, email: me.email, successUrl: `${env.APP_URL}/${me.locale}/studio/albums/${a.id}?paid=1` })
    await this.db.pass.upsert({ where: { checkoutId: c.id }, create: { photographerId: me.id, albumId: a.id, provider: this.billing.provider.name, checkoutId: c.id }, update: {} })
    return { url: c.url }
  }
  @Post('studio/billing/cancel') @HttpCode(200) @UseGuards(StudioGuard)
  async cancel(@Me() me: Photographer) {
    const sub = await this.db.subscription.findUniqueOrThrow({ where: { photographerId: me.id } })
    if (!sub.externalId || sub.status === 'CANCELED') throw badRequest('no_subscription')
    await this.billing.provider.cancel(sub.externalId)
  }
  @Post('studio/billing/portal') @HttpCode(200) @UseGuards(StudioGuard)
  async portal(@Me() me: Photographer) {
    const sub = await this.db.subscription.findUniqueOrThrow({ where: { photographerId: me.id } })
    if (!sub.customerId) throw badRequest('no_subscription')
    return { url: await this.billing.provider.portal(sub.customerId) }
  }

  private fake() { if (env.BILLING_DRIVER !== 'fake' || !(this.billing.provider instanceof FakeProvider)) throw notFound(); return this.billing.provider }
  @Post('fake-billing/pay') @HttpCode(200)
  async pay(@Body() body: { id?: string }) { return { url: await this.fake().pay(String(body.id)) } }
  @Post('fake-billing/simulate') @HttpCode(200) @UseGuards(StudioGuard)
  async simulate(@Me() me: Photographer, @Body() body: { event?: string }) {
    const sub = await this.db.subscription.findUniqueOrThrow({ where: { photographerId: me.id } })
    if (!sub.externalId || !['past_due', 'paid', 'unpaid', 'canceled'].includes(String(body.event))) throw badRequest('invalid_input')
    await this.fake().simulate(sub.externalId, body.event as 'paid')
  }
}
