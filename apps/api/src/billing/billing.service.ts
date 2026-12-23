import { Injectable } from '@nestjs/common'
import type { Prisma } from '@prisma/client'
import { eventPass, limits } from '@app/config'
import type { Locale } from '@app/shared'
import { Db, isUnique, Tx } from '../core/db'
import { Quota } from '../core/quota'
import { env } from '../core/env'
import { log } from '../core/log'
import { Notifier } from '../notify/notifier'
import { PASS_PRODUCT, PaymentProvider, ProviderEvent, ProviderPass, ProviderSub } from './provider'

export type Outcome = 'applied' | 'duplicate' | 'stale' | 'ignored' | 'conflict'

@Injectable()
export class BillingService {
  constructor(private readonly db: Db, private readonly notifier: Notifier, private readonly quota: Quota, readonly provider: PaymentProvider) {}

  /** The event claim and the state change share one transaction: a crash can neither lose nor repeat an event. */
  async handle(e: ProviderEvent): Promise<Outcome> {
    let notify: (() => Promise<unknown>) | undefined, thanks: (() => Promise<unknown>) | undefined
    try {
      const outcome = await this.db.$transaction(async (tx) => {
        await tx.billingEvent.create({ data: { id: e.id, type: e.type, outcome: 'pending', payload: e.raw as Prisma.InputJsonValue } })
        const r = e.sub ? await this.apply(tx, e.sub) : e.pass ? { outcome: await this.applyPass(tx, e.pass), notify: undefined } : { outcome: 'ignored' as Outcome }
        notify = r.notify
        if (e.sub && e.type === 'subscription.paid' && (r.outcome === 'applied' || r.outcome === 'stale')) thanks = await this.rewardInviter(tx, e.sub.id)
        await tx.billingEvent.update({ where: { id: e.id }, data: { outcome: r.outcome } })
        return r.outcome
      })
      if (outcome === 'conflict') log.error({ event: e.id, sub: e.sub?.id, checkout: e.pass?.checkoutId }, e.pass ? 'billing: an album was paid for, but it is gone: needs a refund' : 'billing: account already has another live subscription')
      if (/refund|dispute/.test(e.type)) log.warn({ event: e.id, type: e.type }, 'billing: needs a manual decision')
      await notify?.(); await thanks?.()
      return outcome
    } catch (err) { if (isUnique(err)) return 'duplicate'; throw err }
  }

  /** The first payment of an invited colleague gives the inviter a month. Once per colleague, however many payments follow. */
  private async rewardInviter(tx: Tx, externalId: string) {
    const sub = await tx.subscription.findUnique({ where: { externalId } })
    if (!sub) return
    const claimed = await tx.photographer.updateMany({ where: { id: sub.photographerId, invitedById: { not: null }, inviterRewardedAt: null }, data: { inviterRewardedAt: new Date() } })
    if (!claimed.count) return
    const { invitedBy: to, brand } = await tx.photographer.findUniqueOrThrow({ where: { id: sub.photographerId }, include: { invitedBy: true, brand: true } })
    if (!to) return
    const how = await this.quota.grantMonth(tx, to.id), locale = to.locale as Locale
    return () => this.notifier.send({ kind: how === 'kept' ? 'referralKept' : 'referral', to: to.email, locale, data: { studio: brand!.studioName, url: `${env.APP_URL}/${locale}/studio/billing` } }, `referral-${sub.photographerId}`)
  }

  async apply(tx: Tx, s: ProviderSub): Promise<{ outcome: Outcome; notify?: () => Promise<unknown> }> {
    const row = (await tx.subscription.findUnique({ where: { externalId: s.id } })) ?? (s.photographerId ? await tx.subscription.findUnique({ where: { photographerId: s.photographerId } }) : null)
    if (!row) return { outcome: 'ignored' }
    await tx.$executeRaw`SELECT 1 FROM "Subscription" WHERE "photographerId" = ${row.photographerId}::uuid FOR UPDATE`
    const cur = await tx.subscription.findUniqueOrThrow({ where: { photographerId: row.photographerId }, include: { photographer: true } })
    const other = cur.externalId && cur.externalId !== s.id
    if (other && cur.status !== 'CANCELED') return { outcome: s.status === 'CANCELED' ? 'stale' : 'conflict' }
    if (!other && cur.providerUpdatedAt && s.updatedAt < cur.providerUpdatedAt) return { outcome: 'stale' }
    if (!s.planId) throw new Error(`billing: product of ${s.id} is not mapped to a plan`)
    // Grace starts once per failure and is not extended by repeated past_due events.
    const graceUntil = s.status === 'PAST_DUE' ? (cur.status === 'PAST_DUE' && cur.graceUntil ? cur.graceUntil : new Date(Date.now() + limits.graceDays * 86_400_000)) : null
    await tx.subscription.update({ where: { photographerId: cur.photographerId }, data: { planId: s.planId, status: s.status, interval: s.interval, provider: this.provider.name, externalId: s.id, customerId: s.customerId ?? cur.customerId, periodEnd: s.periodEnd, cancelAt: s.cancelAt, graceUntil, providerUpdatedAt: s.updatedAt } })
    if (s.status === 'CANCELED') await this.quota.startKept(tx, cur.photographerId, cur.cancelAt ?? new Date())
    else if (cur.status === 'TRIAL' || cur.status === 'CANCELED') await this.quota.keepRest(tx, cur.photographerId)
    await tx.album.updateMany({ where: { photographerId: cur.photographerId }, data: { version: { increment: 1 } } })
    const p = cur.photographer, locale = p.locale as Locale, url = `${env.APP_URL}/${locale}/studio/billing`
    const kind = s.status === 'PAST_DUE' && cur.status !== 'PAST_DUE' ? 'paymentFailed' : s.status === 'READ_ONLY' && cur.status !== 'READ_ONLY' ? 'readOnly' : null
    return { outcome: 'applied', notify: kind ? () => this.notifier.send({ kind, to: p.email, locale, data: { url, date: graceUntil?.toLocaleDateString(locale) } }, `${kind}-${s.id}-${s.updatedAt.getTime()}`) : undefined }
  }

  /** What is on sale, or null while the product is not set up. */
  offer() { return env.CREEM_PRODUCTS[PASS_PRODUCT] ? eventPass : null }
  /** One order opens one term exactly once, whether the webhook or the hourly check brings it. */
  async applyPass(tx: Tx, p: ProviderPass): Promise<Outcome> {
    if (!p.paid) return 'ignored'
    const row = await tx.pass.findUnique({ where: { checkoutId: p.checkoutId } }), photographerId = row?.photographerId ?? p.photographerId, albumId = row ? row.albumId : p.albumId
    if (!photographerId || !(await tx.photographer.count({ where: { id: photographerId } }))) return 'conflict'
    const known = albumId && (await tx.album.count({ where: { id: albumId, photographerId } })) ? albumId : null
    if (!row) await tx.pass.create({ data: { photographerId, albumId: known, provider: this.provider.name, checkoutId: p.checkoutId } })
    const claimed = await tx.pass.updateMany({ where: { checkoutId: p.checkoutId, paidAt: null }, data: { paidAt: new Date(), orderId: p.orderId, amount: p.amount, currency: p.currency } })
    if (!claimed.count) return 'stale'
    return known && (await this.quota.grantPass(tx, known, photographerId)) ? 'applied' : 'conflict'
  }
  /** Finds purchases whose webhook never came. Abandoned checkouts are left alone after three days. */
  async reconcilePasses() {
    const now = Date.now(), rows = await this.db.pass.findMany({ where: { paidAt: null, provider: this.provider.name, createdAt: { gt: new Date(now - 3 * 86_400_000), lt: new Date(now - 600_000) } } })
    let fixed = 0
    for (const r of rows) {
      try {
        const p = await this.provider.fetchPass(r.checkoutId)
        if (!p?.paid) continue
        const outcome = await this.db.$transaction((tx) => this.applyPass(tx, p))
        if (outcome === 'conflict') log.error({ checkout: r.checkoutId }, 'billing: an album was paid for, but it is gone: needs a refund')
        fixed++
      } catch (err) { log.error({ err, checkout: r.checkoutId }, 'billing: pass check failed') }
    }
    return { checked: rows.length, fixed }
  }

  /** Daily safety net for lost webhooks. */
  async reconcile() {
    const rows = await this.db.subscription.findMany({ where: { externalId: { not: null }, provider: this.provider.name, status: { not: 'CANCELED' } } })
    let fixed = 0
    for (const r of rows) {
      try {
        const s = await this.provider.fetch(r.externalId!)
        if (!s || (s.status === r.status && s.planId === r.planId && s.periodEnd?.getTime() === r.periodEnd?.getTime() && s.cancelAt?.getTime() === r.cancelAt?.getTime())) continue
        const res = await this.db.$transaction((tx) => this.apply(tx, { ...s, updatedAt: s.updatedAt < (r.providerUpdatedAt ?? new Date(0)) ? new Date() : s.updatedAt }))
        await res.notify?.()
        fixed++
      } catch (err) { log.error({ err, sub: r.externalId }, 'billing reconcile failed') }
    }
    return { checked: rows.length, fixed }
  }
}
