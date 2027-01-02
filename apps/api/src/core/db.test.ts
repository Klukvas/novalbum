import { afterAll, afterEach, expect, test, vi } from 'vitest'
import { Db, SLOW_QUERY_MS, SLOW_QUERY_WINDOW_MS, slowQueries } from './db'
import { log } from './log'

const CANARY = 'canary.person@example.test'
const db = new Db()
afterAll(() => db.$disconnect())
afterEach(() => { vi.restoreAllMocks() })
const warnings = () => {
  const spy = vi.spyOn(log, 'warn')
  return () => spy.mock.calls.filter((c) => c[1] === 'slow query').map((c) => c[0] as Record<string, unknown>)
}
const noValues = (lines: Record<string, unknown>[]) => {
  const text = JSON.stringify(lines)
  for (const c of [CANARY, 'canary', 'SELECT', 'pg_sleep', 'Photographer"', 'email']) expect(text).not.toContain(c)
  for (const l of lines) expect(Object.keys(l).every((k) => ['query', 'ms', 'skipped'].includes(k))).toBe(true)
}

test('a slow raw query writes its name and time only, also inside a transaction', async () => {
  const seen = warnings()
  await db.$queryRaw`SELECT pg_sleep(0.6)::text AS s, ${CANARY}::text AS v`
  await db.$transaction(async (tx) => { await tx.$queryRaw`SELECT pg_sleep(0.6)::text AS s, ${CANARY}::text AS v`; await tx.$queryRaw`SELECT 1` })
  await db.$queryRaw`SELECT ${CANARY}::text AS v`
  const lines = seen()
  // The second slow raw query falls in the same window and is counted, not written.
  expect(lines).toHaveLength(1)
  expect(lines[0]).toMatchObject({ query: 'raw' })
  expect(lines[0]!.ms).toBeGreaterThanOrEqual(SLOW_QUERY_MS)
  noValues(lines)
})

test('a model query slowed by a lock is named by model and operation, in a transaction too', async () => {
  const seen = warnings()
  const hold = db.$transaction(async (tx) => { await tx.$executeRaw`LOCK TABLE "Photographer" IN ACCESS EXCLUSIVE MODE`; await tx.$executeRaw`SELECT pg_sleep(0.7)` })
  await new Promise((ok) => setTimeout(ok, 100))
  const [rows] = await Promise.all([db.photographer.findMany({ where: { email: CANARY } }), hold])
  expect(rows).toEqual([])
  const held = db.$transaction(async (tx) => { await tx.$executeRaw`LOCK TABLE "Album" IN ACCESS EXCLUSIVE MODE`; await tx.$executeRaw`SELECT pg_sleep(0.7)` })
  await new Promise((ok) => setTimeout(ok, 100))
  await Promise.all([db.$transaction(async (tx) => tx.album.count({ where: { token: CANARY } })), held])
  const lines = seen().filter((l) => l.query !== 'raw')
  expect(lines.map((l) => l.query).sort()).toEqual(['Album.count', 'Photographer.findMany'])
  noValues(lines)
})

test('a flood of slow queries writes one line per name per window with the count left out', () => {
  let t = 0
  const out: Record<string, unknown>[] = [], slow = slowQueries((f) => out.push(f), () => t)
  slow('Photo.findMany', SLOW_QUERY_MS - 1)
  for (let i = 0; i < 50; i++) { slow('Photo.findMany', 900); slow('raw', 700); t += 100 }
  expect(out).toEqual([{ query: 'Photo.findMany', ms: 900 }, { query: 'raw', ms: 700 }])
  t += SLOW_QUERY_WINDOW_MS
  slow('Photo.findMany', 1200.4)
  expect(out.at(-1)).toEqual({ query: 'Photo.findMany', ms: 1200, skipped: 49 })
})
