import { Injectable } from '@nestjs/common'
import type { Prisma } from '@prisma/client'
import { eventPass, limits } from '@app/config'
import type { Locale } from '@app/shared'
import { Db, isUnique, Tx } from '../core/db'
import { Quota } from '../core/quota'
import { env } from '../core/env'
import { AppError } from '../core/errors'
import { log } from '../core/log'
import { Notifier } from '../notify/notifier'
import { PASS_PRODUCT, PaymentProvider, ProviderEvent, ProviderPass, ProviderSub } from './provider'

export type Outcome = 'applied' | 'duplicate' | 'stale' | 'ignored' | 'conflict'

@Injectable()
export class BillingService {
  constructor(private readonly db: Db, private readonly notifier: Notifier, private readonly quota: Quota, readonly provider: PaymentProvider) {}

  // Serialize with apply(): a checkout completing on either side of the request must be covered.
  async requestDeletion(photographerId: string) {
    const result = await this.db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM "Subscription" WHERE "photographerId" = ${photographerId}::uuid FOR UPDATE`
      await tx.photographer.updateMany({ where: { id: photographerId, deleteAfter: null }, data: { deleteAfter: new Date(Date.now() + limits.deletionDays * 86_400_000) } })
      const p = await tx.photographer.findUniqueOrThrow({ where: { id: photographerId }, include: { subscription: true } })
      const sub = p.subscription, externalId = sub && sub.status !== 'CANCELED' ? sub.externalId : null
      if (externalId) await tx.deletionCancellation.createMany({ data: [{ photographerId, externalId, retryAt: new Date() }], skipDuplicates: true })
      return { deleteAfter: p.deleteAfter!, externalId }
    })
    if (result.externalId) await this.cancelOnce(result.externalId)
    return result
  }

  async restore(photographerId: string) {
    await this.db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM "Subscription" WHERE "photographerId" = ${photographerId}::uuid FOR UPDATE`
      const restored = await tx.photographer.updateMany({ where: { id: photographerId, deletionStartedAt: null }, data: { deleteAfter: null } })
      if (!restored.count) throw new AppError(409, 'deletion_started')
      await tx.deletionCancellation.deleteMany({ where: { photographerId } })
    })
  }

  private async queueCancellation(tx: Tx, photographerId: string, externalId: string) {
    const retryAt = new Date()
    await tx.deletionCancellation.upsert({ where: { externalId }, create: { photographerId, externalId, retryAt }, update: { retryAt } })
  }

  private async cancelOnce(externalId: string) {
    // A webhook during the provider call replaces the lease and requires a fresh check.
    const lease = new Date(Date.now() + 60_000)
    const claim = await this.db.deletionCancellation.updateMany({ where: { externalId, photographer: { deleteAfter: { not: null } }, retryAt: { lte: new Date() } }, data: { retryAt: lease } })
    if (!claim.count) return
    const renews = async () => {
      const sub = await this.provider.fetch(externalId)
      return sub && !sub.cancelAt && sub.status !== 'CANCELED'
    }
    try {
      if (await renews()) {
        if (!await this.db.deletionCancellation.count({ where: { externalId, retryAt: lease } })) return
        try { await this.provider.cancel(externalId) }
        catch (err) { if (await renews()) throw err }
      }
    } catch (err) {
      log.error({ err, externalId }, 'billing: will retry cancellation')
      await this.db.deletionCancellation.updateMany({ where: { externalId, retryAt: lease }, data: { retryAt: new Date() } })
      return
    }
    const done = await this.db.deletionCancellation.updateMany({ where: { externalId, retryAt: lease }, data: { retryAt: null } })
    if (!done.count) return 'recheck'
  }

  async verifyDeletion(photographerId: string) {
    // A portal renewal can happen after the last reconcile, even with a completed receipt.
    const ids = await this.db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM "Subscription" WHERE "photographerId" = ${photographerId}::uuid FOR UPDATE`
      await tx.$executeRaw`SELECT 1 FROM "Photographer" WHERE id = ${photographerId}::uuid FOR UPDATE`
      const owner = await tx.photographer.findFirst({ where: { id: photographerId, deleteAfter: { lte: new Date() } }, select: { subscription: { select: { externalId: true } }, cancellations: true } })
      if (!owner) return
      const ids = new Set(owner.cancellations.map((r) => r.externalId))
      if (owner.subscription?.externalId) ids.add(owner.subscription.externalId)
      for (const id of ids) await this.queueCancellation(tx, photographerId, id)
      return ids
    })
    if (!ids) return
    for (const id of ids) {
      // The scheduled_cancel webhook can arrive before cancel returns. Check once more in this job.
      if (await this.cancelOnce(id) === 'recheck') await this.cancelOnce(id)
    }
    return ids
  }

  private async includeSubscriptions(photographerId?: string) {
    // Include accounts already waiting for deletion when the worker starts.
    await this.db.$executeRaw`
      INSERT INTO "DeletionCancellation" ("photographerId", "externalId", "retryAt")
      SELECT p.id, s."externalId", to_timestamp(0) FROM "Photographer" p JOIN "Subscription" s ON s."photographerId" = p.id
      WHERE p."deleteAfter" IS NOT NULL AND (${photographerId ?? null}::uuid IS NULL OR p.id = ${photographerId ?? null}::uuid)
        AND s."externalId" IS NOT NULL AND s.status <> 'CANCELED'
        AND NOT EXISTS (SELECT 1 FROM "DeletionCancellation" c WHERE c."externalId" = s."externalId")
      FOR UPDATE OF p ON CONFLICT DO NOTHING`
  }

  async retryCancellations(photographerId?: string) {
    await this.includeSubscriptions(photographerId)
    const due = await this.db.deletionCancellation.findMany({ where: { photographerId, photographer: { deleteAfter: { not: null } }, retryAt: { lte: new Date() } } })
    for (const row of due) await this.cancelOnce(row.externalId)
    return due.length
  }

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
    const row = await tx.subscription.findUnique({ where: { externalId: s.id } })
      ?? await tx.deletionCancellation.findUnique({ where: { externalId: s.id } })
      ?? (s.photographerId ? await tx.subscription.findUnique({ where: { photographerId: s.photographerId } }) : null)
    if (!row) return { outcome: 'ignored' }
    await tx.$executeRaw`SELECT 1 FROM "Subscription" WHERE "photographerId" = ${row.photographerId}::uuid FOR UPDATE`
    const cur = await tx.subscription.findUniqueOrThrow({ where: { photographerId: row.photographerId }, include: { photographer: true } })
    const other = cur.externalId && cur.externalId !== s.id
    if (cur.photographer.deleteAfter) await this.queueCancellation(tx, cur.photographerId, s.id)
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
    // Even an unchanged snapshot can hide a portal renewal. Include additional checkouts by receipt.
    await this.includeSubscriptions()
    await this.db.deletionCancellation.updateMany({ where: { photographer: { deleteAfter: { not: null } } }, data: { retryAt: new Date() } })
    return { checked: rows.length, fixed }
  }
}
