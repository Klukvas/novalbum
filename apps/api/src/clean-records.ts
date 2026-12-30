import type { Album, Photo, Prisma } from '@prisma/client'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'
import type { Db } from './core/db'
import type { Storage } from './core/storage'

type Mode = 'count' | 'inspect' | 'apply'
type Row = Photo & { album: Album }
const run = promisify(execFile)
const counts = () => ({ checked: 0, extras: 0, clean: 0, wouldChange: 0, changed: 0, unresolved: 0, missing: 0, skipped: 0 })
const sources = () => ({ GUEST: counts(), PHOTOGRAPHER: counts() })

async function digest(input: NodeJS.ReadableStream) {
  const hash = createHash('sha256')
  await pipeline(input, hash)
  return hash.digest('hex')
}

async function content(file: string, kind: Photo['kind'], side: string) {
  if (kind === 'VIDEO') {
    const args = ['-v', 'error', '-xerror', '-i', file, '-map', '0:V', '-map', '0:a?']
    // Packet hashes alone cannot tell whether a damaged stream decodes.
    const { stdout, stderr } = await run('ffmpeg', [...args, '-c', 'copy', '-f', 'streamhash', '-', '-map', '0:V', '-map', '0:a?', '-f', 'null', '-'], { timeout: 600_000 })
    if (stderr.trim() || !stdout.includes(',v,SHA256=')) throw new Error()
    return { proof: stdout, trailer: undefined }
  }
  const { default: sharp } = await import('sharp')
  const { sniff, imageTrailer } = await import('./jobs/images')
  const data = await readFile(file), type = sniff(data)
  if (!type || type === 'video') throw new Error()
  const tail = imageTrailer(data)
  const trailer = tail.length ? createHash('sha256').update(tail).digest('hex') : undefined
  let inputs = [file]
  if (type === 'heif') {
    // A second ftyp box belongs to the movie and can make libheif reject the still.
    file += '.heic'
    await writeFile(file, data.subarray(0, data.length - tail.length))
    const dir = await mkdtemp(file + side)
    await run('heif-convert', [file, join(dir, 'frame.png')], { timeout: 60_000 })
    inputs = (await readdir(dir)).sort().map(name => join(dir, name))
    if (!inputs.length) throw new Error()
  }
  // Read the container itself: conversion may apply rotation or omit the profile.
  const { stdout } = await run('exiftool', ['-j', '-n', '-b', '-Orientation', '-Rotation', '-ICC_Profile', file], { timeout: 120_000, maxBuffer: 16 << 20 })
  const frames = []
  for (const input of inputs) {
    const image = sharp(input, { animated: true, limitInputPixels: 300_000_000 })
    const { width, height, pages, pageHeight, depth, channels, space } = await image.metadata()
    const pixels = await digest(image.toColourspace(space).raw({ depth }))
    frames.push({ width, height, pages, pageHeight, depth, channels, space, pixels })
  }
  return { proof: JSON.stringify([stdout, frames]), trailer }
}

export async function cleanRecords(mode: Mode, db: Db, storage?: Storage, stopped = () => false, withExtras = false) {
  const apply = mode === 'apply', where = { unsubscribed: true }
  const eligible: Prisma.PhotoWhereInput = { status: 'READY', album: { deletedAt: null } }
  const active = { ...eligible, archivedAt: null }
  const archives = await db.export.aggregate({ where: { status: 'READY', expiresAt: { gt: new Date() } }, _count: true, _max: { expiresAt: true } })
  const totals = {
    mode, toDelete: apply ? 0 : await db.subscriber.count({ where }), deleted: 0,
    failedUploads: await db.photo.count({ where: { ...active, status: 'FAILED' } }),
    archived: await db.photo.count({ where: { ...eligible, archivedAt: { not: null } } }),
    readyArchives: archives._count, latestExpiry: archives._max.expiresAt, originals: { PHOTO: sources(), VIDEO: sources() },
    issues: [] as { id: string; reason: string }[], interrupted: false,
  }
  if (mode === 'count') {
    for (const row of await db.photo.groupBy({ by: ['kind', 'source'], where: active, _count: true })) totals.originals[row.kind][row.source].checked = row._count
    totals.interrupted = stopped()
    return totals
  }
  const { Storage, originalKey, isConflict } = await import('./core/storage')
  const { AlbumService } = await import('./studio/album.service')
  const { cleanOriginal } = await import('./jobs/images')
  const store = storage ?? new Storage()
  if (apply && !stopped()) {
    for (let attempt = 1; !stopped(); attempt++) {
      if (await store.checkOriginalIfMatch().catch(() => false)) break
      if (attempt === 3) throw new Error(probeError)
    }
    if (!stopped()) totals.deleted = (await db.subscriber.deleteMany({ where })).count
  }
  // Only the original was written here. Previews, crops and archives may belong to another upload.
  async function sweep(current: Row, etag: string) {
    const albums = new AlbumService(db, store, undefined!, undefined!, undefined!, undefined!)
    albums.hideFiles = async () => {}
    albums.wipePhotoFiles = () => store.removeOriginalIfMatch(originalKey(current.albumId, current.id), etag)
    await albums.sweepAfterJob(current)
  }

  async function check(photo: Photo) {
    const { id, albumId, source, kind, sha256 } = photo, key = originalKey(albumId, id)
    const group = totals.originals[kind][source]
    const recheck = () => db.photo.findFirst({ where: { ...active, id, albumId, source, kind, sha256 }, include: { album: true } })
    group.checked++
    let dir, reason = 'recheck'
    try {
      dir = await mkdtemp(join(tmpdir(), 'clean-'))
      const file = join(dir, 'in')
      const downloaded: { etag?: string } = {}
      const row = await recheck()
      if (!row) { group.skipped++; return }
      const { album } = row
      reason = 'download'
      let original
      try { original = await store.download('originals', key, file, downloaded) } catch (e) {
        const err = e as { name?: string; $metadata?: { httpStatusCode?: number } }
        if (err.$metadata?.httpStatusCode === 404 || err.name === 'NoSuchKey') { group.missing++; return }
        throw e
      }
      reason = 'identity'
      const bytes = await digest(createReadStream(file))
      reason = 'decode'
      const before = await content(file, kind, 'before')
      reason = 'clean'
      const { changed } = await cleanOriginal(file, photo, album.keepGps)
      if (!changed || bytes === await digest(createReadStream(file))) { group.clean++; return }
      reason = 'decode'
      const after = await content(file, kind, 'after')
      if (before.proof !== after.proof) { reason = 'content mismatch'; throw new Error() }
      if (before.trailer && before.trailer !== after.trailer) {
        group.extras++
        if (!withExtras) return
      }
      if (bytes !== sha256 && original !== sha256) { reason = 'identity'; throw new Error() }
      if (!apply) { group.wouldChange++; return }
      if (!downloaded.etag) { reason = 'etag'; throw new Error() }
      const write = { IfMatch: downloaded.etag, ContentLength: (await stat(file)).size, etag: undefined as string | undefined }
      reason = 'recheck'
      const current = await recheck()
      if (!current || current.album.keepGps !== album.keepGps) { group.skipped++; return }
      reason = 'upload'
      try { await store.put('originals', key, createReadStream(file), current.mime, kind === 'PHOTO' ? current.sha256 : undefined, write) }
      catch (e) {
        if (isConflict(e)) { group.skipped++; return }
        throw e
      }
      reason = 'sweep'
      if (!write.etag) throw new Error()
      await sweep(current, write.etag)
      group.changed++
    } catch {
      group.unresolved++
      totals.issues.push({ id, reason })
    } finally { if (dir) await rm(dir, { recursive: true, force: true }) }
  }

  let last: string | undefined
  while (!stopped()) {
    const rows: Photo[] = await db.photo.findMany({ where: { ...active, id: last ? { gt: last } : undefined }, orderBy: { id: 'asc' }, take: 25 })
    if (!rows.length) break
    for (const row of rows) {
      if (stopped()) break
      await check(row)
      last = row.id
    }
  }
  totals.interrupted = stopped()
  return totals
}

const probeError = 'Could not verify PutObject If-Match in originals. Cleanup stopped.'

export function parseArgs(args: string[]) {
  if (!args.length) return { mode: 'count' as const, withExtras: false }
  const withExtras = args.includes('--with-extras')
  if (args.length !== (withExtras ? 2 : 1)) return null
  if (args.includes('--apply')) return { mode: 'apply' as const, withExtras }
  if (args.includes('--inspect')) return { mode: 'inspect' as const, withExtras }
  return null
}

async function main(args: string[]) {
  const options = parseArgs(args)
  if (!options) {
    console.error('Usage: node dist/clean-records.js [(--inspect | --apply) [--with-extras]]')
    process.exitCode = 2
    return
  }
  let stopped = false
  const stop = () => { stopped = true; process.exitCode = 1 }
  process.on('SIGINT', stop).on('SIGTERM', stop)
  const { Db } = await import('./core/db')
  const db = new Db()
  try {
    const result = await cleanRecords(options.mode, db, undefined, () => stopped, options.withExtras)
    if (result.issues.length) process.exitCode = 1
    console.log(JSON.stringify(result))
  } finally { await db.$disconnect() }
}
if (require.main === module) void main(process.argv.slice(2)).catch(e => { console.error(e.message === probeError ? probeError : 'Record cleanup failed'); process.exitCode = 1 })
