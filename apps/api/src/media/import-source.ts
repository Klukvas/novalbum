import { createWriteStream } from 'node:fs'
import { open, stat, statfs } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import yauzl from 'yauzl'
import { limits } from '@app/config'
import { env } from '../core/env'
import { outbound, Refused, type Reply } from '../core/outbound'

/** Ends the whole import with a reason the photographer can act on. Anything else is retried. */
export class ImportStop extends Error { constructor(readonly code: string) { super(code) } }
export interface SourceFile { /** Stable within one import, so a repeated run recognises its own files. */ key: string; name: string; size: number; mime: string; takenAt: string | null; sha256?: string; open: () => Promise<Readable> }
export type Source = { kind: 'drive'; id: string; resourceKey: string | null } | { kind: 'archive'; url: string }

/** Turns what people actually copy from the address bar into something that can be downloaded. */
export function parseSource(raw: string): Source | null {
  let u: URL
  try { u = new URL(/^[a-z]+:\/\//i.test(raw) ? raw : `https://${raw}`) } catch { return null }
  if (u.protocol !== 'https:' && !(env.IMPORT_ALLOW_LOCAL && u.protocol === 'http:')) return null
  if (!u.hostname.includes('.') && !u.hostname.startsWith('[')) return null
  if (u.hostname === 'drive.google.com') {
    const id = /\/(?:folders|file\/d)\/([\w-]{10,})/.exec(u.pathname)?.[1] ?? u.searchParams.get('id')
    return id && /^[\w-]{10,}$/.test(id) ? { kind: 'drive', id, resourceKey: u.searchParams.get('resourcekey') } : null
  }
  // Dropbox packs a shared folder into a ZIP by itself when asked for a download.
  if (/(^|\.)dropbox\.com$/.test(u.hostname)) u.searchParams.set('dl', '1')
  return { kind: 'archive', url: u.href }
}
const hidden = (path: string) => path.split('/').some((p) => p.startsWith('.') || p === '__MACOSX') || /(^|\/)(Thumbs\.db|desktop\.ini)$/i.test(path)
const MIME: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heic: 'image/heic', heif: 'image/heif', mp4: 'video/mp4', m4v: 'video/x-m4v', mov: 'video/quicktime' }
export const mimeOf = (name: string) => MIME[name.split('.').pop()!.toLowerCase()] ?? 'application/octet-stream'
export const pause = (ms: number) => new Promise((r) => setTimeout(r, ms))

// --- ZIP
/** The archive goes to disk first: most services stream it without a length or ranges, so it cannot be read in place. */
export async function fetchArchive(get: (headers: Record<string, string>) => Promise<Reply>, dir: string, progress: (loaded: number, size: number | null) => Promise<void>) {
  const file = join(dir, 'archive.zip'), max = env.IMPORT_MAX_GB * 1e9
  let size: number | null = null, tag: string | undefined
  for (let attempt = 0; ; attempt++) {
    const have = await stat(file).then((s) => s.size, () => 0)
    try {
      const r = await get(have && tag ? { range: `bytes=${have}-`, 'if-range': tag } : {})
      if (r.status === 416 && size !== null && have === size) { r.body.resume(); break }
      if (r.status !== 200 && r.status !== 206) { r.body.resume(); if ([401, 403, 404, 410].includes(r.status)) throw new ImportStop('import_closed'); throw new Error(`download ${r.status}`) }
      if (/^text\/html/.test(r.headers['content-type'] ?? '')) { r.body.destroy(); throw new ImportStop('import_page') }
      const more = r.status === 206, length = Number(r.headers['content-length']) || null
      size = length === null ? null : length + (more ? have : 0)
      // Only a strong tag proves that the rest belongs to the same file.
      tag = r.headers['accept-ranges'] === 'bytes' && r.headers.etag && !r.headers.etag.startsWith('W/') ? r.headers.etag : undefined
      const disk = await statfs(tmpdir()), free = disk.bavail * disk.bsize - 2e9, room = Math.min(max, free + (more ? have : 0))
      if (size !== null && size > room) { r.body.destroy(); throw new ImportStop('import_too_large') }
      let loaded = more ? have : 0, told = Date.now()
      await progress(loaded, size)
      const meter = new Transform({ transform(c: Buffer, _e, cb) {
        loaded += c.length
        if (loaded > room) return cb(new ImportStop('import_too_large'))
        if (Date.now() - told < 2000) return cb(null, c)
        told = Date.now(); progress(loaded, size).then(() => cb(null, c), cb)
      } })
      await pipeline(r.body, meter, createWriteStream(file, { flags: more ? 'a' : 'w' }))
      if (size !== null && loaded !== size) throw new Error('download cut short')
      await progress(loaded, loaded)
      break
    } catch (e) {
      if (e instanceof ImportStop || (e as { fatal?: boolean }).fatal) throw e
      if (e instanceof Refused || ['ENOTFOUND', 'ERR_INVALID_URL'].includes((e as NodeJS.ErrnoException).code ?? '')) throw new ImportStop('import_closed')
      if (attempt >= 4) throw new ImportStop('import_unreachable')
      await pause(2000 * 2 ** attempt)
    }
  }
  const h = await open(file), b = Buffer.alloc(4)
  try { await h.read(b, 0, 4, 0) } finally { await h.close() }
  if (!['PK\x03\x04', 'PK\x05\x06'].includes(b.toString('latin1'))) throw new ImportStop('import_not_zip')
  return file
}
/** Reads the list of files. Paths inside are only labels here and never become paths on disk. */
export async function readArchive(file: string): Promise<{ files: SourceFile[]; close: () => void }> {
  const zip = await new Promise<yauzl.ZipFile>((ok, no) => yauzl.open(file, { lazyEntries: true, autoClose: false, validateEntrySizes: true }, (e, z) => (e ? no(new ImportStop('import_not_zip')) : ok(z!))))
  const files: SourceFile[] = []
  try {
    await new Promise<void>((ok, no) => {
      zip.on('error', () => no(new ImportStop('import_not_zip'))); zip.on('end', () => ok())
      zip.on('entry', (e: yauzl.Entry) => {
        if (!e.fileName.endsWith('/') && !hidden(e.fileName)) {
          if (e.generalPurposeBitFlag & 1) { no(new ImportStop('import_locked')); return }
          if (files.length >= limits.importFiles) { no(new ImportStop('import_too_many')); return }
          const name = basename(e.fileName), at = e.getLastModDate()
          files.push({ key: `${e.fileName}:${e.crc32}`, name, size: e.uncompressedSize, mime: mimeOf(name), takenAt: Number.isNaN(at.getTime()) || at.getFullYear() < 1995 ? null : at.toISOString(), open: () => new Promise((yes, not) => zip.openReadStream(e, (err, s) => (err ? not(err) : yes(s!)))) })
        }
        zip.readEntry()
      })
      zip.readEntry()
    })
  } catch (e) { zip.close(); throw e }
  return { files, close: () => zip.close() }
}

// --- Google Drive, folders open to anyone with the link
interface DriveFile { id: string; name: string; mimeType: string; size?: string; sha256Checksum?: string; createdTime?: string; resourceKey?: string; shortcutDetails?: { targetId: string; targetMimeType: string; targetResourceKey?: string }; imageMediaMetadata?: { time?: string } }
const FOLDER = 'application/vnd.google-apps.folder', SHORTCUT = 'application/vnd.google-apps.shortcut'
const FIELDS = 'id,name,mimeType,size,sha256Checksum,createdTime,resourceKey,shortcutDetails'
export class Drive {
  private readonly keys = new Map<string, string>()
  async get(path: string, params: Record<string, string>, headers: Record<string, string> = {}): Promise<Reply> {
    const url = `${env.GOOGLE_DRIVE_URL}/${path}?${new URLSearchParams({ ...params, supportsAllDrives: 'true' })}`
    for (let attempt = 0; ; attempt++) {
      // The key travels in a header, so it never ends up in an address or a log.
      const r = await outbound(url, { ...headers, 'x-goog-api-key': env.GOOGLE_API_KEY!, ...(this.keys.size ? { 'x-goog-drive-resource-keys': [...this.keys].slice(-40).map(([i, k]) => `${i}/${k}`).join(',') } : {}) })
      if (r.status < 300) return r
      const text = await body(r)
      if ((r.status === 429 || r.status >= 500 || /rateLimitExceeded/i.test(text)) && attempt < 6) { await pause(Math.min(64_000, 1000 * 2 ** attempt + Math.random() * 1000)); continue }
      if ([400, 401].includes(r.status) || /keyInvalid|accessNotConfigured|SERVICE_DISABLED|API_KEY/i.test(text)) throw new ImportStop('import_drive_off')
      if ([403, 404].includes(r.status)) throw new ImportStop('import_closed')
      throw new Error(`drive ${r.status}`)
    }
  }
  private async json<T>(path: string, params: Record<string, string>) { return JSON.parse(await body(await this.get(path, params), 20e6)) as T }
  private remember(id: string, key?: string | null) { if (key && /^[\w-]+$/.test(key)) this.keys.set(id, key) }

  async root(s: Extract<Source, { kind: 'drive' }>) { this.remember(s.id, s.resourceKey); return this.json<DriveFile>(`files/${s.id}`, { fields: FIELDS }) }
  async folder(id: string): Promise<SourceFile[]> {
    const files: SourceFile[] = [], seen = new Set<string>(), queue = [id]
    for (let dir = queue.shift(); dir; dir = queue.shift()) {
      if (seen.has(dir)) continue // a shortcut may lead back to its own folder
      seen.add(dir)
      let pageToken = ''
      do {
        const r = await this.json<{ files: DriveFile[]; nextPageToken?: string }>('files', { q: `'${dir}' in parents and trashed = false`, pageSize: '1000', includeItemsFromAllDrives: 'true', orderBy: 'name', fields: `nextPageToken,files(${FIELDS})`, ...(pageToken ? { pageToken } : {}) })
        for (const f of r.files) {
          const link = f.mimeType === SHORTCUT ? f.shortcutDetails : undefined, target = link?.targetId ?? f.id, type = link?.targetMimeType ?? f.mimeType
          this.remember(target, link?.targetResourceKey ?? f.resourceKey)
          if (type === FOLDER) queue.push(target)
          else if (link) { const real = await this.json<DriveFile>(`files/${target}`, { fields: FIELDS }).catch((e) => { if (e instanceof ImportStop && e.code === 'import_closed') return null; throw e }); if (real) files.push(this.file(real)) }
          else if (!hidden(f.name)) files.push(this.file(f))
          if (files.length > limits.importFiles) throw new ImportStop('import_too_many')
        }
        pageToken = r.nextPageToken ?? ''
      } while (pageToken)
    }
    return files
  }
  private file(f: DriveFile): SourceFile { return { key: f.id, name: basename(f.name), size: Number(f.size ?? 0), mime: f.mimeType, takenAt: f.createdTime ? new Date(f.createdTime).toISOString() : null, sha256: f.sha256Checksum, open: async () => (await this.get(`files/${f.id}`, { alt: 'media' })).body } }
}
async function body(r: Reply, max = 100_000) { const out: Buffer[] = []; let n = 0; for await (const c of r.body) { n += (c as Buffer).length; if (n > max) { r.body.destroy(); break } out.push(c as Buffer) } return Buffer.concat(out).toString('utf8') }
