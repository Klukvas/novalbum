import type { UploadPlan } from '@app/shared'
import { api, ApiError } from './api'
import { dropFile, savedFiles, saveFile } from './store'

export type State = 'waiting' | 'hashing' | 'sending' | 'done' | 'duplicate' | 'failed'
export interface Entry { id: string; name: string; size: number; mime: string; file: Blob; state: State; sent: number; error: string | null; photoId?: string; sha?: string; tries: number; takenAt?: string }
export interface Snapshot { total: number; done: number; duplicate: number; failed: number; bytes: number; sentBytes: number; active: boolean; offline: boolean; speed: number; entries: Entry[] }

const MIME: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heic: 'image/heic', heif: 'image/heif', mp4: 'video/mp4', mov: 'video/quicktime', m4v: 'video/x-m4v' }
export const ACCEPT = 'image/jpeg,image/png,image/webp,image/heic,image/heif,video/mp4,video/quicktime,.heic,.heif,.mov'
const ext = (n: string) => n.split('.').pop()?.toLowerCase() ?? ''
export const supported = (f: { name: string }) => ext(f.name) in MIME
const FATAL = new Set(['unsupported_type', 'photo_too_large', 'video_too_large', 'quota_exceeded', 'album_full', 'guest_limit', 'album_guest_limit', 'blocked', 'read_only', 'uploads_off', 'guest_required', 'signed_out', 'not_found', 'unreadable', 'uploading_elsewhere'])
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * Resumable uploads. The server and the storage own the truth about finished parts,
 * so resuming only means asking again. Views get one snapshot per frame at most,
 * which keeps the page responsive with thousands of files.
 */
export class Uploader {
  private entries: Entry[] = []
  private byId = new Map<string, Entry>()
  private listeners = new Set<() => void>()
  private running = 0
  private dirty = false
  private hasher: Worker | null = null
  private hashing = new Map<string, (sha: string | null) => void>()
  private samples: [number, number][] = []
  private snap: Snapshot = { total: 0, done: 0, duplicate: 0, failed: 0, bytes: 0, sentBytes: 0, active: false, offline: false, speed: 0, entries: [] }
  onSettled?: () => void

  constructor(private readonly base: string, private readonly opts: { parallel: number; persist: boolean }) {
    if (typeof window === 'undefined') return
    window.addEventListener('online', () => { this.touch(); this.pump() })
    window.addEventListener('offline', () => this.touch())
  }
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn) } }
  snapshot = () => this.snap

  private touch() {
    if (this.dirty) return
    this.dirty = true
    setTimeout(() => { this.dirty = false; this.publish() }, 120)
  }
  private publish() {
    let done = 0, duplicate = 0, failed = 0, bytes = 0, sentBytes = 0
    for (const e of this.entries) { bytes += e.size; if (e.state === 'done') done++; else if (e.state === 'duplicate') duplicate++; else if (e.state === 'failed') failed++; sentBytes += e.state === 'done' || e.state === 'duplicate' || e.state === 'failed' ? e.size : e.sent }
    const now = Date.now(), active = done + duplicate + failed < this.entries.length
    this.samples.push([now, sentBytes]); while (this.samples.length > 2 && now - this.samples[0]![0] > 15_000) this.samples.shift()
    const [t0, b0] = this.samples[0]!, speed = now - t0 > 1500 ? Math.max(0, ((sentBytes - b0) / (now - t0)) * 1000) : 0
    const was = this.snap.active
    this.snap = { total: this.entries.length, done, duplicate, failed, bytes, sentBytes, active, offline: !navigator.onLine, speed, entries: this.entries }
    this.listeners.forEach((l) => l())
    if (was && !active) this.onSettled?.()
  }

  add(files: File[]) {
    const fresh = files.map((f): Entry => ({ id: crypto.randomUUID(), name: f.name, size: f.size, mime: f.type || MIME[ext(f.name)] || '', file: f, state: supported(f) || /^(image|video)\//.test(f.type) ? 'waiting' : 'failed', error: supported(f) || /^(image|video)\//.test(f.type) ? null : 'unsupported_type', sent: 0, tries: 0, takenAt: f.lastModified ? new Date(f.lastModified).toISOString() : undefined }))
    if (!this.snap.active) this.samples = []
    this.push(fresh)
    if (this.opts.persist) void (async () => { for (const e of fresh) if (e.state === 'waiting') await saveFile({ id: e.id, scope: this.base, blob: e.file, name: e.name, mime: e.mime, at: Date.now() }) })()
  }
  /** Files left over from a closed tab. */
  async restore() {
    if (!this.opts.persist) return 0
    const left = (await savedFiles(this.base)).filter((s) => !this.byId.has(s.id))
    const old = left.filter((s) => Date.now() - s.at > 3 * 86_400_000), live = left.filter((s) => !old.includes(s))
    for (const s of old) void dropFile(s.id)
    this.push(live.map((s) => ({ id: s.id, name: s.name, size: s.blob.size, mime: s.mime, file: s.blob, state: 'waiting', error: null, sent: 0, tries: 0, sha: s.sha })))
    return live.length
  }
  private push(list: Entry[]) { for (const e of list) this.byId.set(e.id, e); this.entries = [...this.entries, ...list]; this.touch(); this.pump() }
  retry(id?: string) { for (const e of this.entries) if (e.state === 'failed' && (!id || e.id === id) && e.error !== 'unsupported_type') { e.state = 'waiting'; e.error = null; e.tries = 0; e.sent = 0 } this.touch(); this.pump() }
  dismiss(id: string) { const e = this.byId.get(id); if (!e) return; this.byId.delete(id); this.entries = this.entries.filter((x) => x.id !== id); void dropFile(id); if (e.photoId && e.state !== 'done') void api('DELETE', `${this.base}/uploads/${e.photoId}`).catch(() => {}); this.touch() }
  clear() { if (this.snap.active) return; this.entries = []; this.byId.clear(); this.samples = []; this.publish() }

  private pump() {
    if (typeof navigator !== 'undefined' && !navigator.onLine) return
    while (this.running < this.opts.parallel) {
      const e = this.entries.find((x) => x.state === 'waiting')
      if (!e) return
      e.state = 'hashing'; this.running++
      void this.send(e).finally(() => { this.running--; this.touch(); this.pump() })
    }
  }
  private hash(e: Entry): Promise<string | null> {
    if (!this.hasher) {
      this.hasher = new Worker(new URL('./hash.worker.ts', import.meta.url), { type: 'module' })
      this.hasher.onmessage = ({ data }: MessageEvent<{ id: string; sha: string | null }>) => { this.hashing.get(data.id)?.(data.sha); this.hashing.delete(data.id) }
    }
    return new Promise((resolve) => { this.hashing.set(e.id, resolve); this.hasher!.postMessage({ id: e.id, file: e.file }) })
  }
  private async send(e: Entry) {
    try {
      if (!e.sha) { const sha = await this.hash(e); if (!sha) throw new ApiError('unreadable', 0); e.sha = sha; if (this.opts.persist) void saveFile({ id: e.id, scope: this.base, blob: e.file, name: e.name, mime: e.mime, sha, at: Date.now() }) }
      e.state = 'sending'; this.touch()
      const [plan] = await api<UploadPlan[]>('POST', `${this.base}/uploads`, { files: [{ id: e.id, name: e.name, size: e.size, mime: e.mime, sha256: e.sha, takenAt: e.takenAt }] })
      if (plan!.action === 'rejected') throw new ApiError(plan!.reason, 400)
      e.photoId = plan!.photoId
      if (plan!.action === 'done') { this.finish(e, 'duplicate'); return }
      if (plan!.action === 'put') await put(plan!.url, e.file, plan!.headers, (n) => { e.sent = n; this.touch() })
      else {
        const { partSize, partCount, done } = plan!, have = new Set(done), todo = Array.from({ length: partCount }, (_, i) => i + 1).filter((n) => !have.has(n))
        let base = done.reduce((s, n) => s + Math.min(partSize, e.size - (n - 1) * partSize), 0)
        e.sent = base; this.touch()
        for (let i = 0; i < todo.length; i += 10) {
          const urls = await api<{ part: number; url: string }[]>('POST', `${this.base}/uploads/${e.photoId}/parts`, { parts: todo.slice(i, i + 10) })
          for (const { part, url } of urls) { const blob = e.file.slice((part - 1) * partSize, part * partSize); await put(url, blob, {}, (n) => { e.sent = base + n; this.touch() }); base += blob.size; e.sent = base }
        }
      }
      await api('POST', `${this.base}/uploads/${e.photoId}/complete`)
      this.finish(e, 'done')
    } catch (err) {
      const code = err instanceof ApiError ? err.code : 'server_error'
      if (FATAL.has(code) || (code === 'invalid_input')) { this.fail(e, code); return }
      if (!navigator.onLine) { e.state = 'waiting'; this.touch(); return }
      if (++e.tries >= 8) { this.fail(e, code); return }
      const wait = Number((err as ApiError).data?.retryAfter ?? 0) * 1000
      await sleep(Math.max(wait, Math.min(20_000, 600 * 2 ** e.tries)))
      if (e.state === 'sending' || e.state === 'hashing') e.state = 'waiting'
    }
  }
  private finish(e: Entry, state: 'done' | 'duplicate') { e.state = state; e.sent = e.size; void dropFile(e.id); this.touch() }
  private fail(e: Entry, error: string) { e.state = 'failed'; e.error = error; if (error !== 'offline') void dropFile(e.id); this.touch() }
  /** Marks files the server could not process after they had arrived. */
  markBroken(photoId: string, error: string) { const e = this.entries.find((x) => x.photoId === photoId); if (e && e.state !== 'failed') { e.state = 'failed'; e.error = error; this.touch() } }
}

/** XHR because fetch has no upload progress. A stalled connection is dropped and retried. */
function put(url: string, body: Blob, headers: Record<string, string>, progress: (n: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const x = new XMLHttpRequest()
    let timer = 0
    const alive = () => { clearTimeout(timer); timer = window.setTimeout(() => x.abort(), 45_000) }
    const fail = () => { clearTimeout(timer); reject(new ApiError(navigator.onLine ? 'interrupted' : 'offline', x.status)) }
    x.open('PUT', url)
    for (const [k, v] of Object.entries(headers)) x.setRequestHeader(k, v)
    x.upload.onprogress = (e) => { alive(); progress(e.loaded) }
    x.onload = () => { clearTimeout(timer); if (x.status >= 200 && x.status < 300) resolve(); else fail() }
    x.onerror = fail; x.onabort = fail
    alive(); x.send(body)
  })
}
