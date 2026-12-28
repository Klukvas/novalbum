/* eslint-disable @typescript-eslint/no-explicit-any -- responses are read loosely in tests */
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
import { plans } from '@app/config'
import type { UploadPlan } from '@app/shared'
import { createApp } from '../src/http-app'
import { Db } from '../src/core/db'
import { startWorkers } from '../src/worker'

const BASE = `http://127.0.0.1:${process.env.PORT}/api`
export const photoFile = (name: string) => readFileSync(join(__dirname, '../../../design/synthetic-photos', name))
export interface Res<T = any> { status: number; body: T; headers: Headers }

/** A browser: keeps cookies and sends its own address. */
export class Client {
  jar = new Map<string, string>()
  constructor(readonly ip = `10.0.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`) {}
  async req<T = any>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Res<T>> {
    const bin = Buffer.isBuffer(body)
    const res = await fetch(BASE + path, {
      method, redirect: 'manual',
      headers: { 'x-forwarded-for': this.ip, cookie: [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '), ...(body !== undefined ? { 'content-type': bin ? 'application/octet-stream' : 'application/json' } : {}), ...headers },
      body: body === undefined ? undefined : bin ? new Uint8Array(body as Buffer) : JSON.stringify(body),
    })
    for (const c of res.headers.getSetCookie()) { const [pair] = c.split(';'); const i = pair!.indexOf('='); this.jar.set(pair!.slice(0, i), pair!.slice(i + 1)) }
    const text = await res.text()
    let parsed: unknown = text
    try { parsed = JSON.parse(text) } catch { /* not JSON */ }
    return { status: res.status, body: parsed as T, headers: res.headers }
  }
  get<T = any>(p: string) { return this.req<T>('GET', p) }
  post<T = any>(p: string, b: unknown = {}, h?: Record<string, string>) { return this.req<T>('POST', p, b, h) }
  put<T = any>(p: string, b: unknown) { return this.req<T>('PUT', p, b) }
  del<T = any>(p: string, b?: unknown) { return this.req<T>('DELETE', p, b) }
}

export async function start(opts: { workers: boolean }) {
  const app = await createApp()
  await app.listen(Number(process.env.PORT))
  const db = app.get(Db)
  for (const { id, ...p } of plans) await db.plan.upsert({ where: { id }, create: { id, ...p, bytes: BigInt(p.bytes) }, update: {} })
  const w = opts.workers ? await startWorkers() : null
  return { app, db, worker: w, stop: async () => { await w?.stop(); await app.close() } }
}
export async function studio(country = 'UA', ref?: string) {
  const c = new Client()
  const email = `s-${randomUUID()}@example.com`
  const r = await c.post('/auth/register', { email, password: 'correct horse battery', studio: 'Test Studio', locale: 'uk', country, ref })
  if (r.status !== 201) throw new Error(`register ${r.status} ${JSON.stringify(r.body)}`)
  return Object.assign(c, { email, id: (await c.get('/auth/me')).body.id as string })
}
export async function album(c: Client, extra: Record<string, unknown> = {}) {
  const { body } = await c.post('/studio/albums', { nameA: 'Соломія', nameB: 'Тарас', eventDate: '2026-08-15' })
  if (Object.keys(extra).length) await c.put(`/studio/albums/${body.id}`, extra)
  const full = (await c.get(`/studio/albums/${body.id}`)).body
  return { id: body.id as string, token: full.token as string, invite: new URL(full.invite).searchParams.get('i')!, full }
}
export async function guest(token: string, name: string | null = 'Оля') {
  const c = new Client()
  const r = await c.post(`/g/${token}/session`, { name })
  if (r.status !== 200) throw new Error(`session ${r.status}`)
  return c
}
/** Unique JPEG of roughly the requested size. */
export async function jpeg(bytes = 200_000, seed = Math.random()) {
  const side = Math.max(64, Math.round(Math.sqrt(bytes / 1.6)))
  return sharp({ create: { width: side, height: side, channels: 3, background: { r: Math.floor(seed * 255), g: 120, b: 90 }, noise: { type: 'gaussian', mean: 128, sigma: 60 } } }).jpeg({ quality: 90 }).toBuffer()
}
export const describeFile = (data: Buffer, name = 'IMG_1.jpg', mime = 'image/jpeg') => ({ id: randomUUID(), name, size: data.length, mime, sha256: createHash('sha256').update(data).digest('hex') })

/** What the browser does: init, send bytes straight to storage, complete. */
export async function upload(c: Client, base: string, data: Buffer, name = 'IMG_1.jpg', mime = 'image/jpeg', file = describeFile(data, name, mime)) {
  const init = await c.post<UploadPlan[]>(`${base}/uploads`, { files: [file] })
  if (init.status !== 200) throw new Error(`init ${init.status} ${JSON.stringify(init.body)}`)
  const plan = init.body[0]!
  if (plan.action === 'rejected') throw new Error(`init rejected: ${plan.reason}`)
  await sendBytes(c, base, plan, data)
  if (plan.action === 'put' || plan.action === 'multipart') { const r = await c.post(`${base}/uploads/${plan.photoId}/complete`); if (r.status !== 200) throw new Error(`complete ${r.status} ${JSON.stringify(r.body)}`) }
  return { plan, file, photoId: plan.photoId }
}
export async function sendBytes(c: Client, base: string, plan: UploadPlan, data: Buffer) {
  if (plan.action === 'put') { const r = await fetch(plan.url, { method: 'PUT', headers: plan.headers, body: new Uint8Array(data) }); if (!r.ok) throw new Error(`put ${r.status} ${await r.text()}`) }
  if (plan.action === 'multipart') await sendParts(c, base, plan, data)
}
export async function sendParts(c: Client, base: string, plan: Extract<UploadPlan, { action: 'multipart' }>, data: Buffer, only?: number[]) {
  const todo = (only ?? Array.from({ length: plan.partCount }, (_, i) => i + 1)).filter((n) => !plan.done.includes(n))
  for (let i = 0; i < todo.length; i += 10) {
    const urls = await c.post(`${base}/uploads/${plan.photoId}/parts`, { parts: todo.slice(i, i + 10) })
    for (const { part, url } of urls.body) { const r = await fetch(url, { method: 'PUT', body: new Uint8Array(data.subarray((part - 1) * plan.partSize, part * plan.partSize)) }); if (!r.ok) throw new Error(`part ${r.status}`) }
  }
}
export async function until<T>(fn: () => Promise<T | null | undefined | false>, ms = 45_000): Promise<T> {
  const end = Date.now() + ms
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 200)) }
}
