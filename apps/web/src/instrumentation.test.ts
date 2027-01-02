import assert from 'node:assert/strict'
import { test } from 'node:test'
import { REF, refFromDigest } from '@app/shared'
import { onRequestError } from './instrumentation.ts'

const EMAIL = 'canary.person@example.test', TOKEN = 'Qx7vN2kLm9PzR4tW'
const logged = async (err: unknown, routePath: string) => {
  const lines: string[] = [], original = console.error
  console.error = (line: string) => { lines.push(line) }
  try { await onRequestError(err, { path: `/a/${TOKEN}?e=${EMAIL}`, method: 'GET', headers: { cookie: `sid=${TOKEN}` } }, { routerKind: 'App Router', routePath, routeType: 'render', revalidateReason: undefined }) } finally { console.error = original }
  assert.equal(lines.length, 1)
  for (const c of [EMAIL, TOKEN, 'canary']) assert.ok(!lines[0]!.includes(c), lines[0])
  return JSON.parse(lines[0]!) as Record<string, unknown>
}

test('a crash while rendering logs the number the page shows, without its message or address', async () => {
  const err = Object.assign(new TypeError(`no album for ${EMAIL} at /a/${TOKEN}`), { digest: '2338285423' })
  const line = await logged(err, '/a/[token]')
  assert.deepEqual(Object.keys(line).sort(), ['kind', 'level', 'msg', 'ref', 'route', 'service', 'time', 'type'])
  assert.equal(line.ref, refFromDigest('2338285423'))
  assert.deepEqual({ type: line.type, route: line.route, service: line.service, level: line.level }, { type: 'TypeError', route: '/a/[token]', service: 'web', level: 50 })
})

test('the page reads the same number shape as the API writes', async () => {
  const { readFileSync } = await import('node:fs')
  assert.ok(readFileSync(new URL('./lib/api.ts', import.meta.url), 'utf8').includes(`const REF = ${REF.source.replace(/^/, '/')}/`))
})

test('an error without a digest still gets a number; odd names and paths are left out', async () => {
  const err = new Error('x'); err.name = `Error ${EMAIL}`
  const line = await logged(err, `/a/${TOKEN} ${EMAIL}`)
  assert.match(String(line.ref), REF)
  assert.equal(line.type, 'Error')
  assert.equal(line.route, undefined)
  assert.match(String((await logged('thrown text', '/x')).ref), REF)
})
