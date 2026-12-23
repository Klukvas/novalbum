import type { Uploader } from './uploader'

/** Remembers an unfinished upload of the photographer, so a closed tab does not leave them guessing what is missing.
 * Files of a whole shoot are too large to copy into the browser. Where the browser can hand out folder handles, those are kept instead. */
export interface Run { album: string; total: number; done: number; at: number }
type Handle = FileSystemHandle & { requestPermission?: (o: { mode: 'read' }) => Promise<PermissionState> }
let db: Promise<IDBDatabase> | null = null
const open = () => (db ??= new Promise((resolve, reject) => {
  const r = indexedDB.open('studio-uploads', 1)
  r.onupgradeneeded = () => { r.result.createObjectStore('runs', { keyPath: 'album' }); r.result.createObjectStore('roots') }
  r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error)
}))
async function run<T>(store: 'runs' | 'roots', mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
  try { const d = await open(); return await new Promise<T>((resolve, reject) => { const r = fn(d.transaction(store, mode).objectStore(store)); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error) }) } catch { return null }
}
const lock = (id: string) => `upload-${id}`

export function watchRun(album: string, up: Uploader) {
  let on = false, timer: ReturnType<typeof setTimeout> | undefined, release = () => {}
  // At most once in two seconds, and always the latest numbers.
  const save = () => { timer = undefined; const s = up.snapshot(); if (on) void run('runs', 'readwrite', (x) => x.put({ album, total: s.total, done: s.done + s.duplicate, at: Date.now() })) }
  up.subscribe(() => {
    if (up.snapshot().active) {
      // The lock says "this tab is on it", so another tab of the same album stays quiet.
      if (!on) { on = true; void navigator.locks?.request(lock(album), { ifAvailable: true }, () => new Promise<void>((r) => { release = r; if (!on) r() })) }
      timer ??= setTimeout(save, 2000)
    } else if (on) { on = false; clearTimeout(timer); timer = undefined; release(); void forgetRun(album) }
  })
}
export async function forgetRun(album: string) { await run('runs', 'readwrite', (s) => s.delete(album)); await run('roots', 'readwrite', (s) => s.delete(album)) }
export async function findRun(album: string): Promise<(Run & { roots: boolean }) | null> {
  const r = (await run('runs', 'readonly', (s) => s.get(album))) as Run | null | undefined
  if (!r || r.done >= r.total || Date.now() - r.at > 14 * 86_400_000) return null
  if ((await navigator.locks?.query())?.held?.some((x) => x.name === lock(album))) return null
  return { ...r, roots: !!((await run('roots', 'readonly', (s) => s.get(album))) as Handle[] | null)?.length }
}
export const saveRoots = (album: string, roots: FileSystemHandle[]) => run('roots', 'readwrite', (s) => s.put(roots, album))
/** Null when the browser or the person said no: then the files are chosen by hand. */
export async function openRoots(album: string): Promise<File[] | null> {
  const roots = (await run('roots', 'readonly', (s) => s.get(album))) as Handle[] | null, out: File[] = []
  if (!roots?.length) return null
  const walk = async (h: FileSystemHandle): Promise<void> => {
    if (h.kind === 'file') { out.push(await (h as FileSystemFileHandle).getFile()); return }
    for await (const x of (h as FileSystemDirectoryHandle & { values(): AsyncIterable<FileSystemHandle> }).values()) await walk(x)
  }
  try { for (const h of roots) { if (h.requestPermission && (await h.requestPermission({ mode: 'read' })) !== 'granted') return null; await walk(h) } } catch { return null } // the folder was moved or the disk is unplugged
  return out.filter((f) => !f.name.startsWith('.') && !/^(Thumbs\.db|desktop\.ini)$/i.test(f.name))
}
