/** Interface choices live in cookies, so the server renders the right language and theme at once. */
const YEAR = 31_536_000
export const setCookie = (k: string, v: string) => { document.cookie = `${k}=${v}; path=/; max-age=${YEAR}; samesite=lax` }
export const flag = { get: (k: string) => { try { return localStorage.getItem(k) === '1' } catch { return false } }, set: (k: string) => { try { localStorage.setItem(k, '1') } catch { /* storage blocked */ } }, clear: (k: string) => { try { localStorage.removeItem(k) } catch { /* storage blocked */ } } }
/** Selfies leave the phone no larger than the search needs. Re-encoding also drops EXIF. */
export async function shrinkSelfie(file: Blob, edge = 640): Promise<Blob | null> {
  try {
    const b = await createImageBitmap(file), k = Math.min(1, edge / Math.max(b.width, b.height)), c = document.createElement('canvas')
    c.width = Math.round(b.width * k); c.height = Math.round(b.height * k)
    const x = c.getContext('2d')!; x.imageSmoothingQuality = 'high'; x.drawImage(b, 0, 0, c.width, c.height); b.close()
    return await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9))
  } catch { return null }
}
