import { afterEach, expect, test, vi } from 'vitest'
import { Cdn } from './cdn'
import { env } from './env'
import type { Queues } from './queues'
import type { RedisService } from './redis'

const make = () => {
  const list = new Set<string>(), jobs: string[] = []
  const client = { sadd: async (_: string, ...v: string[]) => v.forEach((x) => list.add(x)), srandmember: async (_: string, n: number) => [...list].slice(0, n), srem: async (_: string, ...v: string[]) => v.forEach((x) => list.delete(x)) }
  return { list, jobs, cdn: new Cdn({ client } as unknown as RedisService, { cleanup: async (n: string) => jobs.push(n) } as unknown as Queues) }
}
const answers = (...codes: number[]) => { const f = vi.fn(async (_: string, _i: RequestInit) => new Response('{}', { status: codes.shift() ?? 200 })); vi.stubGlobal('fetch', f); return f }
afterEach(() => { vi.unstubAllGlobals(); Object.assign(env, { CLOUDFLARE_ZONE_ID: undefined, CLOUDFLARE_API_TOKEN: undefined }) })

test('a refused purge is kept and sent again, by folder and in hundreds', async () => {
  Object.assign(env, { CLOUDFLARE_ZONE_ID: 'z', CLOUDFLARE_API_TOKEN: 't' })
  const { cdn, list, jobs } = make(), f = answers(429)
  await cdn.forget('album/one/', ...Array.from({ length: 120 }, (_, i) => `album/${i}`)); expect(jobs).toEqual(['purge'])
  await expect(cdn.flush()).rejects.toThrow('cdn purge 429'); expect(list.size).toBe(121)
  expect(await cdn.flush()).toBe(121); expect(list.size).toBe(0)
  const sent = f.mock.calls.slice(1).map((c) => JSON.parse(c[1].body as string).prefixes as string[])
  expect(sent.map((p) => p.length)).toEqual([100, 21]); expect(sent[0]![0]).toBe(`${env.MEDIA_URL.replace(/^https?:\/\//, '')}/album/one`)
})
test('nothing is collected without Cloudflare', async () => { const { cdn, list, jobs } = make(); await cdn.forget('a/b'); expect(list.size + jobs.length).toBe(0) })
