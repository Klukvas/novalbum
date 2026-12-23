/** Small IndexedDB wrapper: files a guest picked survive a closed tab until they are uploaded. */
export interface Saved { id: string; scope: string; blob: Blob; name: string; mime: string; sha?: string; at: number }
let db: Promise<IDBDatabase> | null = null
const open = () => (db ??= new Promise((resolve, reject) => {
  const r = indexedDB.open('album-uploads', 1)
  r.onupgradeneeded = () => r.result.createObjectStore('files', { keyPath: 'id' }).createIndex('scope', 'scope')
  r.onsuccess = () => resolve(r.result)
  r.onerror = () => reject(r.error)
}))
async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
  try { const d = await open(); return await new Promise<T>((resolve, reject) => { const r = fn(d.transaction('files', mode).objectStore('files')); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error) }) }
  catch { return null } // private mode or a full disk: uploading still works, only resuming after a reload does not
}
export const saveFile = (f: Saved) => run('readwrite', (s) => s.put(f))
export const dropFile = (id: string) => run('readwrite', (s) => s.delete(id))
export const savedFiles = async (scope: string) => ((await run('readonly', (s) => s.index('scope').getAll(scope))) ?? []) as Saved[]
