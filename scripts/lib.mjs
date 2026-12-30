import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'

export const API = process.env.API ?? 'http://127.0.0.1:4000/api', ORIGIN = process.env.APP_URL ?? 'http://localhost:3000'
export const SOURCES = join(import.meta.dirname, '../design/synthetic-photos')
export const sources = () => readdirSync(SOURCES).filter((f) => f.endsWith('.jpg')).sort().map((f) => join(SOURCES, f))
export const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? fallback : typeof fallback === 'number' ? Number(process.argv[i + 1]) : typeof fallback === 'boolean' ? true : process.argv[i + 1] }

/** Small client with its own cookie jar and address, so rate limits count it as a separate visitor (works only without an edge proxy). */
export function client() {
  const jar = new Map(), ip = `10.${randomBytes(3).join('.')}`
  const call = async (method, path, body) => {
    if (path === '/auth/register' && process.env.TEST_TERMS_VERSION) body = { termsVersion: process.env.TEST_TERMS_VERSION, ...body }
    const res = await fetch(API + path, { method, headers: { origin: ORIGIN, 'x-forwarded-for': ip, cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '), ...(body === undefined ? {} : { 'content-type': Buffer.isBuffer(body) ? 'application/octet-stream' : 'application/json' }) }, body: body === undefined ? undefined : Buffer.isBuffer(body) ? body : JSON.stringify(body) })
    for (const c of res.headers.getSetCookie()) { const [kv] = c.split(';'), i = kv.indexOf('='); jar.set(kv.slice(0, i), kv.slice(i + 1)) }
    const text = await res.text(), data = text ? JSON.parse(text) : null
    if (!res.ok) throw Object.assign(new Error(`${method} ${path}: ${res.status} ${text}`), { status: res.status, data })
    return data
  }
  call.jar = jar
  return call
}
export async function upload(call, base, { name, bytes, mime = 'image/jpeg' }) {
  const [plan] = await call('POST', `${base}/uploads`, { files: [{ id: randomUUID(), name, size: bytes.length, mime, sha256: createHash('sha256').update(bytes).digest('hex') }] })
  if (plan.action === 'rejected') throw new Error(`${name}: ${plan.reason}`)
  if (plan.action === 'done') return plan.photoId
  const put = async (url, body, headers = {}) => { const r = await fetch(url, { method: 'PUT', body, headers }); if (!r.ok) throw new Error(`PUT ${r.status} ${await r.text()}`) }
  if (plan.action === 'put') await put(plan.url, bytes, plan.headers)
  else {
    const todo = Array.from({ length: plan.partCount }, (_, i) => i + 1).filter((n) => !plan.done.includes(n))
    for (let i = 0; i < todo.length; i += 10) for (const { part, url } of await call('POST', `${base}/uploads/${plan.photoId}/parts`, { parts: todo.slice(i, i + 10) })) await put(url, bytes.subarray((part - 1) * plan.partSize, part * plan.partSize))
  }
  await call('POST', `${base}/uploads/${plan.photoId}/complete`)
  return plan.photoId
}
export async function pool(items, n, fn) { let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; await fn(items[k], k) } })) }
/** Makes a byte-unique JPEG without touching pixels: a comment segment right after SOI. */
export function unique(jpeg) { const c = randomBytes(16), seg = Buffer.concat([Buffer.from([0xff, 0xfe, 0, 18]), c]); return Buffer.concat([jpeg.subarray(0, 2), seg, jpeg.subarray(2)]) }
