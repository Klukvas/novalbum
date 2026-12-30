import { Injectable } from '@nestjs/common'
import { Prisma, type Album, type Guest } from '@prisma/client'
import { randomUUID } from 'node:crypto'
import sharp from 'sharp'
import { Db } from '../core/db'
import { env } from '../core/env'
import { AppError, badRequest } from '../core/errors'
import { Queues } from '../core/queues'
import { AlbumService } from '../studio/album.service'
import { canProcessFaces } from '../studio/eu'
import { ProfileService } from '../studio/profile.service'
import { detectFaces, vec, type DetectedFace } from './faces.client'

@Injectable()
export class FacesService {
  constructor(private readonly db: Db, private readonly queues: Queues, private readonly profiles: ProfileService, private readonly albums: AlbumService) {}

  // Country changes and enabling take the owner lock first, then the album lock.
  private async owner(tx: Prisma.TransactionClient, id: string) {
    const [p] = await tx.$queryRaw<{ country: string; deletionStartedAt: Date | null }[]>`SELECT country, "deletionStartedAt" FROM "Photographer" WHERE id = ${id}::uuid FOR UPDATE`
    if (!p || p.deletionStartedAt) throw new AppError(409, 'deletion_started')
    return p.country
  }
  async enable(a: Album) {
    await this.db.$transaction(async (tx) => {
      if (!canProcessFaces(await this.owner(tx, a.photographerId))) throw new AppError(403, 'faces_region')
      await tx.album.update({ where: { id: a.id }, data: { faceSearchMode: 'A', faceConsentAt: new Date(), version: { increment: 1 } } })
    })
    const todo = await this.db.photo.findMany({ where: { albumId: a.id, kind: 'PHOTO', status: 'READY', facesDone: false, visibility: { not: 'QUARANTINED' } }, select: { id: true } })
    if (todo.length) await this.queues.images('faces', todo.map((p) => p.id))
  }

  async updateAccount(id: string, data: { country?: string; locale?: string; notify?: Prisma.InputJsonValue }) {
    await this.db.$transaction(async (tx) => {
      const country = await this.owner(tx, id)
      await tx.photographer.update({ where: { id }, data })
      if (data.country && country !== data.country && !canProcessFaces(data.country)) {
        const albums = await tx.album.findMany({ where: { photographerId: id }, select: { id: true }, orderBy: { id: 'asc' } })
        for (const a of albums) await this.erase(tx, a.id)
      }
    })
    if (data.country) await this.retryCleanup(id)
  }

  async disable(a: Album) {
    const album = await this.db.$transaction((tx) => this.erase(tx, a.id))
    await this.albums.cleanupHidden(album)
  }
  private async erase(tx: Prisma.TransactionClient, albumId: string) {
    const album = await tx.album.update({ where: { id: albumId }, data: { faceSearchMode: 'off', faceConsentAt: null, faceCleanup: true, version: { increment: 1 } } })
    await tx.face.deleteMany({ where: { albumId } })
    await tx.faceStop.deleteMany({ where: { albumId } })
    await tx.faceMatch.deleteMany({ where: { photo: { albumId } } })
    await tx.faceReject.deleteMany({ where: { photo: { albumId } } })
    await tx.photo.updateMany({ where: { albumId, facesDone: true }, data: { facesDone: false } })
    return album
  }

  async retryCleanup(photographerId?: string) {
    const albums = await this.db.album.findMany({ where: { photographerId, faceCleanup: true }, select: { id: true, version: true } })
    for (const a of albums) await this.albums.cleanupHidden(a)
  }
  async active(albumId: string, db: Prisma.TransactionClient = this.db) {
    const a = await db.album.findUnique({ where: { id: albumId }, select: { faceSearchMode: true, deletedAt: true, photographer: { select: { country: true } } } })
    return a?.faceSearchMode === 'A' && !a.deletedAt && canProcessFaces(a.photographer.country)
  }
  private async lock(tx: Prisma.TransactionClient, albumId: string) {
    await tx.$queryRaw`SELECT id FROM "Album" WHERE id = ${albumId}::uuid FOR UPDATE`
    return this.active(albumId, tx)
  }

  async index(albumId: string, photoId: string, jpeg: Buffer) {
    if (!await this.active(albumId)) return
    const { model, faces } = await detectFaces(jpeg, { crops: false })
    const rows = faces.map((f) => ({ id: randomUUID(), f }))
    const cleanup = await this.db.$transaction(async (tx) => {
      if (!await this.lock(tx, albumId)) return
      const blocked = rows.length ? await tx.$queryRaw<{ id: string }[]>`
        SELECT r.id FROM (VALUES ${Prisma.join(rows.map((r) => Prisma.sql`(${r.id}::uuid, ${vec(r.f.embedding)}::vector)`))}) AS r(id, embedding)
        WHERE EXISTS (SELECT 1 FROM "FaceStop" s WHERE s."albumId" = ${albumId}::uuid AND 1 - (r.embedding <=> s.embedding) >= ${env.FACE_THRESHOLD})` : []
      const keep = rows.filter((r) => !blocked.some((b) => b.id === r.id))
      await tx.face.deleteMany({ where: { albumId, photoId } })
      if (keep.length) {
        // Rollback requires cropKey. The usual key points to no file and is safe to delete.
        await tx.face.createMany({ data: keep.map(({ id, f }) => ({ id, albumId, photoId, cropKey: `a/${albumId}/f/${photoId}/${id}.jpg`, score: f.score, size: Math.round(Math.min(f.box[2], f.box[3])) })) })
        await tx.$executeRaw`INSERT INTO "FaceEmbedding" ("faceId","albumId","photoId",model,embedding) VALUES ${Prisma.join(keep.map((r) => Prisma.sql`(${r.id}::uuid, ${albumId}::uuid, ${photoId}::uuid, ${model}, ${vec(r.f.embedding)}::vector)`))}`
      }
      await tx.photo.update({ where: { id: photoId, albumId }, data: { facesDone: true } })
      if (blocked.length) {
        const hidden = await tx.photo.updateMany({ where: { id: photoId, albumId, faceHidden: false }, data: { faceHidden: true } })
        if (hidden.count) return this.hidden(tx, albumId, [photoId])
      }
    })
    if (cleanup) await this.albums.cleanupHidden(cleanup)
    await this.profiles.tidy(albumId)
  }

  /** The selfie stays in memory for this call only. */
  private async selfie(body: unknown): Promise<DetectedFace> {
    if (!Buffer.isBuffer(body) || !body.length) throw badRequest('unsupported_file')
    let jpeg: Buffer
    try { jpeg = await sharp(body, { limitInputPixels: 50_000_000 }).rotate().resize(640, 640, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 90 }).toBuffer() } catch { throw badRequest('unsupported_file') }
    const { faces } = await detectFaces(jpeg, { crops: false, timeoutMs: 5000 }).catch(() => { throw new AppError(503, 'faces_busy') })
    if (!faces.length) throw badRequest('no_face')
    const area = (f: DetectedFace) => f.box[2] * f.box[3]
    const [best, second] = [...faces].sort((a, b) => area(b) - area(a))
    if (second && area(second) > area(best!) * 0.5) throw badRequest('many_faces')
    return best!
  }

  /** Exact scan filtered by album: no ANN index, so recall does not depend on tuning. */
  async search(a: Album, g: Guest, body: unknown) {
    if (g.under16) throw new AppError(403, 'faces_off')
    const face = await this.selfie(body), v = vec(face.embedding)
    return this.db.$transaction(async (tx) => {
      if (!await this.lock(tx, a.id)) throw new AppError(403, 'faces_off')
      // GuestGuard read the revision before consent and detection. Erasure locks the same row.
      const [guest] = await tx.$queryRaw<{ faceRevision: number }[]>`SELECT "faceRevision" FROM "Guest" WHERE id = ${g.id}::uuid AND "albumId" = ${a.id}::uuid FOR UPDATE`
      if (guest?.faceRevision !== g.faceRevision) return { found: 0 }
      const [{ stopped }] = await tx.$queryRaw<[{ stopped: boolean }]>`SELECT EXISTS (SELECT 1 FROM "FaceStop" WHERE "albumId" = ${a.id}::uuid AND 1 - (embedding <=> ${v}::vector) >= ${env.FACE_THRESHOLD}) AS stopped`
      if (stopped) throw new AppError(409, 'face_hidden')
      const rows = await tx.$queryRaw<{ photoId: string }[]>`
        SELECT e."photoId" FROM "FaceEmbedding" e JOIN "Photo" p ON p.id = e."photoId"
        WHERE e."albumId" = ${a.id}::uuid AND p.status = 'READY' AND p.visibility = 'VISIBLE' AND NOT p."faceHidden" AND NOT EXISTS (SELECT 1 FROM "FaceReject" r WHERE r."guestId" = ${g.id}::uuid AND r."photoId" = e."photoId")
        GROUP BY e."photoId" HAVING max(1 - (e.embedding <=> ${v}::vector)) >= ${env.FACE_THRESHOLD}`
      await tx.faceMatch.deleteMany({ where: { guestId: g.id } })
      await tx.faceMatch.createMany({ data: rows.map((r) => ({ guestId: g.id, photoId: r.photoId })), skipDuplicates: true })
      await tx.dailyStat.upsert({ where: { albumId_day: { albumId: a.id, day: new Date(new Date().toISOString().slice(0, 10)) } }, create: { albumId: a.id, day: new Date(new Date().toISOString().slice(0, 10)), searches: 1 }, update: { searches: { increment: 1 } } })
      return { found: rows.length }
    })
  }
  private async clearMatches(tx: Prisma.TransactionClient, g: Guest) {
    await tx.guest.update({ where: { id: g.id }, data: { faceRevision: { increment: 1 } } })
    await tx.faceMatch.deleteMany({ where: { guestId: g.id } })
  }
  async forget(g: Guest) {
    await this.db.$transaction(async (tx) => {
      await this.clearMatches(tx, g)
      await tx.faceReject.deleteMany({ where: { guestId: g.id } })
    })
  }
  /** "Not me": the photo leaves this guest's results and stays in the album. */
  async reject(g: Guest, photoId: string) {
    await this.db.$transaction(async (tx) => {
      if ((await tx.faceMatch.deleteMany({ where: { guestId: g.id, photoId } })).count) await tx.faceReject.create({ data: { guestId: g.id, photoId } })
    })
  }

  private async hidden(tx: Prisma.TransactionClient, albumId: string, photoIds: string[]) {
    await this.albums.expireArchives(tx, albumId, photoIds, true)
    return tx.album.update({ where: { id: albumId }, data: { faceCleanup: true, version: { increment: 1 } } })
  }

  async hideMe(a: Album, g: Guest, body: unknown) {
    const face = await this.selfie(body), v = vec(face.embedding)
    const { album, hidden } = await this.db.$transaction(async (tx) => {
      if (!await this.lock(tx, a.id)) throw new AppError(403, 'faces_off')
      // Similar selfies can match different photos. Only an exact repeat adds no coverage.
      await tx.$executeRaw`INSERT INTO "FaceStop" (id,"albumId",embedding)
        SELECT ${randomUUID()}::uuid, ${a.id}::uuid, ${v}::vector
        WHERE NOT EXISTS (SELECT 1 FROM "FaceStop" WHERE "albumId" = ${a.id}::uuid AND embedding = ${v}::vector)`
      await this.clearMatches(tx, g)
      const matched = await tx.$queryRaw<{ id: string; changed: boolean }[]>`
        WITH removed AS (
          DELETE FROM "Face" f USING "FaceEmbedding" e
          WHERE f."albumId" = ${a.id}::uuid AND e."albumId" = f."albumId" AND e."faceId" = f.id
            AND 1 - (e.embedding <=> ${v}::vector) >= ${env.FACE_THRESHOLD}
          RETURNING f."photoId"
        ), hidden AS (
          UPDATE "Photo" SET "faceHidden" = true WHERE "albumId" = ${a.id}::uuid AND NOT "faceHidden"
            AND id IN (SELECT "photoId" FROM removed) RETURNING id
        )
        SELECT DISTINCT r."photoId" AS id, h.id IS NOT NULL AS changed
        FROM removed r LEFT JOIN hidden h ON h.id = r."photoId"`
      const album = await this.hidden(tx, a.id, matched.map((p) => p.id))
      return { album, hidden: matched.filter((p) => p.changed).length }
    })
    if (hidden) await this.profiles.tidy(a.id)
    await this.albums.cleanupHidden(album)
    return { hidden }
  }
}
