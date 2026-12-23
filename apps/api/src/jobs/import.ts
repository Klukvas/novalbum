import { Injectable } from '@nestjs/common'
import type { Album } from '@prisma/client'
import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { limits } from '@app/config'
import type { Locale } from '@app/shared'
import { Db } from '../core/db'
import { env } from '../core/env'
import { AppError } from '../core/errors'
import { log } from '../core/log'
import { outbound } from '../core/outbound'
import { Drive, fetchArchive, ImportStop, parseSource, pause, readArchive, type SourceFile } from '../media/import-source'
import { kindOf, UploadService } from '../media/upload.service'
import { phrases } from '../notify/copy'
import { Notifier } from '../notify/notifier'
import { albumTitle } from '../studio/album.service'

const PARALLEL = 3
/** Someone pressed "Stop" or deleted the album. Nothing to report. */
class Gone extends Error { readonly fatal = true }
/** The same file in the same import always gets the same id, which makes a repeated run safe and its numbers right. */
export const fileId = (importId: string, key: string) => { const h = createHash('sha256').update(`${importId}:${key}`).digest('hex'); return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}` }

@Injectable()
export class ImportProcessor {
  constructor(private readonly db: Db, private readonly uploads: UploadService, private readonly notifier: Notifier) {}

  async run(id: string) {
    const row = await this.db.import.findUnique({ where: { id }, include: { album: true } })
    if (!row || !['QUEUED', 'RUNNING'].includes(row.status) || row.album.deletedAt) return
    const dir = await mkdtemp(join(tmpdir(), 'imp-'))
    let close = () => {}
    try {
      await this.save(id, { status: 'RUNNING', total: 0, added: 0, duplicates: 0, failed: 0, problems: [], error: null })
      const src = parseSource(row.url)
      if (!src) throw new ImportStop('import_link')
      let files: SourceFile[] | undefined, get = (headers: Record<string, string>) => outbound((src as { url: string }).url, headers)
      if (src.kind === 'drive') {
        if (!env.GOOGLE_API_KEY) throw new ImportStop('import_drive_off')
        const drive = new Drive(), root = await drive.root(src)
        if (root.mimeType === 'application/vnd.google-apps.folder') files = await drive.folder(root.id)
        else get = (headers) => drive.get(`files/${root.id}`, { alt: 'media' }, headers)
      }
      if (!files) { const a = await readArchive(await fetchArchive(get, dir, (loaded, size) => this.save(id, { loaded: BigInt(loaded), size: size === null ? null : BigInt(size) }))); files = a.files; close = a.close }
      if (!files.length) throw new ImportStop('import_empty')
      await this.save(id, { total: files.length })
      const queue = files.entries()
      let stop: unknown
      await Promise.all(Array.from({ length: PARALLEL }, async (_, n) => { for (const [, f] of queue) { if (stop) return; try { await this.take(id, row.album, f, join(dir, `f${n}`)) } catch (e) { stop ??= e } } }))
      if (stop) throw stop
      // The link opens somebody's whole folder, so it is forgotten once it has done its job.
      await this.finish(id, { status: 'DONE', url: '' })
    } catch (e) {
      if (e instanceof Gone) return
      if (!(e instanceof ImportStop)) throw e
      await this.finish(id, { status: 'FAILED', error: e.code })
    } finally { close(); await rm(dir, { recursive: true, force: true }) }
  }
  private async save(id: string, data: object) { const r = await this.db.import.updateMany({ where: { id, status: { in: ['QUEUED', 'RUNNING'] }, album: { deletedAt: null } }, data }); if (!r.count) throw new Gone() }

  private async take(id: string, album: Album, f: SourceFile, file: string) {
    const kind = kindOf(f)
    let out = !kind ? 'unsupported_type' : f.size > (kind === 'PHOTO' ? limits.photoBytes : limits.ownVideoBytes) ? (kind === 'PHOTO' ? 'photo_too_large' : 'video_too_large') : !f.size ? 'broken_file' : null
    // Drive tells the checksum in advance, so photos that are already here are not downloaded again.
    if (!out && f.sha256) { const have = await this.db.photo.findFirst({ where: { albumId: album.id, sha256: f.sha256, status: { in: ['PROCESSING', 'READY'] } }, select: { id: true } }); if (have) out = have.id === fileId(id, f.key) ? 'added' : 'duplicate' }
    for (let attempt = 0; !out; attempt++) {
      try {
        const sha = createHash('sha256'); let size = 0
        const meter = new Transform({ transform(c: Buffer, _e, cb) { size += c.length; if (size > f.size) return cb(new Error('longer than declared')); sha.update(c); cb(null, c) } })
        await pipeline(await f.open(), meter, createWriteStream(file))
        if (size !== f.size) throw new Error('cut short')
        out = await this.uploads.ingest(album, { id: fileId(id, f.key), name: f.name.slice(0, 255), size, mime: f.mime, sha256: sha.digest('hex'), takenAt: f.takenAt }, file)
      } catch (e) {
        if (e instanceof ImportStop && e.code !== 'import_closed') throw e
        if (e instanceof AppError && e.code === 'read_only') throw new ImportStop('read_only')
        if (attempt >= 2 || e instanceof ImportStop) { log.warn({ import: id, err: String(e) }, 'import: file skipped'); out = 'import_file' } else await pause(1000 * 3 ** attempt)
      }
    }
    if (out === 'quota_exceeded' || out === 'pass_full') throw new ImportStop(out)
    if (out === 'added') return this.save(id, { added: { increment: 1 } })
    if (out === 'duplicate') return this.save(id, { duplicates: { increment: 1 } })
    await this.save(id, { failed: { increment: 1 } })
    // A short list is enough to act on. Three workers write at once, so the database appends.
    await this.db.$executeRaw`UPDATE "Import" SET problems = problems || ${JSON.stringify([{ name: f.name.slice(0, 200), reason: out }])}::jsonb WHERE id = ${id}::uuid AND jsonb_array_length(problems) < 100`
  }
  /** Also called when every retry is spent. */
  async finish(id: string, data: { status: 'DONE' | 'FAILED'; error?: string; url?: string }) {
    const r = await this.db.import.updateMany({ where: { id, status: { in: ['QUEUED', 'RUNNING'] } }, data: { ...data, finishedAt: new Date() } })
    if (!r.count) return
    const row = await this.db.import.findUnique({ where: { id }, include: { album: { include: { photographer: true } } } })
    if (!row || row.album.deletedAt) return
    const p = row.album.photographer, locale = p.locale as Locale, w = phrases[locale]
    await this.notifier.send({ kind: data.status === 'DONE' ? 'imported' : 'importFailed', to: p.email, locale, data: { album: albumTitle(row.album, locale), count: row.added, rest: [row.duplicates && `${w.importHad}: ${row.duplicates}.`, row.failed && `${w.importSkipped}: ${row.failed}.`].filter(Boolean).join(' '), url: `${env.APP_URL}/${locale}/studio/albums/${row.albumId}` } }, `import-${id}`)
  }
}
