import { env } from '../core/env'

export interface DetectedFace { box: [number, number, number, number]; score: number; embedding: number[]; crop: string }
/** Boundary of the face service. Mode B can call the same detector without storing embeddings. */
export async function detectFaces(jpeg: Buffer, opts: { crops: boolean; timeoutMs?: number }): Promise<{ model: string; faces: DetectedFace[] }> {
  const res = await fetch(`${env.FACES_URL}/detect?crops=${opts.crops ? 1 : 0}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream', authorization: `Bearer ${env.FACES_TOKEN}` }, body: new Uint8Array(jpeg), signal: AbortSignal.timeout(opts.timeoutMs ?? 30_000) })
  if (!res.ok) throw new Error(`faces service ${res.status}`)
  return res.json() as Promise<{ model: string; faces: DetectedFace[] }>
}
export const vec = (v: number[]) => `[${v.map((x) => x.toFixed(6)).join(',')}]`
