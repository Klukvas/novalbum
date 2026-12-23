import { execFile } from 'node:child_process'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'

/** What an owner runs before the first release: products are created once, then the settings are checked against the services. */
const root = join(__dirname, '../../..'), store = new Map<string, Record<string, unknown>>()
let server: Server, url: string
beforeAll(async () => {
  server = createServer((q, r) => {
    const end = (code: number, body: unknown) => { r.writeHead(code, { 'content-type': 'application/json' }); r.end(JSON.stringify(body)) }
    if (q.headers['x-api-key'] !== 'creem_test_1') return end(401, { error: 'key' })
    if (q.method === 'GET') { const p = [...store.values()].find((x) => x.id === q.url!.split('/').pop()); return end(p ? 200 : 404, p ?? {}) }
    let raw = ''; q.on('data', (c) => (raw += c)).on('end', () => { const b = JSON.parse(raw) as Record<string, unknown>, k = String(b.external_id), p = { status: 'active', ...b, id: store.get(k)?.id ?? `prod_${store.size + 1}` }; store.set(k, p); end(200, p) })
  }).listen(0, '127.0.0.1')
  await new Promise((done) => server.once('listening', done)); url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterAll(() => { server.close() })
const run = (file: string, args: string[], env: Record<string, string>) => new Promise<{ code: number; out: string }>((done) => execFile('node', [file, ...args], { cwd: root, env: { ...process.env, ...env } }, (e, stdout, stderr) => done({ code: e ? Number(e.code) : 0, out: stdout + stderr })))
const products = (args: string[], key = 'creem_test_1') => run('scripts/creem-products.mjs', args, { CREEM_API_KEY: key, CREEM_URL: url })
const preflight = (extra: Record<string, string>) => run('apps/api/dist/preflight.js', [], { REHEARSAL: 'yes', BILLING_DRIVER: 'creem', CREEM_API_KEY: 'creem_test_1', CREEM_WEBHOOK_SECRET: 'whsec_x', CREEM_URL: url, ...extra })

test('products are made once, with the prices of the site, and never real ones by accident', async () => {
  expect((await products(['--live'])).code).toBe(1); expect((await products([], 'creem_live')).code).toBe(1); expect(store.size).toBe(0)
  const a = await products([]), b = await products([]), line = /^CREEM_PRODUCTS=(.*)$/m
  expect(a.code).toBe(0); expect(store.size).toBe(4); expect(line.exec(b.out)![1]).toBe(line.exec(a.out)![1])
  expect([...store.values()].map((p) => [p.external_id, p.price, p.billing_type])).toEqual([['qr-album:start:month', 1000, 'recurring'], ['qr-album:pro:month', 5000, 'recurring'], ['qr-album:studio:month', 10000, 'recurring'], ['qr-album:event:once', 2900, 'onetime']])
})

test('the check passes on good settings and names what is wrong on bad ones', async () => {
  const CREEM_PRODUCTS = /^CREEM_PRODUCTS=(.*)$/m.exec((await products([])).out)![1]!
  const good = await preflight({ CREEM_PRODUCTS }); expect(good.out).toContain('\nready'); expect(good.code).toBe(0)
  for (const what of ['storage: originals', 'storage: upload from a browser', 'previews through the CDN', 'Creem: event:once']) expect(good.out).toContain(`ok   ${what}`)
  store.get('qr-album:pro:month')!.price = 4900
  const wrong = await preflight({ CREEM_PRODUCTS, S3_BUCKET_ARCHIVE: 'Not A Bucket' }); expect(wrong.code).toBe(1)
  expect(wrong.out).toMatch(/FAIL Creem: pro:month: costs 4900 USD/); expect(wrong.out).toMatch(/FAIL storage/); expect(wrong.out).not.toContain('creem_test_1')
  expect((await preflight({ CREEM_PRODUCTS, CREEM_LIVE: 'true' })).out).toContain('FAIL CREEM_LIVE')
  const real = await preflight({ CREEM_PRODUCTS, REHEARSAL: '', MAIL_FROM: 'a@example.com', LEGAL_PUBLISHED: '' })
  expect(real.code).toBe(1); expect(real.out).toContain('FAIL MAIL_FROM: still a sample value'); expect(real.out).toContain('warn LEGAL_PUBLISHED')
})
