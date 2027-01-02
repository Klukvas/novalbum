import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { afterAll, beforeAll, expect, test } from 'vitest'

// Each case runs in its own process: the SDK installs process-wide handlers, and the entry file name sets the service.
const TOKEN = 'Qx7vN2kLm9PzR4tW', INVITE = 'iNv1t3AbCdEfGhIjKlMnOpQrStUvWxYz', EMAIL = 'canary.person@example.test', IP = '203.0.113.77'
const COOKIE = `sid=s%3AsIdVaLuE0123456789.SiGn; g_${TOKEN.slice(0, 10)}=gUeStVaLuE42; p_${TOKEN.slice(0, 10)}=PiNvAlUe77`
const PRESIGNED = 'https://s3.eu-central.example/originals/a/clx1abc2def/o/clx3ghi4jkl?X-Amz-Signature=CANARYSIG'
const CANARIES = [TOKEN, TOKEN.slice(0, 10), INVITE, EMAIL, 'canary.person', IP, 'sIdVaLuE', 'gUeStVaLuE', 'PiNvAlUe', 'CANARYSIG', 'clx1abc2def', 'NESTEDCANARY', 'reset-5f2a', 'studio-olena.example', 'Olena Kovalenko']
const EVENT_KEYS = ['event_id', 'timestamp', 'platform', 'level', 'environment', 'server_name', 'release', 'sdk', 'exception', 'message', 'tags', 'contexts']
const hex = 'ab'.repeat(16)

let ingest: Server, port = 0, dir = ''
const bodies: string[] = []
beforeAll(async () => {
  ingest = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c)).on('end', () => {
      const raw = Buffer.concat(chunks)
      bodies.push((req.headers['content-encoding'] === 'gzip' ? gunzipSync(raw) : raw).toString('utf8') + `\n${req.url}`)
      res.writeHead(200, { 'content-type': 'application/json' }).end('{}')
    })
  })
  await new Promise<void>((ok) => ingest.listen(0, '127.0.0.1', ok))
  port = (ingest.address() as { port: number }).port
  dir = mkdtempSync(join(tmpdir(), 'log-test-'))
})
afterAll(() => { ingest.close(); rmSync(dir, { recursive: true, force: true }) })

/** Runs `body` in a child whose entry file is `<name>.js`; `capture`, `Sentry` and `http` are in scope. */
const run = (name: string, env: Record<string, string>, body: string) => {
  const file = join(dir, `${name}.js`)
  writeFileSync(file, `
const fs = require('node:fs'), swc = require(${JSON.stringify(require.resolve('@swc/core'))})
require.extensions['.ts'] = (m, f) => m._compile(swc.transformSync(fs.readFileSync(f, 'utf8'), { filename: f, module: { type: 'commonjs' }, jsc: { parser: { syntax: 'typescript', decorators: true }, transform: { legacyDecorator: true, decoratorMetadata: true }, target: 'es2022' } }).code, f)
const { capture } = require(${JSON.stringify(join(__dirname, 'log.ts'))})
const Sentry = require(${JSON.stringify(require.resolve('@sentry/node'))}), http = require('node:http')
${body}`)
  return new Promise<{ code: number | null; out: string }>((ok) => {
    const child = spawn(process.execPath, [file], { env: { ...process.env, ...env } })
    let out = ''
    child.stdout.on('data', (c: Buffer) => { out += c.toString() })
    child.stderr.on('data', (c: Buffer) => { out += c.toString() })
    child.on('close', (code) => ok({ code, out }))
  })
}
const envelopes = () => bodies.splice(0).map((b) => {
  const [head, ...rest] = b.split('\n')
  const items: { type: string; payload: Record<string, unknown> }[] = []
  for (let i = 0; i + 1 < rest.length; i += 2) items.push({ type: (JSON.parse(rest[i]!) as { type: string }).type, payload: JSON.parse(rest[i + 1]!) as Record<string, unknown> })
  return { head: JSON.parse(head!) as Record<string, unknown>, items, raw: b }
})
const noCanary = (raw: string) => { for (const c of CANARIES) expect(raw, c).not.toContain(c) }

test('an error inside a guest request sends one event with allowed fields only', async () => {
  const { code, out } = await run('main', { NODE_ENV: 'development', SENTRY_DSN: `http://${hex}@127.0.0.1:${port}/1` }, `
const seen = []
const server = http.createServer((req, res) => {
  seen.push(Object.keys(req.headers))
  if (req.url === '/out') return res.end('ok')
  Sentry.setUser({ email: ${JSON.stringify(EMAIL)}, ip_address: ${JSON.stringify(IP)} })
  Sentry.setExtra('deep', { nested: { secret: 'NESTEDCANARY' } })
  Sentry.setTag('url', req.url)
  Sentry.addBreadcrumb({ message: ${JSON.stringify(EMAIL)} })
  const cause = new Error('PUT ${PRESIGNED} failed')
  const err = new Error('mail to ${EMAIL} for ' + req.url + ' with ' + req.headers.cookie + ' from ' + req.headers['x-forwarded-for'] + " open '/tmp/Olena Kovalenko.jpg'", { cause })
  err.meta = { email: ${JSON.stringify(EMAIL)} }
  capture(err, { path: '/api/guest/:token/join', method: req.method, id: 'reset-5f2a9c1e7b3d', email: ${JSON.stringify(EMAIL)} })
  res.end('ok')
}).listen(0, '127.0.0.1', async () => {
  const base = 'http://127.0.0.1:' + server.address().port
  await fetch(base + '/a/${TOKEN}/join?i=${INVITE}', { method: 'POST', headers: { cookie: ${JSON.stringify(COOKIE)}, 'x-forwarded-for': ${JSON.stringify(IP)}, 'x-forwarded-host': 'studio-olena.example', referer: 'https://studio-olena.example/a/${TOKEN}' } })
  await fetch(base + '/out')
  await new Promise((ok) => http.get(base + '/out', (r) => { r.resume(); r.on('end', ok) }))
  await Sentry.flush(5000)
  const integrations = Sentry.getClient().getOptions().integrations.map((i) => i.name)
  console.log(JSON.stringify({ integrations, traced: seen.some((h) => h.includes('sentry-trace') || h.includes('baggage')) }))
  server.close()
  await Sentry.close(2000)
})`)
  expect(code, out).toBe(0)
  const result = JSON.parse(out.trim().split('\n').at(-1)!) as { integrations: string[]; traced: boolean }
  expect(result).toEqual({ integrations: ['LinkedErrors', 'OnUncaughtException'], traced: false })
  const sent = envelopes()
  expect(sent).toHaveLength(1)
  const [envelope] = sent
  expect(envelope!.items.map((i) => i.type)).toEqual(['event'])
  for (const key of Object.keys(envelope!.head)) expect(['event_id', 'sent_at', 'sdk', 'trace', 'dsn']).toContain(key)
  noCanary(envelope!.raw)
  const event = envelope!.items[0]!.payload
  for (const key of Object.keys(event)) expect(EVENT_KEYS).toContain(key)
  expect(Object.keys(event.sdk as object).every((k) => ['name', 'version', 'integrations', 'packages', 'settings'].includes(k))).toBe(true)
  for (const name of (event.sdk as { integrations?: string[] }).integrations ?? []) expect(['LinkedErrors', 'OnUncaughtException']).toContain(name)
  expect(event).toMatchObject({ server_name: 'main', environment: 'development', level: 'error', tags: { route: '/api/guest/:token/join', method: 'POST' } })
  const values = (event.exception as { values: { value: string }[] }).values
  expect(values.map((v) => v.value)).toEqual(['PUT [url] failed', 'mail to [email] for [path] with [cookie]; [cookie]; [cookie] from [ip] open [value]'])
})

test('a malformed DSN means no client, nothing sent and nothing printed', async () => {
  const dsn = `http://${'AB'.repeat(16)}@127.0.0.1:${port}/1`
  for (const NODE_ENV of ['development', 'test']) {
    const { code, out } = await run('main', { NODE_ENV, LOG_LEVEL: 'info', SENTRY_DSN: dsn }, `
capture(new Error('boom'))
Sentry.flush(500).then(() => process.exit(Sentry.getClient() === undefined ? 0 : 3))`)
    expect(code, out).toBe(0)
    expect(out).not.toContain('ABAB')
    if (NODE_ENV === 'test') expect(out).toBe('')
  }
  await new Promise((ok) => setTimeout(ok, 300))
  expect(envelopes()).toEqual([])
})

test('an uncaught exception is reported and still ends the process', async () => {
  for (const SENTRY_DSN of ['', `http://${hex}@127.0.0.1:${port}/1`]) {
    const { code, out } = await run('worker', { NODE_ENV: 'development', SENTRY_DSN }, `setTimeout(() => { throw new Error('boom for ${EMAIL}') }, 10)`)
    expect(code, out).toBe(1)
  }
  const sent = envelopes()
  expect(sent).toHaveLength(1)
  noCanary(sent[0]!.raw)
  const event = sent[0]!.items[0]!.payload as { server_name: string; level: string; exception: { values: { value: string; mechanism: { type: string; handled: boolean } }[] } }
  expect(sent[0]!.items.map((i) => i.type)).toEqual(['event'])
  expect(event.server_name).toBe('worker')
  expect(event.exception.values[0]).toMatchObject({ value: 'boom for [email]', mechanism: { type: 'auto.node.onuncaughtexception', handled: false } })
})

test('frames name files from the application root in the image and in the repository', async () => {
  const app = join(__dirname, '../..')
  const stack = (base: string) => `Error: boom\n    at GuestController.join (${base}/dist/guest/guest.controller.js:305:5)\n    at run (${base}-other/x.js:1:2)\n    at open (/home/olena/other.js:3:4)\n    at node:internal/process/task_queues:105:5`
  const { code, out } = await run('main', { NODE_ENV: 'development', SENTRY_DSN: `http://${hex}@127.0.0.1:${port}/1` }, `
const { appRoot } = require(${JSON.stringify(join(__dirname, 'log.ts'))}), { scrubEvent } = require(${JSON.stringify(require.resolve('@app/shared'))})
const root = appRoot('/app/dist/core'), frames = (base) => [${JSON.stringify('/dist/guest/guest.controller.js')}, '-other/x.js'].map((f) => ({ filename: base + f })).concat({ filename: '/home/olena/other.js' }, { filename: 'node:internal/process/task_queues' })
const image = scrubEvent({ exception: { values: [{ stacktrace: { frames: frames('/app') } }] } }, { root }).exception.values[0].stacktrace.frames.map((f) => f.filename)
console.log(JSON.stringify({ root, image, repo: appRoot(${JSON.stringify(__dirname)}) }))
const err = new Error('boom'); err.stack = ${JSON.stringify(stack(app))}
capture(err)
Sentry.flush(5000).then(() => Sentry.close(2000))`)
  expect(code, out).toBe(0)
  expect(JSON.parse(out.trim().split('\n').at(-1)!)).toEqual({ root: '/app', image: ['dist/guest/guest.controller.js', '[other]', '[other]', '[other]'], repo: app })
  const sent = envelopes()
  expect(sent).toHaveLength(1)
  const frames = (sent[0]!.items[0]!.payload as { exception: { values: { stacktrace: { frames: { filename: string }[] } }[] } }).exception.values[0]!.stacktrace.frames
  // Sentry lists frames from the outermost call in.
  expect(frames.map((f) => f.filename)).toEqual(['[other]', '[other]', '[other]', 'dist/guest/guest.controller.js'])
  expect(sent[0]!.raw).not.toContain(app)
})

test('the same error raised 8 times sends 5 events', async () => {
  const { code, out } = await run('worker', { NODE_ENV: 'development', SENTRY_DSN: `http://${hex}@127.0.0.1:${port}/1` }, `
const fail = (n) => { try { throw new Error('job ' + n + ' failed') } catch (err) { capture(err, { queue: 'photos', job: 'process' }) } }
for (let n = 0; n < 8; n++) fail(n)
Sentry.flush(5000).then(() => Sentry.close(2000))`)
  expect(code, out).toBe(0)
  await new Promise((ok) => setTimeout(ok, 200))
  expect(envelopes().filter((e) => e.items.some((i) => i.type === 'event'))).toHaveLength(5)
})

const REF = /^[2-9A-HJKMNP-Z]{8}$/
const lines = (out: string) => out.split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l) as Record<string, unknown>)

test('an unexpected error answers, logs and reports the same number, with the release', async () => {
  const { code, out } = await run('main', { NODE_ENV: 'development', LOG_LEVEL: 'info', APP_RELEASE: '4d1aa2a1b2c3', SENTRY_DSN: `http://${hex}@127.0.0.1:${port}/1` }, `
const { ErrorFilter } = require(${JSON.stringify(join(__dirname, 'http.ts'))}), { AppError } = require(${JSON.stringify(join(__dirname, 'errors.ts'))})
const answer = (err, path) => {
  const res = { headersSent: false, setHeader() {}, status(s) { this.code = s; return this }, json(b) { this.body = b; return this } }
  const req = { method: 'POST', route: { path }, cookies: { sid: 'sIdVaLuE' } }
  new ErrorFilter().catch(err, { switchToHttp: () => ({ getResponse: () => res, getRequest: () => req }) })
  return { status: res.code, body: res.body }
}
const a = answer(new Error('mail to ${EMAIL} failed'), '/api/guest/:token/join')
const b = answer(new AppError(404, 'not_found'), '/api/guest/:token/join')
Sentry.flush(5000).then(() => { console.log(JSON.stringify({ a, b })); return Sentry.close(2000) })`)
  expect(code, out).toBe(0)
  const { a, b } = JSON.parse(out.trim().split('\n').at(-1)!) as { a: { status: number; body: { error: string; ref: string } }; b: { status: number; body: Record<string, unknown> } }
  expect(a.status).toBe(500)
  expect(a.body.error).toBe('server_error')
  expect(a.body.ref).toMatch(REF)
  expect(b).toEqual({ status: 404, body: { error: 'not_found' } })
  const logged = lines(out).filter((l) => l.msg === 'unexpected error')
  expect(logged).toHaveLength(1)
  expect(logged[0]).toMatchObject({ ref: a.body.ref, path: '/api/guest/:token/join', method: 'POST' })
  const sent = envelopes()
  expect(sent).toHaveLength(1)
  noCanary(sent[0]!.raw)
  const event = sent[0]!.items[0]!.payload as { release: string; tags: Record<string, string> }
  expect(event.release).toBe('4d1aa2a1b2c3')
  expect(event.tags).toEqual({ route: '/api/guest/:token/join', method: 'POST', ref: a.body.ref })
})

test('a worker job failure logs and reports its number; a malformed release is left out', async () => {
  for (const APP_RELEASE of ['', 'latest', '4D1AA2A1B2C3', `4d1aa2a1b2c3 ${EMAIL}`]) {
    const { code, out } = await run('worker', { NODE_ENV: 'development', LOG_LEVEL: 'info', APP_RELEASE, SENTRY_DSN: `http://${hex}@127.0.0.1:${port}/1` }, `
const ref = capture(new Error('job failed'), { queue: 'photos', job: 'process', id: '42' })
Sentry.flush(5000).then(() => { console.log(JSON.stringify({ ref })); return Sentry.close(2000) })`)
    expect(code, out).toBe(0)
    const { ref } = JSON.parse(out.trim().split('\n').at(-1)!) as { ref: string }
    expect(ref).toMatch(REF)
    expect(lines(out).find((l) => l.msg === 'unexpected error')).toMatchObject({ ref, queue: 'photos', job: 'process' })
    const sent = envelopes()
    expect(sent).toHaveLength(1)
    noCanary(sent[0]!.raw)
    const event = sent[0]!.items[0]!.payload as { release?: string; tags: Record<string, string> }
    expect(event.release).toBeUndefined()
    expect(event.tags).toEqual({ queue: 'photos', job: 'process', ref })
  }
})
