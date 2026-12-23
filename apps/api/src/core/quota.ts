import { Injectable } from '@nestjs/common'
import type { Album, Plan, Subscription } from '@prisma/client'
import { limits } from '@app/config'
import { Db, Tx } from './db'
import { AppError } from './errors'

export interface Entitlement { plan: Plan; readOnly: boolean; graceUntil: Date | null }

/** Pure: what a subscription allows right now. Time based so a missed cron never grants or removes access. */
export function entitlement(sub: Subscription & { plan: Plan }, trial: Plan, used: { bytes: bigint; albums: number }, now = new Date()): Entitlement {
  const ended = sub.status === 'CANCELED' || (sub.cancelAt !== null && sub.cancelAt < now)
  if (ended) return { plan: trial, readOnly: used.bytes > trial.bytes || (trial.albums !== null && used.albums > trial.albums), graceUntil: null }
  if (sub.status === 'READ_ONLY') return { plan: sub.plan, readOnly: true, graceUntil: null }
  if (sub.status === 'PAST_DUE') return { plan: sub.plan, readOnly: !sub.graceUntil || sub.graceUntil < now, graceUntil: sub.graceUntil }
  return { plan: sub.plan, readOnly: false, graceUntil: null }
}

@Injectable()
export class Quota {
  constructor(private readonly db: Db) {}

  async for(photographerId: string): Promise<Entitlement & { usedBytes: bigint; albums: number; sub: Subscription }> {
    const [p, trial, albums] = await Promise.all([
      this.db.photographer.findUniqueOrThrow({ where: { id: photographerId }, include: { subscription: { include: { plan: true } } } }),
      this.db.plan.findUniqueOrThrow({ where: { id: 'trial' } }),
      this.db.album.count({ where: { photographerId, deletedAt: null } }),
    ])
    const sub = p.subscription!
    return { ...entitlement(sub, trial, { bytes: p.usedBytes, albums }), usedBytes: p.usedBytes, albums, sub }
  }
  async assertWritable(photographerId: string) { const q = await this.for(photographerId); if (q.readOnly) throw new AppError(402, 'read_only'); return q }

  /** Atomically reserves bytes. The conditional UPDATEs make overshoot impossible under concurrency. */
  async reserve(tx: Tx, album: Album, plan: Plan, size: bigint, guestId: string | null) {
    const cap = guestId ? BigInt(Math.floor(Number(plan.bytes) * (1 + limits.guestOverflow))) : plan.bytes
    if (guestId) {
      const g = await tx.guest.updateMany({ where: { id: guestId, bytes: { lte: BigInt(limits.guestBytes) - size }, files: { lt: limits.guestFiles } }, data: { bytes: { increment: size }, files: { increment: 1 } } })
      if (!g.count) throw new AppError(409, 'guest_limit')
      const a = await tx.album.updateMany({ where: { id: album.id, guestUsedBytes: { lte: album.guestAlbumBytes - size } }, data: { guestUsedBytes: { increment: size }, usedBytes: { increment: size } } })
      if (!a.count) throw new AppError(409, 'album_guest_limit')
    } else await tx.album.update({ where: { id: album.id }, data: { usedBytes: { increment: size } } })
    const p = await tx.photographer.updateMany({ where: { id: album.photographerId, usedBytes: { lte: cap - size } }, data: { usedBytes: { increment: size } } })
    if (!p.count) throw new AppError(409, guestId ? 'album_full' : 'quota_exceeded')
  }
  async release(tx: Tx, photo: { albumId: string; bytes: bigint; guestId: string | null; source: string; archivedAt: Date | null }) {
    if (photo.archivedAt) return
    const guest = photo.source === 'GUEST'
    const album = await tx.album.update({ where: { id: photo.albumId }, data: { usedBytes: { decrement: photo.bytes }, ...(guest ? { guestUsedBytes: { decrement: photo.bytes } } : {}) } })
    await tx.photographer.update({ where: { id: album.photographerId }, data: { usedBytes: { decrement: photo.bytes } } })
    if (guest && photo.guestId) await tx.guest.updateMany({ where: { id: photo.guestId }, data: { bytes: { decrement: photo.bytes }, files: { decrement: 1 } } })
  }
}
