import { Injectable } from '@nestjs/common'
import { GB, limits } from '@app/config'
import type { Locale } from '@app/shared'
import { FacesService } from '../faces/faces.service'
import { ArchiveStorage } from '../core/archive'
import { Cdn } from '../core/cdn'
import { Db } from '../core/db'
import { env } from '../core/env'
import { log } from '../core/log'
import { Queues } from '../core/queues'
import { Quota } from '../core/quota'
import { albumPrefix, originalKey, Storage } from '../core/storage'
import { BillingService } from '../billing/billing.service'
import { UploadService } from '../media/upload.service'
import { Notifier, wants } from '../notify/notifier'
import { phrases } from '../notify/copy'
import { albumTitle, AlbumService, deferArchiveCleanup } from '../studio/album.service'
import { canProcessFaces } from '../studio/eu'
import { ProfileService } from '../studio/profile.service'

const DAY = 86_400_000
/** Every task is idempotent and time based: a missed or doubled run changes nothing. */
@Injectable()
export class CronTasks {
  constructor(
    private readonly db: Db, private readonly queues: Queues, private readonly quota: Quota, private readonly storage: Storage, private readonly archive: ArchiveStorage,
    private readonly billing: BillingService, private readonly uploads: UploadService, private readonly notifier: Notifier, private readonly albums: AlbumService, private readonly profiles: ProfileService, private readonly cdn: Cdn, private readonly faces: FacesService,
  ) {}
  private readonly tasks: Record<string, () => Promise<unknown>> = {
    uploads: () => this.staleUploads(), quota: () => this.quotaWarnings(), stuck: () => this.stuck(), purge: () => this.cdn.flush(), exports: () => this.exports(), quarantine: () => this.quarantine(),
    cancellations: () => this.billing.retryCancellations(), accounts: () => this.accounts(), archive: () => this.archiveOriginals(), billing: () => this.billing.reconcile(), digest: () => this.digest(), passes: () => this.passes(), tokens: () => this.tokens(), profiles: () => this.profiles.sweep(),
  }
  async schedule() {
    const s: [string, string][] = [['uploads', '10 * * * *'], ['quota', '*/15 * * * *'], ['stuck', '*/5 * * * *'], ['purge', '*/5 * * * *'], ['exports', '25 * * * *'], ['quarantine', '35 3 * * *'], ['cancellations', '*/5 * * * *'], ['accounts', '45 3 * * *'], ['archive', '5 4 * * *'], ['billing', '15 4 * * *'], ['digest', '0 7 * * *'], ['passes', '20 * * * *'], ['tokens', '55 3 * * *'], ['profiles', '*/5 * * * *']]
    for (const [name, pattern] of s) await this.queues.all.cron.upsertJobScheduler(name, { pattern }, { name, opts: { attempts: 2, removeOnComplete: true } })
  }
  async run(name: string) { const t = Date.now(); const r = await this.tasks[name]!(); log.info({ task: name, ms: Date.now() - t, r }, 'cron') ; return r }

  /** Abandoned uploads give their reserved quota back. */
  async staleUploads() { const rows = await this.db.photo.findMany({ where: { status: 'UPLOADING', createdAt: { lt: new Date(Date.now() - limits.staleUploadDays * DAY) } }, take: 5000 }); for (const p of rows) await this.uploads.discard(p); return rows.length }
  /** Jobs lost with Redis are queued again from the database, which stays the source of truth. */
  async stuck() {
    // A failed job keeps its id and blocks a new one, so it is started again itself: every six hours for a week.
    for (const q of [this.queues.all.images, this.queues.all.video, this.queues.all.cleanup]) for (const j of await q.getJobs(['failed'], 0, 1000)) if ((j.finishedOn ?? 0) < Date.now() - 6 * 3_600_000 && j.timestamp > Date.now() - 7 * DAY) await j.retry().catch(() => {})
    const old = new Date(Date.now() - 20 * 60_000)
    const rows = await this.db.photo.findMany({ where: { status: 'PROCESSING', createdAt: { lt: old } }, select: { id: true, kind: true }, take: 3000 })
    for (const p of rows) await (p.kind === 'VIDEO' ? this.queues.video(p.id) : this.queues.image('thumb', p.id))
    const large = await this.db.photo.findMany({ where: { status: 'READY', kind: 'PHOTO', hasLarge: false, archivedAt: null, visibility: { not: 'QUARANTINED' }, readyAt: { lt: old } }, select: { id: true }, take: 3000 })
    if (large.length) await this.queues.images('large', large.map((p) => p.id))
    // Filter before the batch limit so paused albums cannot crowd out eligible photos.
    const countries = await this.db.$queryRaw<{ country: string }[]>`SELECT DISTINCT country FROM "Photographer"`
    const allowed = countries.map((p) => p.country).filter(canProcessFaces)
    const faces = !allowed.length ? [] : await this.db.photo.findMany({ where: { status: 'READY', kind: 'PHOTO', facesDone: false, archivedAt: null, visibility: { not: 'QUARANTINED' }, readyAt: { lt: old }, album: { faceSearchMode: 'A', deletedAt: null, photographer: { country: { in: allowed } } } }, select: { id: true }, take: 3000 })
    if (faces.length) await this.queues.images('faces', faces.map((p) => p.id))
    for (const w of await this.db.wish.findMany({ where: { status: 'PROCESSING', createdAt: { lt: old } }, select: { id: true }, take: 1000 })) await this.queues.voice(w.id)
    for (const i of await this.db.import.findMany({ where: { status: { in: ['QUEUED', 'RUNNING'] }, createdAt: { lt: old } }, select: { id: true } })) await this.queues.import(i.id)
    const albums = await this.db.album.findMany({ where: { deletedAt: { lt: old } }, select: { id: true } })
    for (const a of albums) await this.queues.cleanup('album', { albumId: a.id }, `album-${a.id}`)
    await this.faces.retryCleanup()
    return { photos: rows.length, large: large.length, faces: faces.length, albums: albums.length }
  }
  async quotaWarnings() {
    const rows = await this.db.photographer.findMany({ where: { usedBytes: { gt: 0 } } })
    for (const p of rows) {
      const q = await this.quota.for(p.id), share = Number(q.usedBytes) / Number(q.plan.bytes), level = share >= 1 ? 100 : share >= 0.8 ? 80 : 0
      if (level === p.quotaWarned) continue
      await this.db.photographer.update({ where: { id: p.id }, data: { quotaWarned: level } })
      if (level < p.quotaWarned || !wants(p.notify, 'quota')) continue
      const locale = p.locale as Locale, gb = (n: bigint) => `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(Number(n) / GB)} GB`
      await this.notifier.send({ kind: 'quota', to: p.email, locale, data: { percent: level, used: gb(q.usedBytes), total: gb(q.plan.bytes), advice: level === 100 ? phrases[locale].full100 : phrases[locale].near, url: `${env.APP_URL}/${locale}/studio/billing` } }, `quota-${p.id}-${level}-${new Date().toISOString().slice(0, 10)}`)
    }
  }
  /** One-time purchases: lost webhooks, a letter before the end, and a soft landing in the paid plan when there is one. */
  async passes() {
    const checked = await this.billing.reconcilePasses(), now = new Date()
    const soon = await this.db.album.findMany({ where: { deletedAt: null, passNoticeAt: null, passUntil: { gt: now, lt: new Date(now.getTime() + limits.passNoticeDays * DAY) } }, include: { photographer: true } })
    for (const a of soon) {
      const locale = a.photographer.locale as Locale
      await this.notifier.send({ kind: 'passEnds', to: a.photographer.email, locale, data: { album: albumTitle(a, locale), date: a.passUntil!.toLocaleDateString(locale), url: `${env.APP_URL}/${locale}/studio/albums/${a.id}` } }, `pass-${a.id}-${a.passUntil!.getTime()}`)
      await this.db.album.update({ where: { id: a.id }, data: { passNoticeAt: now } })
    }
    let moved = 0
    for (const a of await this.db.album.findMany({ where: { deletedAt: null, passUntil: { lt: now } }, select: { id: true } })) if (await this.quota.returnToPlan(a.id)) moved++
    return { ...checked, noticed: soon.length, moved }
  }
  async exports() {
    const rows = await this.db.export.findMany({ where: { expiresAt: { lt: new Date() }, status: { not: 'EXPIRED' } } })
    let expired = 0
    for (const e of rows) {
      try {
        if (!await this.albums.removeArchive(e.albumId, e.token)) continue
        await this.db.export.update({ where: { id: e.id }, data: { status: 'EXPIRED' } })
        expired++
      } catch (err) { log.warn({ id: e.id, err }, 'archive expiry deferred') }
    }
    return expired
  }
  async quarantine() {
    const rows = await this.db.photo.findMany({ where: { visibility: 'QUARANTINED', quarantinedAt: { lt: new Date(Date.now() - limits.quarantineDays * DAY) } }, include: { album: true } })
    for (const p of rows) await this.albums.deletePhotos(p.album, [p])
    return rows.length
  }
  async accounts() {
    const rows = await this.db.photographer.findMany({ where: { deleteAfter: { lt: new Date() } }, select: { id: true } })
    for (const p of rows) await this.queues.cleanup('account', { photographerId: p.id }, `account-${p.id}`)
    return rows.length
  }
  /** Two steps: a letter first, action 30 days later. */
  async archiveOriginals() {
    const age = new Date(); age.setMonth(age.getMonth() - limits.archiveMonths)
    const due = await this.db.album.findMany({ where: { createdAt: { lt: age }, deletedAt: null, archiveNoticeAt: null, photos: { some: { archivedAt: null, status: 'READY' } } }, include: { photographer: true } })
    for (const a of due) {
      const locale = a.photographer.locale as Locale, on = new Date(Date.now() + 30 * DAY)
      await this.notifier.send({ kind: 'archive', to: a.photographer.email, locale, data: { album: albumTitle(a, locale), months: limits.archiveMonths, date: on.toLocaleDateString(locale), url: `${env.APP_URL}/${locale}/studio/albums/${a.id}?tab=settings` } }, `archive-${a.id}`)
      await this.db.album.update({ where: { id: a.id }, data: { archiveNoticeAt: new Date() } })
    }
    const ready = await this.db.photo.findMany({ where: { archivedAt: null, status: 'READY', hasLarge: true, createdAt: { lt: age }, album: { deletedAt: null, archiveNoticeAt: { lt: new Date(Date.now() - 30 * DAY) } } }, take: 20_000 })
    let failed = 0
    for (const p of ready) {
      try { await this.archive.store(originalKey(p.albumId, p.id)) } catch (e) { failed++; log.error({ photo: p.id, err: String(e) }, 'archive'); continue }
      await this.db.$transaction(async (tx) => { await this.quota.release(tx, p); await tx.photo.update({ where: { id: p.id }, data: { archivedAt: new Date() } }) })
    }
    return { notified: due.length, archived: ready.length - failed, failed }
  }
  /** Summary of yesterday, only for albums whose event is within two days. */
  async digest() {
    const day = new Date(new Date(Date.now() - DAY).toISOString().slice(0, 10)), next = new Date(day.getTime() + DAY)
    const albums = await this.db.album.findMany({ where: { deletedAt: null, eventDate: { gte: new Date(day.getTime() - DAY), lte: day } }, include: { photographer: true } })
    for (const a of albums) {
      if (!wants(a.photographer.notify, 'digest')) continue
      const between = { gte: day, lt: next }
      const [uploads, comments, stat] = await Promise.all([this.db.photo.count({ where: { albumId: a.id, source: 'GUEST', status: 'READY', createdAt: between } }), this.db.comment.count({ where: { photo: { albumId: a.id }, createdAt: between } }), this.db.dailyStat.findUnique({ where: { albumId_day: { albumId: a.id, day } } })])
      if (!uploads && !stat) continue
      const locale = a.photographer.locale as Locale
      await this.notifier.send({ kind: 'digest', to: a.photographer.email, locale, data: { album: albumTitle(a, locale), day: day.toLocaleDateString(locale, { timeZone: 'UTC' }), uploads, comments, views: stat?.views ?? 0, visitors: stat?.visitors ?? 0, url: `${env.APP_URL}/${locale}/studio/albums/${a.id}` } }, `digest-${a.id}-${day.toISOString().slice(0, 10)}`)
    }
  }
  async tokens() { const now = new Date(); await this.db.$transaction([this.db.session.deleteMany({ where: { expiresAt: { lt: now } } }), this.db.authToken.deleteMany({ where: { expiresAt: { lt: new Date(Date.now() - 7 * DAY) } } })]) }

  // --- cleanup queue
  async cleanup(name: string, data: { albumId?: string; mediaKey?: string; photographerId?: string; items?: Parameters<AlbumService['wipePhotoFiles']>[0] }) {
    if (name === 'purge') await this.cdn.flush()
    if (name === 'photos') await this.albums.wipePhotoFiles(data.items!)
    if (name === 'album') await this.wipeAlbum(data.albumId!)
    if (name === 'sweep' && !(await this.db.album.count({ where: { id: data.albumId } }))) { await this.storage.removePrefix('media', `${data.mediaKey}/`); await this.cdn.forget(data.mediaKey!); await this.storage.removePrefix('originals', albumPrefix(data.albumId!)) }
    if (name === 'account') {
      const photographerId = data.photographerId!
      const checked = await this.billing.verifyDeletion(photographerId)
      if (!checked) return
      // Restore can win during the provider call. Commit the cutoff and all album marks together.
      const p = await this.db.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT 1 FROM "Subscription" WHERE "photographerId" = ${photographerId}::uuid FOR UPDATE`
        await tx.$executeRaw`SELECT 1 FROM "Photographer" WHERE id = ${photographerId}::uuid FOR UPDATE`
        const now = new Date()
        const owner = await tx.photographer.findFirst({ where: { id: photographerId, deleteAfter: { lte: now } }, include: { brand: true, albums: { select: { id: true } }, subscription: { select: { externalId: true } }, cancellations: true } })
        if (!owner) return
        // A checkout may have completed while the provider was answering.
        const primary = owner.subscription?.externalId
        if ((primary && !checked.has(primary)) || owner.cancellations.some((r) => r.retryAt || !checked.has(r.externalId))) throw new Error('billing: cancellation still pending')
        if (!owner.deletionStartedAt) await tx.photographer.update({ where: { id: photographerId }, data: { deletionStartedAt: now } })
        await tx.album.updateMany({ where: { photographerId, deletedAt: null }, data: { deletedAt: now } })
        return owner
      })
      if (!p) return
      for (const a of p.albums) await this.wipeAlbum(a.id)
      if (p.brand?.logoKey) { await this.storage.remove('media', [p.brand.logoKey]); await this.cdn.forget(p.brand.logoKey) }
      // An open checkout can complete while album files are being removed.
      await this.db.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT 1 FROM "Subscription" WHERE "photographerId" = ${p.id}::uuid FOR UPDATE`
        if (await tx.deletionCancellation.count({ where: { photographerId: p.id, retryAt: { not: null } } })) throw new Error('billing: cancellation still pending')
        await tx.photographer.deleteMany({ where: { id: p.id, deleteAfter: { lte: new Date() } } })
      })
      await this.profiles.tidy()
    }
  }
  /** Files first, rows last: until every object is gone the album row remains and the job can be repeated. */
  private async wipeAlbum(albumId: string) {
    const a = await this.db.album.findUnique({ where: { id: albumId } })
    if (!a?.deletedAt) return
    const uploads = await this.db.photo.findMany({ where: { albumId, uploadId: { not: null } }, select: { id: true, uploadId: true } })
    for (const u of uploads) await this.storage.abortMultipart(originalKey(albumId, u.id), u.uploadId!)
    await this.cdn.forget(a.mediaKey)
    await this.storage.removePrefix('media', `${a.mediaKey}/`)
    try { await this.storage.removePrefix('originals', albumPrefix(albumId)) } catch (err) {
      await deferArchiveCleanup(this.db, albumId)
      throw err // The album job must still finish removing originals and rows.
    }
    await this.archive.removePrefix(albumPrefix(albumId))
    await this.cdn.forget(a.mediaKey)
    await this.db.$transaction(async (tx) => {
      const used = (await tx.album.findUniqueOrThrow({ where: { id: albumId } })).usedBytes
      if (!(await tx.album.findUniqueOrThrow({ where: { id: albumId } })).passUntil) await tx.photographer.update({ where: { id: a.photographerId }, data: { usedBytes: { decrement: used } } })
      await tx.album.delete({ where: { id: albumId } })
    }, { timeout: 120_000 })
    // Jobs that were running clean up after themselves. This later pass covers a worker that crashed in between.
    await this.queues.cleanup('sweep', { albumId, mediaKey: a.mediaKey }, `sweep-${albumId}`, 3_600_000)
  }
}
