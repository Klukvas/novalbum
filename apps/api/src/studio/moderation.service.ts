import { Injectable } from '@nestjs/common'
import type { Album } from '@prisma/client'
import type { z } from 'zod'
import type { moderateInput } from '@app/shared'
import { Db } from '../core/db'
import { Queues } from '../core/queues'
import { AlbumService } from './album.service'
import { ProfileService } from './profile.service'

type Input = z.infer<typeof moderateInput>

@Injectable()
export class ModerationService {
  constructor(private readonly db: Db, private readonly albums: AlbumService, private readonly queues: Queues, private readonly profiles: ProfileService) {}

  /** Deleting something that was reported quarantines it for 30 days; anything else is removed at once. */
  async apply(album: Album, v: Input, actor: 'PHOTOGRAPHER' | 'COUPLE' | 'SYSTEM') {
    const { target, action } = v
    let affected: string[] = []
    if (target === 'PHOTO') {
      const photos = await this.db.photo.findMany({ where: { albumId: album.id, id: { in: v.ids }, ...(actor === 'COUPLE' && { visibility: { not: 'QUARANTINED' as const } }) } })
      affected = photos.map((p) => p.id)
      if (action === 'DELETE') {
        const reported = new Set((await this.db.report.findMany({ where: { target, targetId: { in: affected } }, select: { targetId: true } })).map((r) => r.targetId))
        // Those already in quarantine go through again: the first attempt may have stopped before the files were gone.
        const keep = photos.filter((p) => reported.has(p.id))
        await this.albums.deletePhotos(album, photos.filter((p) => !reported.has(p.id)))
        for (const p of keep) { await this.db.photo.updateMany({ where: { id: p.id, visibility: { not: 'QUARANTINED' } }, data: { visibility: 'QUARANTINED', quarantinedAt: new Date() } }); await this.albums.hideFiles(album, p) }
        await this.albums.dropArchives(album.id, keep.map((p) => p.id))
      } else {
        await this.db.photo.updateMany({ where: { id: { in: affected } }, data: { visibility: action === 'APPROVE' ? 'VISIBLE' : 'HIDDEN', quarantinedAt: null } })
        if (action === 'HIDE') await this.albums.dropArchives(album.id, affected)
        // Previews of quarantined files were deleted, so restoring means rendering them again.
        const restore = photos.filter((p) => p.visibility === 'QUARANTINED' && p.status === 'READY')
        await this.queues.images('rerender', restore.filter((p) => p.kind === 'PHOTO').map((p) => p.id))
        for (const p of restore) if (p.kind === 'VIDEO') await this.queues.video(p.id)
      }
      if (action !== 'APPROVE') await this.profiles.tidy(album.id)
    } else {
      const comments = await this.db.comment.findMany({ where: { id: { in: v.ids }, photo: { albumId: album.id } }, select: { id: true } })
      affected = comments.map((c) => c.id)
      if (action === 'DELETE') await this.db.comment.deleteMany({ where: { id: { in: affected } } })
      else await this.db.comment.updateMany({ where: { id: { in: affected } }, data: { visibility: action === 'APPROVE' ? 'VISIBLE' : 'HIDDEN' } })
    }
    if (affected.length) {
      await this.db.$transaction([
        this.db.report.updateMany({ where: { targetId: { in: affected }, resolvedAt: null }, data: { resolvedAt: new Date() } }),
        this.db.decision.createMany({ data: affected.map((targetId) => ({ albumId: album.id, target, targetId, action, actor, reason: v.reason })) }),
        this.db.album.update({ where: { id: album.id }, data: { version: { increment: 1 } } }),
      ])
    }
    return { affected: affected.length }
  }
}
