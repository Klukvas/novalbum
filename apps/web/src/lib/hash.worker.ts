import { createSHA256 } from 'hash-wasm'

/** Reads in slices, so a 300 MB video never sits in memory at once. */
self.onmessage = async ({ data: { id, file } }: MessageEvent<{ id: string; file: Blob }>) => {
  try {
    const h = await createSHA256()
    for (let at = 0; at < file.size; at += 4 << 20) h.update(new Uint8Array(await file.slice(at, at + (4 << 20)).arrayBuffer()))
    self.postMessage({ id, sha: h.digest('hex') })
  } catch { self.postMessage({ id, sha: null }) }
}
