import { Injectable } from '@nestjs/common'
import type { Album, Plan, Subscription } from '@prisma/client'
import { eventPass, limits } from '@app/config'
import { Db, Tx } from './db'
import { AppError } from './errors'

export interface Entitlement { plan: Plan; readOnly: boolean; graceUntil: Date | null; bonusUntil: Date | null }
/** Free months from invitations. They never touch the payment provider: a paid subscription goes first, they follow it. */
export interface Bonus { months: number; until: Date | null; plan: Plan }
export const BONUS_DAYS = 30, MAX_BONUS_MONTHS = 12
const later = (d: Date, months: number) => new Date(d.getTime() + months * BONUS_DAYS * 86_400_000)

/** Pure: what a subscription allows right now. Time based so a missed cron never grants or removes access. */
export function entitlement(sub: Subscription & { plan: Plan }, trial: Plan, used: { bytes: bigint; albums: number }, now = new Date(), bonus?: Bonus): Entitlement {
  const ended = sub.status === 'CANCELED' || (sub.cancelAt !== null && sub.cancelAt < now)
  if (ended || (sub.status === 'TRIAL' && bonus?.until)) {
    // The provider's "canceled" may come later than the date itself, so waiting months count from the date.
    const waiting = ended && bonus?.months && sub.cancelAt ? later(sub.cancelAt, bonus.months) : null, until = [bonus?.until, waiting].reduce<Date | null>((m, d) => (d && (!m || d > m) ? d : m), null)
    if (until && until > now) return { plan: ended ? sub.plan : bonus!.plan, readOnly: false, graceUntil: null, bonusUntil: until }
    return { plan: trial, readOnly: used.bytes > trial.bytes || (trial.albums !== null && used.albums > trial.albums), graceUntil: null, bonusUntil: null }
  }
  if (sub.status === 'READ_ONLY') return { plan: sub.plan, readOnly: true, graceUntil: null, bonusUntil: null }
  if (sub.status === 'PAST_DUE') return { plan: sub.plan, readOnly: !sub.graceUntil || sub.graceUntil < now, graceUntil: sub.graceUntil, bonusUntil: null }
  return { plan: sub.plan, readOnly: false, graceUntil: null, bonusUntil: null }
}

@Injectable()
export class Quota {
  constructor(private readonly db: Db) {}

  async for(photographerId: string): Promise<Entitlement & { usedBytes: bigint; albums: number; paidAlbums: number; sub: Subscription }> {
    const [p, trial, start, albums, paidAlbums] = await Promise.all([
      this.db.photographer.findUniqueOrThrow({ where: { id: photographerId }, include: { subscription: { include: { plan: true } } } }),
      this.db.plan.findUniqueOrThrow({ where: { id: 'trial' } }), this.db.plan.findUniqueOrThrow({ where: { id: 'start' } }),
      this.db.album.count({ where: { photographerId, deletedAt: null, passUntil: null } }), this.db.album.count({ where: { photographerId, deletedAt: null, passUntil: { not: null } } }),
    ])
    const sub = p.subscription!
    return { ...entitlement(sub, trial, { bytes: p.usedBytes, albums }, new Date(), { months: p.bonusMonths, until: p.bonusUntil, plan: start }), usedBytes: p.usedBytes, albums, paidAlbums, sub }
  }
  async assertWritable(photographerId: string) { const q = await this.for(photographerId); if (q.readOnly) throw new AppError(402, 'read_only'); return q }

  /** What one album allows. An album paid for once lives by its own space and term, whatever happens to the plan. */
  async album(a: Album): Promise<{ bytes: bigint; readOnly: boolean }> {
    if (a.passUntil) return { bytes: a.passBytes!, readOnly: a.passUntil < new Date() }
    const q = await this.for(a.photographerId)
    return { bytes: q.plan.bytes, readOnly: q.readOnly }
  }
  /** Gives the album its own space, or prolongs it. Its files stop counting towards the plan. */
  async grantPass(tx: Tx, albumId: string, photographerId: string) {
    await tx.$executeRaw`SELECT 1 FROM "Album" WHERE id = ${albumId}::uuid FOR UPDATE`
    const a = await tx.album.findFirst({ where: { id: albumId, photographerId, deletedAt: null } })
    if (!a) return false
    if (!a.passUntil) await tx.photographer.update({ where: { id: photographerId }, data: { usedBytes: { decrement: a.usedBytes } } })
    const until = new Date(a.passUntil && a.passUntil > new Date() ? a.passUntil : new Date()); until.setUTCMonth(until.getUTCMonth() + eventPass.months)
    await tx.album.update({ where: { id: albumId }, data: { passUntil: until, passBytes: BigInt(eventPass.bytes), passNoticeAt: null, version: { increment: 1 } } })
    await tx.album.updateMany({ where: { photographerId, id: { not: albumId } }, data: { version: { increment: 1 } } })
    return true
  }
  /** The term is over and there is a paid plan with room: the album moves into it instead of closing. */
  async returnToPlan(albumId: string) {
    return this.db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM "Album" WHERE id = ${albumId}::uuid FOR UPDATE`
      const a = await tx.album.findFirst({ where: { id: albumId, deletedAt: null, passUntil: { lt: new Date() } } })
      if (!a) return false
      const q = await this.for(a.photographerId)
      if (q.readOnly || q.plan.id === 'trial') return false
      const moved = await tx.photographer.updateMany({ where: { id: a.photographerId, usedBytes: { lte: q.plan.bytes - a.usedBytes } }, data: { usedBytes: { increment: a.usedBytes } } })
      if (!moved.count) return false
      await tx.album.update({ where: { id: albumId }, data: { passUntil: null, passBytes: null, passNoticeAt: null, version: { increment: 1 } } })
      return true
    })
  }

  /** Starts a free month now, or keeps it for later while a subscription is being paid. */
  async grantMonth(tx: Tx, photographerId: string) {
    const sub = await tx.subscription.findUniqueOrThrow({ where: { photographerId } }), p = await tx.photographer.findUniqueOrThrow({ where: { id: photographerId } }), now = new Date()
    if (sub.status !== 'TRIAL' && sub.status !== 'CANCELED') { await tx.photographer.updateMany({ where: { id: photographerId, bonusMonths: { lt: MAX_BONUS_MONTHS } }, data: { bonusMonths: { increment: 1 } } }); return 'kept' as const }
    await tx.photographer.update({ where: { id: photographerId }, data: { bonusUntil: later(p.bonusUntil && p.bonusUntil > now ? p.bonusUntil : now, 1) } })
    await tx.album.updateMany({ where: { photographerId }, data: { version: { increment: 1 } } })
    return 'started' as const
  }
  /** A subscription starts while a free month is running: the rest is kept and counted again after it, rounded up. */
  async keepRest(tx: Tx, photographerId: string) {
    const p = await tx.photographer.findUniqueOrThrow({ where: { id: photographerId } }), left = p.bonusUntil ? p.bonusUntil.getTime() - Date.now() : 0
    if (left > 0) await tx.photographer.update({ where: { id: photographerId }, data: { bonusUntil: null, bonusMonths: Math.min(MAX_BONUS_MONTHS, p.bonusMonths + Math.ceil(left / (BONUS_DAYS * 86_400_000))) } })
  }
  /** The paid subscription is over: the kept months begin where it ended. */
  async startKept(tx: Tx, photographerId: string, ended: Date) {
    const p = await tx.photographer.findUniqueOrThrow({ where: { id: photographerId } })
    if (p.bonusMonths) await tx.photographer.update({ where: { id: photographerId }, data: { bonusMonths: 0, bonusUntil: later(p.bonusUntil && p.bonusUntil > ended ? p.bonusUntil : ended, p.bonusMonths) } })
  }

  /** Atomically reserves bytes. The conditional UPDATEs make overshoot impossible under concurrency. */
  async reserve(tx: Tx, album: Album, room: { bytes: bigint }, size: bigint, guestId: string | null) {
    let row: Album | undefined
    if (guestId) {
      // Lock Album before Guest, but report the guest's own limit first if both are full.
      ;[row] = await tx.album.updateManyAndReturn({ where: { id: album.id, guestUsedBytes: { lte: album.guestAlbumBytes - size } }, data: { guestUsedBytes: { increment: size }, usedBytes: { increment: size } } })
      const g = await tx.guest.updateMany({ where: { id: guestId, bytes: { lte: BigInt(limits.guestBytes) - size }, files: { lt: limits.guestFiles } }, data: { bytes: { increment: size }, files: { increment: 1 } } })
      if (!g.count) throw new AppError(409, 'guest_limit')
      if (!row) throw new AppError(409, 'album_guest_limit')
    } else row = await tx.album.update({ where: { id: album.id }, data: { usedBytes: { increment: size } } })
    // The row that was just locked decides where the bytes count: a payment may have landed a moment ago.
    const own = row.passUntil ? row.passBytes! : null, bytes = own ?? room.bytes, cap = guestId ? BigInt(Math.floor(Number(bytes) * (1 + limits.guestOverflow))) : bytes
    if (own !== null) { if (row.usedBytes > cap) throw new AppError(409, guestId ? 'album_full' : 'pass_full'); return }
    const p = await tx.photographer.updateMany({ where: { id: album.photographerId, usedBytes: { lte: cap - size } }, data: { usedBytes: { increment: size } } })
    if (!p.count) throw new AppError(409, guestId ? 'album_full' : 'quota_exceeded')
  }
  async release(tx: Tx, photo: { albumId: string; bytes: bigint; guestId: string | null; source: string; archivedAt: Date | null }) {
    if (photo.archivedAt) return
    const guest = photo.source === 'GUEST'
    const album = await tx.album.update({ where: { id: photo.albumId }, data: { usedBytes: { decrement: photo.bytes }, ...(guest ? { guestUsedBytes: { decrement: photo.bytes } } : {}) } })
    if (!album.passUntil) await tx.photographer.update({ where: { id: album.photographerId }, data: { usedBytes: { decrement: photo.bytes } } })
    if (guest && photo.guestId) await tx.guest.updateMany({ where: { id: photo.guestId }, data: { bytes: { decrement: photo.bytes }, files: { decrement: 1 } } })
  }
}
