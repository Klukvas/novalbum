import { Injectable } from '@nestjs/common'
import { S3ServiceException } from '@aws-sdk/client-s3'
import type { Album, Guest, Photo } from '@prisma/client'
import { limits } from '@app/config'
import type { FileInput, UploadPlan } from '@app/shared'
import { randomToken } from '../core/crypto'
import { Db, isUnique } from '../core/db'
import { AppError, notFound } from '../core/errors'
import { createReadStream } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { Queues } from '../core/queues'
import { Quota } from '../core/quota'
import { originalKey, Storage } from '../core/storage'

export const SINGLE_PUT = 10_000_000
const PART = 8 * 1024 * 1024
export const partSize = (size: number) => Math.max(PART, Math.ceil(size / 9000 / 1024 / 1024) * 1024 * 1024)
const PHOTO = /\.(jpe?g|png|webp|hei[cf])$/i, VIDEO = /\.(mp4|mov|m4v)$/i
export const kindOf = (f: { name: string; mime: string }) => (PHOTO.test(f.name) || /^image\/(jpeg|png|webp|hei[cf])$/.test(f.mime) ? 'PHOTO' : VIDEO.test(f.name) || /^video\/(mp4|quicktime|x-m4v)$/.test(f.mime) ? 'VIDEO' : null)

export type Uploader = { album: Album; guest: Guest | null }

@Injectable()
export class UploadService {
  constructor(private readonly db: Db, private readonly storage: Storage, private readonly quota: Quota, private readonly queues: Queues) {}

  /** Idempotent by content: repeating it never reserves quota twice and returns how to continue. */
  async init(who: Uploader, files: FileInput[]): Promise<UploadPlan[]> {
    const room = await this.quota.album(who.album)
    if (room.readOnly) throw new AppError(402, 'read_only')
    const out: UploadPlan[] = []
    for (const f of files) out.push(await this.initOne(who, f, room))
    return out
  }
  private async initOne(who: Uploader, f: FileInput, room: { bytes: bigint }): Promise<UploadPlan> {
    const c = await this.claim(who, f, room, randomUUID())
    return 'photo' in c ? this.plan(who.album, c.photo, f.id) : c.plan
  }
  /** A file that is already on this machine: an import. Safe to repeat after a crash. */
  async ingest(album: Album, f: FileInput, file: string): Promise<string> {
    const room = await this.quota.album(album)
    if (room.readOnly) throw new AppError(402, 'read_only')
    const who = { album, guest: null }, c = await this.claim(who, f, room, f.id)
    if (!('photo' in c)) return c.plan.action === 'rejected' ? c.plan.reason : c.plan.action === 'done' && c.plan.photoId !== f.id ? 'duplicate' : 'added'
    const { photo } = c, key = originalKey(album.id, photo.id)
    if (photo.uploadId) { await this.storage.abortMultipart(key, photo.uploadId); await this.db.photo.updateMany({ where: { id: photo.id, status: 'UPLOADING' }, data: { uploadId: null } }) }
    // Concurrent adds share this key. Only the first source write wins, even across retries.
    try { await this.storage.put('originals', key, createReadStream(file), photo.mime, undefined, '*') } catch (e) {
      if (!(e instanceof S3ServiceException) || e.$metadata.httpStatusCode !== 412) throw e
    }
    await this.complete(who, photo.id, true)
    // The same picture twice in one archive: both workers may meet here, only one of them brought it in.
    return photo.id === f.id ? 'added' : 'duplicate'
  }
  /** Finds or creates the row for a file and reserves its bytes. */
  private async claim({ album, guest }: Uploader, f: FileInput, room: { bytes: bigint }, newId: string, retry = false): Promise<{ photo: Photo } | { plan: UploadPlan }> {
    const reject = (reason: string) => ({ plan: { id: f.id, action: 'rejected' as const, reason } })
    const kind = kindOf(f)
    if (!kind) return reject('unsupported_type')
    if (f.size > (kind === 'PHOTO' ? limits.photoBytes : limits.videoBytes) && (guest || kind === 'PHOTO')) return reject(kind === 'PHOTO' ? 'photo_too_large' : 'video_too_large')
    if (f.size > limits.ownVideoBytes) return reject('video_too_large')

    let photo = await this.db.photo.findFirst({ where: { albumId: album.id, OR: [{ id: f.id }, { sha256: f.sha256 }] } })
    if (photo?.status === 'FAILED') {
      // An import can reuse its id, which BullMQ still holds for the failed job.
      if (photo.id === newId) await (photo.kind === 'VIDEO' ? this.queues.all.video.remove(`video-${photo.id}`) : this.queues.all.images.remove(`thumb-${photo.id}`))
      await this.discard(photo)
      photo = null
    }
    if (photo && photo.sha256 !== f.sha256) return reject('id_conflict')
    if (photo?.visibility === 'QUARANTINED') return reject('blocked')
    const mine = photo && photo.guestId === (guest?.id ?? null)
    if (photo?.status === 'UPLOADING' && !mine) return reject('uploading_elsewhere')
    if (photo && photo.status !== 'UPLOADING') return { plan: { id: f.id, photoId: photo.id, action: 'done', duplicate: true } }
    if (!photo) {
      const taken = f.takenAt ? new Date(f.takenAt) : null
      try {
        photo = await this.db.$transaction(async (tx) => {
          await this.quota.reserve(tx, album, room, BigInt(f.size), guest?.id ?? null)
          return tx.photo.create({ data: {
    // eslint-disable-next-line no-control-regex
            id: newId, albumId: album.id, source: guest ? 'GUEST' : 'PHOTOGRAPHER', guestId: guest?.id, kind, filename: f.name.replace(/[/\\\x00-\x1f]/g, '_'), mime: f.mime || 'application/octet-stream', bytes: BigInt(f.size), sha256: f.sha256,
            secret: randomToken(12), sortAt: taken ?? new Date(), visibility: guest?.role === 'GUEST' && album.premoderate ? 'PENDING' : 'VISIBLE',
          } })
        })
      } catch (e) {
        // Two tabs sent the same file: the transaction rolled back, the winner's row is used.
        if (isUnique(e) && !retry) return this.claim({ album, guest }, f, room, newId, true)
        if (isUnique(e)) return reject('id_conflict')
        if (e instanceof AppError) return reject(e.code)
        throw e
      }
    }
    return { photo }
  }
  private async plan(album: Album, photo: Photo, clientId: string): Promise<UploadPlan> {
    const key = originalKey(album.id, photo.id), size = Number(photo.bytes)
    const ps = partSize(size), partCount = Math.ceil(size / ps)
    const multipart = (done: number[]): UploadPlan => ({ id: clientId, photoId: photo.id, action: 'multipart', partSize: ps, partCount, done })
    if (await this.storage.size('originals', key) !== null) {
      // A lost response: even older clients go straight to complete when all parts are done.
      if (photo.uploadId) await this.storage.abortMultipart(key, photo.uploadId)
      return multipart(Array.from({ length: partCount }, (_, i) => i + 1))
    }
    if (size < SINGLE_PUT) return { id: clientId, photoId: photo.id, action: 'put', url: await this.storage.presignPut(key, size, photo.mime), headers: { 'Content-Type': photo.mime, 'If-None-Match': '*' } }
    const parts = photo.uploadId && await this.storage.parts(key, photo.uploadId)
    if (parts) return multipart(parts.map((p) => p.PartNumber))
    const uploadId = await this.storage.createMultipart(key, photo.mime)
    const claimed = await this.db.photo.updateMany({ where: { id: photo.id, secret: photo.secret, status: 'UPLOADING', uploadId: photo.uploadId }, data: { uploadId } })
    // Both clients request part URLs by photo id, so they will use the winning upload.
    if (!claimed.count) await this.storage.abortMultipart(key, uploadId)
    return multipart([])
  }
  private async own({ album, guest }: Uploader, id: string) {
    const photo = await this.db.photo.findFirst({ where: { id, albumId: album.id, guestId: guest?.id ?? null, source: guest ? 'GUEST' : 'PHOTOGRAPHER' } })
    if (!photo) throw notFound()
    return photo
  }
  async parts(who: Uploader, id: string, numbers: number[]) {
    const photo = await this.own(who, id)
    if (!photo.uploadId || photo.status !== 'UPLOADING') throw new AppError(409, 'upload_restart')
    const max = Math.ceil(Number(photo.bytes) / partSize(Number(photo.bytes)))
    return Promise.all(numbers.filter((n) => n <= max).map(async (n) => ({ part: n, url: await this.storage.presignPart(originalKey(who.album.id, id), photo.uploadId!, n) })))
  }
  /** Safe to repeat: only the call that flips UPLOADING to PROCESSING enqueues work. */
  async complete(who: Uploader, id: string, calm = false) {
    const photo = await this.own(who, id)
    if (photo.status !== 'UPLOADING') return { status: photo.status }
    const key = originalKey(who.album.id, id), size = Number(photo.bytes)
    if (photo.uploadId) {
      const parts = await this.storage.parts(key, photo.uploadId)
      if (parts) {
        const need = Math.ceil(size / partSize(size))
        const missing = Array.from({ length: need }, (_, i) => i + 1).filter((n) => !parts.some((p) => p.PartNumber === n))
        if (missing.length) throw new AppError(409, 'parts_missing', { missing })
        try { await this.storage.completeMultipart(key, photo.uploadId, parts) } catch (e) {
          if (!(e instanceof S3ServiceException) || ![409, 412].includes(e.$metadata.httpStatusCode ?? 0)) throw e
          await this.storage.abortMultipart(key, photo.uploadId)
        }
      }
    }
    const actual = await this.storage.size('originals', key)
    if (actual === null) throw new AppError(409, 'upload_restart')
    if (actual !== size) { await this.discard(photo); throw new AppError(409, 'size_mismatch') }
    const flipped = await this.db.photo.updateMany({ where: { id, secret: photo.secret, status: 'UPLOADING' }, data: { status: 'PROCESSING', uploadId: null } })
    if (flipped.count) await (photo.kind === 'VIDEO' ? this.queues.video(id) : this.queues.image('thumb', id, calm))
    return { status: 'PROCESSING' }
  }
  async cancel(who: Uploader, id: string) { const p = await this.own(who, id); if (p.status === 'UPLOADING') await this.discard(p) }
  async statuses({ album }: Uploader, ids: string[]) { return this.db.photo.findMany({ where: { albumId: album.id, id: { in: ids } }, select: { id: true, status: true, error: true } }) }

  async discard(photo: Photo) {
    const gone = await this.db.$transaction(async (tx) => {
      const r = await tx.photo.deleteMany({ where: { id: photo.id, secret: photo.secret, status: photo.status } })
      if (r.count) await this.quota.release(tx, photo)
      return r.count
    })
    if (!gone) return
    const key = originalKey(photo.albumId, photo.id)
    if (photo.uploadId) await this.storage.abortMultipart(key, photo.uploadId)
    await this.storage.remove('originals', [key])
  }
}
