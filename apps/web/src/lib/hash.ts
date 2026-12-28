import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'

export class Unreadable extends Error {}

const SLICE = 64 * 1024, CHUNK = 16 * 1024

// Pause the progress deadline while the page is hidden.
function visibleTimer(ms: number, expire: () => void) {
  let since = 0, timer: ReturnType<typeof setTimeout> | undefined
  const visibility = () => {
    if (timer !== undefined) {
      clearTimeout(timer)
      timer = undefined
      ms -= performance.now() - since
    }
    if (!globalThis.document?.hidden) {
      since = performance.now()
      timer = setTimeout(expire, Math.max(0, ms))
    }
  }
  globalThis.document?.addEventListener('visibilitychange', visibility)
  visibility()
  return () => {
    clearTimeout(timer)
    globalThis.document?.removeEventListener('visibilitychange', visibility)
  }
}

async function bounded<T>(work: Promise<T>) {
  let stop!: () => void
  const deadline = new Promise<never>((_, reject) => {
    stop = visibleTimer(60_000, () => reject(new Error('hash_failed')))
  })
  try { return await Promise.race([work, deadline]) }
  finally { stop() }
}

async function read(file: Blob, at: number) {
  try { return await file.slice(at, at + SLICE).arrayBuffer() }
  catch { throw new Unreadable() }
}

async function yieldTask() {
  const { port1, port2 } = new MessageChannel()
  try {
    await bounded(new Promise<void>((resolve) => {
      port1.onmessage = () => resolve()
      port2.postMessage(null)
    }))
  } finally { port1.close(); port2.close() }
}

// The lane can finish many small files in one turn. Carry elapsed time across
// file boundaries so a sequence of immediately resolved reads also yields.
let elapsed = 0
async function digest(file: Blob) {
  const hash = sha256.create()
  let start = performance.now() - elapsed
  elapsed = 0
  for (let at = 0; at < file.size; at += SLICE) {
    const bytes = new Uint8Array(await bounded(read(file, at)))
    for (let i = 0; i < bytes.length; i += CHUNK) {
      hash.update(bytes.subarray(i, i + CHUNK))
      if (performance.now() - start >= 4) { await yieldTask(); start = performance.now() }
    }
  }
  const result = bytesToHex(hash.digest())
  elapsed = performance.now() - start
  return result
}

// All album uploaders on the page share one lane. A failure only rejects its own job.
let lane = Promise.resolve()
export function hashFile(file: Blob) {
  const result = lane.then(() => digest(file))
  lane = result.then(() => {}, () => {})
  return result
}
