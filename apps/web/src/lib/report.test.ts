import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { report } from './report.ts'

const TOKEN = 'Qx7vN2kLm9PzR4tW', INVITE = 'iNv1t3AbCdEfGhIjKlMnOpQrStUvWxYz', SITE = 'https://studio-olena.example'

test('what leaves for Sentry: a release and frames a map can be applied to, nothing of the page', async (t) => {
  const bodies: string[] = []
  let arrived: () => void
  const got = new Promise<void>((resolve) => { arrived = resolve })
  const server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c)).on('end', () => { bodies.push(Buffer.concat(chunks).toString()); res.end('{}'); arrived() })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const dsn = `http://${'a1'.repeat(16)}@127.0.0.1:${(server.address() as AddressInfo).port}/1`

  const err = new TypeError(`x is undefined at ${SITE}/a/${TOKEN}?i=${INVITE}`)
  err.stack = [`TypeError: ${err.message}`,
    `    at onClick (${SITE}/_next/static/chunks/022v_j6zwaanb.js?dpl=${TOKEN}:1:2045)`,
    `    at ${SITE}/a/${TOKEN}?i=${INVITE}:3:1`].join('\n')
  const ref = report({ sentry: dsn, release: '0123456789ab' }, err, 'render')
  assert.ok(ref)
  await got

  const body = bodies.join('\n')
  for (const c of [TOKEN, INVITE, 'studio-olena', '/a/']) assert.ok(!body.includes(c), `${c} in ${body}`)
  const event = body.split('\n').map((l) => JSON.parse(l)).find((p) => p.exception)
  assert.equal(event.platform, 'javascript')
  assert.equal(event.release, '0123456789ab')
  assert.equal(event.tags.ref, ref)
  assert.deepEqual(event.exception.values[0].stacktrace.frames, [
    { filename: '[other]', lineno: 3, colno: 1, in_app: true },
    { filename: '/_next/static/chunks/022v_j6zwaanb.js', abs_path: 'app:///_next/static/chunks/022v_j6zwaanb.js', function: 'onClick', lineno: 1, colno: 2045, in_app: true },
  ])
})
