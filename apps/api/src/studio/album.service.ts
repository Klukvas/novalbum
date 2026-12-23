import { Injectable } from '@nestjs/common'
import type { Album, Photo } from '@prisma/client'
import { hash, randomToken } from '../core/crypto'
import { Cdn } from '../core/cdn'
import { Db, Tx } from '../core/db'
import { env } from '../core/env'
import { Queues } from '../core/queues'
import { Quota } from '../core/quota'
import { mediaPath, originalKey, Storage } from '../core/storage'
import { ProfileService } from './profile.service'

export { mediaPath }
export const albumTitle = (a: { nameA: string; nameB: string | null }, locale = 'uk') => (a.nameB ? `${a.nameA} ${{ uk: 'і', pl: 'i', en: '&' }[locale] ?? '&'} ${a.nameB}` : a.nameA)

@Injectable()
export class AlbumService {
  constructor(private readonly db: Db, private readonly storage: Storage, private readonly quota: Quota, private readonly queues: Queues, private readonly profiles: ProfileService, private readonly cdn: Cdn) {}

  /** Printed codes live for years, a studio domain may lapse with the plan. So a QR always holds the main address. */
  qrLink(album: Album) { return `${env.APP_URL}/a/${album.token}` }
  async link(album: Album) {
    const brand = await this.db.brand.findUnique({ where: { photographerId: album.photographerId } })
    const own = brand?.customDomain && brand.domainReadyAt && (await this.quota.for(album.photographerId)).plan.customDomain
    return own ? `https://${brand.customDomain}/a/${album.token}` : this.qrLink(album)
  }
  newTokens() { return { token: randomToken(12), liveToken: randomToken(18), inviteToken: randomToken(24), mediaKey: randomToken(12) } }
  bump(albumId: string, tx: Tx = this.db) { return tx.album.update({ where: { id: albumId }, data: { version: { increment: 1 } } }) }

  /** Rows go first, so a crash leaves orphaned files for cleanup and never broken entries in the gallery. */
  async deletePhotos(album: Album, photos: Photo[]) {
    if (!photos.length) return
    await this.db.$transaction(async (tx) => {
      for (const p of photos) if ((await tx.photo.deleteMany({ where: { id: p.id } })).count) await this.quota.release(tx, p)
      await tx.album.updateMany({ where: { id: album.id, coverId: { in: photos.map((p) => p.id) } }, data: { coverId: null } })
      await tx.album.update({ where: { id: album.id }, data: { version: { increment: 1 } } })
    }, { timeout: 60_000 })
    await this.profiles.tidy(album.id)
    await this.dropArchives(album.id, photos.map((p) => p.id))
    const items = photos.map((p) => ({ key: originalKey(album.id, p.id), media: mediaPath(album, p) + '/', uploadId: p.uploadId, crops: `a/${album.id}/f/${p.id}/` }))
    await this.queues.cleanup('photos', { items }, `photos-${hash(items.map((i) => i.key).join()).slice(0, 24)}`)
  }
  /** A ready archive must not outlive a photo that was taken down. Asking again builds a new one. */
  async dropArchives(albumId: string, photoIds: string[]) {
    const rows = await this.db.export.findMany({ where: { albumId, status: { not: 'EXPIRED' }, photoIds: { hasSome: photoIds } }, select: { id: true, token: true } })
    for (const e of rows) { await this.db.export.update({ where: { id: e.id }, data: { status: 'EXPIRED' } }); await this.storage.removePrefix('originals', `a/${albumId}/z/${e.token}/`) }
  }
  async wipePhotoFiles(items: { key: string; media: string; uploadId: string | null; crops: string }[]) {
    await this.cdn.forget(...items.map((i) => i.media))
    for (const i of items) {
      if (i.uploadId) await this.storage.abortMultipart(i.key, i.uploadId)
      await this.storage.removePrefix('media', i.media)
      await this.storage.removePrefix('originals', i.crops)
      await this.storage.remove('originals', [i.key])
      await this.storage.remove('archive', [i.key])
    }
    await this.cdn.forget(...items.map((i) => i.media))
  }
  /** Removes public previews but keeps the original and the row: used for quarantine. */
  async hideFiles(album: Album, photo: Photo) { await this.dropPreviews(mediaPath(album, photo)) }
  async dropPreviews(path: string) { await this.cdn.forget(path); await this.storage.removePrefix('media', path + '/'); await this.cdn.forget(path) }

  /** Runs after every media job: whatever was deleted or quarantined meanwhile must not leave files behind. */
  async sweepAfterJob(before: Photo & { album: Album }) {
    const now = await this.db.photo.findUnique({ where: { id: before.id }, include: { album: { select: { deletedAt: true } } } })
    if (now && !now.album.deletedAt) { if (now.visibility === 'QUARANTINED') await this.hideFiles(before.album, now); return }
    await this.wipePhotoFiles([{ key: originalKey(before.albumId, before.id), media: mediaPath(before.album, now ?? before) + '/', uploadId: null, crops: `a/${before.albumId}/f/${before.id}/` }])
  }

  async markDeleted(album: Album) {
    await this.db.album.update({ where: { id: album.id }, data: { deletedAt: new Date() } })
    await this.profiles.tidy(album.id)
    await this.queues.cleanup('album', { albumId: album.id }, `album-${album.id}`)
  }
}
