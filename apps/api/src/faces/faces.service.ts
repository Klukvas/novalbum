import { Injectable } from '@nestjs/common'
import { Prisma, type Album, type Guest } from '@prisma/client'
import { randomUUID } from 'node:crypto'
import sharp from 'sharp'
import { Db } from '../core/db'
import { env } from '../core/env'
import { AppError, badRequest } from '../core/errors'
import { Queues } from '../core/queues'
import { Storage } from '../core/storage'
import { ProfileService } from '../studio/profile.service'
import { detectFaces, vec, type DetectedFace } from './faces.client'

const cropPrefix = (albumId: string, photoId: string) => `a/${albumId}/f/${photoId}/`

@Injectable()
export class FacesService {
  constructor(private readonly db: Db, private readonly storage: Storage, private readonly queues: Queues, private readonly profiles: ProfileService) {}

  async enable(a: Album) {
    await this.db.album.update({ where: { id: a.id }, data: { faceSearchMode: 'A', faceConsentAt: new Date(), version: { increment: 1 } } })
    const todo = await this.db.photo.findMany({ where: { albumId: a.id, kind: 'PHOTO', status: 'READY', facesDone: false, visibility: { not: 'QUARANTINED' } }, select: { id: true } })
    if (todo.length) await this.queues.images('faces', todo.map((p) => p.id))
  }
  /** Turning search off erases all biometric data of the album, the stop list included. */
  async disable(a: Album) {
    await this.db.album.update({ where: { id: a.id }, data: { faceSearchMode: 'off', faceConsentAt: null, version: { increment: 1 } } })
    await this.erase(a.id)
  }
  async erase(albumId: string) {
    await this.db.$transaction([
      this.db.face.deleteMany({ where: { albumId } }), this.db.faceStop.deleteMany({ where: { albumId } }), this.db.faceMatch.deleteMany({ where: { photo: { albumId } } }), this.db.faceReject.deleteMany({ where: { photo: { albumId } } }),
      this.db.photo.updateMany({ where: { albumId }, data: { facesDone: false } }),
    ])
    await this.storage.removePrefix('originals', `a/${albumId}/f/`)
  }

  /** Worker step for one photo. Repeating it replaces the previous result. */
  async index(albumId: string, photoId: string, jpeg: Buffer) {
    const { model, faces } = await detectFaces(jpeg, { crops: true })
    const rows = faces.map((f) => ({ id: randomUUID(), f, key: '' }))
    for (const r of rows) { r.key = `${cropPrefix(albumId, photoId)}${r.id}.jpg`; await this.storage.put('originals', r.key, Buffer.from(r.f.crop, 'base64'), 'image/jpeg') }
    const old = await this.db.face.findMany({ where: { photoId }, select: { cropKey: true } })
    const stored = await this.db.$transaction(async (tx) => {
      // The lock orders this against disable(): nothing is written once search is off.
      const [album] = await tx.$queryRaw<{ mode: string }[]>`SELECT "faceSearchMode"::text AS mode FROM "Album" WHERE id = ${albumId}::uuid AND "deletedAt" IS NULL FOR SHARE`
      if (album?.mode !== 'A') return false
      await tx.face.deleteMany({ where: { photoId } })
      if (rows.length) {
        await tx.face.createMany({ data: rows.map((r) => ({ id: r.id, albumId, photoId, cropKey: r.key, score: r.f.score, size: Math.round(Math.min(r.f.box[2], r.f.box[3])) })) })
        await tx.$executeRaw`INSERT INTO "FaceEmbedding" ("faceId","albumId","photoId",model,embedding) VALUES ${Prisma.join(rows.map((r) => Prisma.sql`(${r.id}::uuid, ${albumId}::uuid, ${photoId}::uuid, ${model}, ${vec(r.f.embedding)}::vector)`))}`
        await tx.$executeRaw`UPDATE "Photo" SET "faceHidden" = true WHERE id = ${photoId}::uuid AND EXISTS (SELECT 1 FROM "FaceEmbedding" e JOIN "FaceStop" s ON s."albumId" = e."albumId" WHERE e."photoId" = ${photoId}::uuid AND 1 - (e.embedding <=> s.embedding) >= ${env.FACE_THRESHOLD})`
      }
      await tx.photo.update({ where: { id: photoId }, data: { facesDone: true } })
      return true
    })
    const unused = stored ? old.map((o) => o.cropKey) : rows.map((r) => r.key)
    if (unused.length) await this.storage.remove('originals', unused)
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
    const [{ stopped }] = await this.db.$queryRaw<[{ stopped: boolean }]>`SELECT EXISTS (SELECT 1 FROM "FaceStop" WHERE "albumId" = ${a.id}::uuid AND 1 - (embedding <=> ${v}::vector) >= ${env.FACE_THRESHOLD}) AS stopped`
    if (stopped) throw new AppError(409, 'face_hidden')
    const rows = await this.db.$queryRaw<{ photoId: string }[]>`
      SELECT e."photoId" FROM "FaceEmbedding" e JOIN "Photo" p ON p.id = e."photoId"
      WHERE e."albumId" = ${a.id}::uuid AND p.status = 'READY' AND p.visibility = 'VISIBLE' AND NOT p."faceHidden" AND NOT EXISTS (SELECT 1 FROM "FaceReject" r WHERE r."guestId" = ${g.id}::uuid AND r."photoId" = e."photoId")
      GROUP BY e."photoId" HAVING max(1 - (e.embedding <=> ${v}::vector)) >= ${env.FACE_THRESHOLD}`
    await this.db.$transaction([
      this.db.faceMatch.deleteMany({ where: { guestId: g.id } }),
      this.db.faceMatch.createMany({ data: rows.map((r) => ({ guestId: g.id, photoId: r.photoId })), skipDuplicates: true }),
      this.db.dailyStat.upsert({ where: { albumId_day: { albumId: a.id, day: new Date(new Date().toISOString().slice(0, 10)) } }, create: { albumId: a.id, day: new Date(new Date().toISOString().slice(0, 10)), searches: 1 }, update: { searches: { increment: 1 } } }),
    ])
    return { found: rows.length }
  }
  async forget(g: Guest) { await this.db.$transaction([this.db.faceMatch.deleteMany({ where: { guestId: g.id } }), this.db.faceReject.deleteMany({ where: { guestId: g.id } })]) }
  /** "Not me": the photo leaves this guest's results and stays in the album. */
  async reject(g: Guest, photoId: string) {
    await this.db.$transaction(async (tx) => {
      if ((await tx.faceMatch.deleteMany({ where: { guestId: g.id, photoId } })).count) await tx.faceReject.create({ data: { guestId: g.id, photoId } })
    })
  }

  async hideMe(a: Album, g: Guest, body: unknown) {
    const face = await this.selfie(body), v = vec(face.embedding)
    const n = await this.db.$transaction(async (tx) => {
      await tx.$executeRaw`INSERT INTO "FaceStop" (id,"albumId",embedding) VALUES (${randomUUID()}::uuid, ${a.id}::uuid, ${v}::vector)`
      await tx.faceMatch.deleteMany({ where: { guestId: g.id } })
      const hidden = await tx.$executeRaw`UPDATE "Photo" SET "faceHidden" = true WHERE NOT "faceHidden" AND id IN (SELECT "photoId" FROM "FaceEmbedding" WHERE "albumId" = ${a.id}::uuid AND 1 - (embedding <=> ${v}::vector) >= ${env.FACE_THRESHOLD})`
      await tx.album.update({ where: { id: a.id }, data: { version: { increment: 1 } } })
      return hidden
    })
    if (n) await this.profiles.tidy(a.id)
    return { hidden: n }
  }
}
