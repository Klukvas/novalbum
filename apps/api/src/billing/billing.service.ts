import { Injectable } from '@nestjs/common'
import type { Prisma } from '@prisma/client'
import { limits } from '@app/config'
import type { Locale } from '@app/shared'
import { Db, isUnique, Tx } from '../core/db'
import { env } from '../core/env'
import { log } from '../core/log'
import { Notifier } from '../notify/notifier'
import { PaymentProvider, ProviderEvent, ProviderSub } from './provider'

export type Outcome = 'applied' | 'duplicate' | 'stale' | 'ignored' | 'conflict'

@Injectable()
export class BillingService {
  constructor(private readonly db: Db, private readonly notifier: Notifier, readonly provider: PaymentProvider) {}

  /** The event claim and the state change share one transaction: a crash can neither lose nor repeat an event. */
  async handle(e: ProviderEvent): Promise<Outcome> {
    let notify: (() => Promise<unknown>) | undefined
    try {
      const outcome = await this.db.$transaction(async (tx) => {
        await tx.billingEvent.create({ data: { id: e.id, type: e.type, outcome: 'pending', payload: e.raw as Prisma.InputJsonValue } })
        const r = e.sub ? await this.apply(tx, e.sub) : { outcome: 'ignored' as Outcome }
        notify = r.notify
        await tx.billingEvent.update({ where: { id: e.id }, data: { outcome: r.outcome } })
        return r.outcome
      })
      if (outcome === 'conflict') log.error({ event: e.id, sub: e.sub?.id }, 'billing: account already has another live subscription')
      if (/refund|dispute/.test(e.type)) log.warn({ event: e.id, type: e.type }, 'billing: needs a manual decision')
      await notify?.()
      return outcome
    } catch (err) { if (isUnique(err)) return 'duplicate'; throw err }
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
    await tx.album.updateMany({ where: { photographerId: cur.photographerId }, data: { version: { increment: 1 } } })
    const p = cur.photographer, locale = p.locale as Locale, url = `${env.APP_URL}/${locale}/studio/billing`
    const kind = s.status === 'PAST_DUE' && cur.status !== 'PAST_DUE' ? 'paymentFailed' : s.status === 'READ_ONLY' && cur.status !== 'READ_ONLY' ? 'readOnly' : null
    return { outcome: 'applied', notify: kind ? () => this.notifier.send({ kind, to: p.email, locale, data: { url, date: graceUntil?.toLocaleDateString(locale) } }, `${kind}-${s.id}-${s.updatedAt.getTime()}`) : undefined }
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
