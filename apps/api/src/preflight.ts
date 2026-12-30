/**
 * Checks the filled-in settings against the real services before a release. Writes only its own small test objects and removes them.
 *   scripts/preflight.sh            on the server, runs inside the built image; deploy.sh does the same by itself
 */
import { S3Client, S3ServiceException, ListObjectsV2Command } from '@aws-sdk/client-s3'
import { brand, eventPass, plans, yearlyBilling } from '@app/config'
import { randomUUID } from 'node:crypto'
import { resolve4 } from 'node:dns/promises'
import { env } from './core/env'
import { purgeCdn, Storage } from './core/storage'

type Level = 'ok' | 'warn' | 'FAIL'
const e = process.env, rehearsal = e.REHEARSAL === 'yes'
const rows: { level: Level; what: string; note: string }[] = []
const say = (level: Level, what: string, note = '') => { rows.push({ level, what, note }) }
/** A thrown error becomes one readable line and never the value of a key. */
async function check(what: string, run: () => Promise<string | void>, level: Level = 'FAIL') {
  try { say('ok', what, (await run()) ?? '') } catch (err) { const x = err as Error & { cause?: { code?: string } }; say(level, what, [x.name === 'Error' ? '' : x.name, x.message, x.cause?.code].filter(Boolean).join(' ').slice(0, 220)) }
}
const must = (ok: unknown, message: string) => { if (!ok) throw new Error(message) }
const get = (url: string, init: RequestInit = {}) => fetch(url, { ...init, signal: AbortSignal.timeout(15_000) })
const example = (v: string) => /(^|[@.])example\.(com|org|net)|localhost/i.test(v)

/** The product as it must exist in Creem for a key of CREEM_PRODUCTS. */
export function wantedProducts() {
  const subs = plans.filter((p) => p.priceMonth).flatMap((p) => [{ key: `${p.id}:month`, price: p.priceMonth, period: 'every-month', type: 'recurring' }, ...(yearlyBilling ? [{ key: `${p.id}:year`, price: p.priceYear, period: 'every-year', type: 'recurring' }] : [])])
  return [...subs, { key: 'event:once', price: eventPass.price, period: null, type: 'onetime' }]
}

function settings() {
  for (const [k, v] of Object.entries({ NEXT_PUBLIC_BRAND_SUPPORT_EMAIL: brand.supportEmail, NEXT_PUBLIC_BRAND_ABUSE_EMAIL: brand.abuseEmail, NEXT_PUBLIC_BRAND_DOMAIN: brand.domain, APP_URL: env.APP_URL, MEDIA_URL: env.MEDIA_URL, MAIL_FROM: env.MAIL_FROM })) if (example(v)) say('FAIL', k, 'still a sample value')
  if (brand.legalEntity === brand.name) say('warn', 'NEXT_PUBLIC_BRAND_LEGAL_ENTITY', 'not set')
  const url = new URL(env.APP_URL)
  if (url.protocol !== 'https:' || url.host !== e.APP_HOST) say('FAIL', 'APP_URL', 'must be https:// followed by APP_HOST')
  if (env.APP_URL.endsWith('/') || env.MEDIA_URL.endsWith('/')) say('FAIL', 'APP_URL, MEDIA_URL', 'no slash at the end')
  for (const k of ['APP_SECRET', 'FACES_TOKEN', 'METRICS_TOKEN', 'POSTGRES_PASSWORD', 'BACKUP_PASSPHRASE']) if ((e[k] ?? '').length < 32) say('FAIL', k, 'needs at least 32 characters: openssl rand -hex 32')
  if (!env.DATABASE_URL.includes(`:${encodeURIComponent(e.POSTGRES_PASSWORD ?? '')}@postgres:`)) say('FAIL', 'DATABASE_URL', 'password or host differs from POSTGRES_PASSWORD and "postgres"')
  if (!env.SENTRY_DSN) say('warn', 'SENTRY_DSN', 'empty: errors are visible only in the server log')
  if (!e.BACKUP_PING_URL) say('warn', 'BACKUP_PING_URL', 'empty: nobody is told when a backup fails')
  if (!env.TURNSTILE_SECRET || !e.TURNSTILE_SITE_KEY) say('warn', 'TURNSTILE', 'empty: forms are protected only by rate limits')
  if (!env.GOOGLE_API_KEY) say('warn', 'GOOGLE_API_KEY', 'empty: Google Drive links are declined, archives by link still work')
  if (env.FACES_ENABLED) say('warn', 'FACES_ENABLED', 'on: needs the owner’s decision after the lawyer')
  if (env.FACES_EU_ENABLED) say('warn', 'FACES_EU_ENABLED', 'on: needs the owner’s decision after the lawyer')
  const legal = e.LEGAL_PUBLISHED === 'true'
  if (!legal) say(env.CREEM_LIVE ? 'FAIL' : 'warn', 'LEGAL_PUBLISHED', 'terms and privacy are not on the site: real payments need them')
  else if (!e.LEGAL_ADDRESS || !e.LEGAL_DATE) say('FAIL', 'LEGAL_ADDRESS, LEGAL_DATE', 'the pages stay hidden without them')
}

async function storage() {
  const s = new Storage(), key = `preflight/${randomUUID()}`, body = Buffer.from('ok')
  await s.ensureBuckets()
  for (const b of ['originals', 'archive'] as const) await check(`storage: ${b}`, async () => { await s.put(b, key, body, 'text/plain'); must((await s.size(b, key)) === 2, 'the test object did not arrive'); await s.remove(b, [key]) })
  const unchanged = async (key: string) => {
    const r = await get(await s.presignGet(key, 'probe.txt'))
    must(r.ok && await r.text() === body.toString(), 'If-None-Match: * did not preserve the first original')
  }
  await check('storage: upload from a browser', async () => {
    const url = await s.presignPut(key, 2, 'text/plain')
    const pre = await get(url, { method: 'OPTIONS', headers: { origin: env.APP_URL, 'access-control-request-method': 'PUT', 'access-control-request-headers': 'content-type,if-none-match' } })
    must(pre.ok && pre.headers.get('access-control-allow-origin'), `CORS is not set on ${env.S3_BUCKET_ORIGINALS}`)
    const allowed = pre.headers.get('access-control-allow-headers')?.toLowerCase().split(',').map((h) => h.trim())
    must(allowed?.includes('*') || allowed?.includes('if-none-match'), 'CORS must allow if-none-match on PUT')
    must(new URL(url).searchParams.get('X-Amz-SignedHeaders')?.split(';').includes('if-none-match'), 'PUT must sign If-None-Match')
    const headers = { origin: env.APP_URL, 'content-type': 'text/plain', 'if-none-match': '*' }
    try {
      const put = await get(url, { method: 'PUT', body, headers }); must(put.ok, `presigned upload answered ${put.status}`)
      must((put.headers.get('access-control-expose-headers') ?? '').toLowerCase().includes('etag'), 'CORS does not expose ETag: large files will not finish')
      const again = await get(url, { method: 'PUT', body: 'no', headers })
      must(again.status === 412, `PUT with If-None-Match: * expected 412, got ${again.status}`)
      await unchanged(key)
      const open = await get(url.split('?')[0]!); must(!open.ok, 'originals can be read without a signature')
    } finally { await s.remove('originals', [key]) }
  })
  await check('storage: multipart original', async () => {
    const multi = `${key}-multipart`
    try {
      for (const data of ['ok', 'no']) {
        const id = await s.createMultipart(multi, 'text/plain')
        try {
          const part = await get(await s.presignPart(multi, id, 1), { method: 'PUT', body: data })
          must(part.ok, `UploadPart answered ${part.status}`)
          await s.completeMultipart(multi, id, [{ PartNumber: 1, ETag: part.headers.get('etag')! }])
          must(data === 'ok', 'CompleteMultipartUpload ignored If-None-Match: * (expected 412)')
        } catch (e) {
          await s.abortMultipart(multi, id)
          if (data === 'ok' || !(e instanceof S3ServiceException) || e.$metadata.httpStatusCode !== 412) throw e
        }
      }
      await unchanged(multi)
    } finally { await s.remove('originals', [multi]) }
  })
  const dir = `preflight/${randomUUID()}`, pic = `${dir}/t.jpg`, cf = !!env.CLOUDFLARE_ZONE_ID && !!env.CLOUDFLARE_API_TOKEN
  await check('previews through the CDN', async () => {
    await s.put('media', pic, body, 'image/jpeg')
    try {
      const look = () => get(`${env.MEDIA_URL}/${pic}`, { headers: { origin: env.APP_URL } }), state = (r: Response) => r.headers.get('cf-cache-status')
      const r = await look(); must(r.ok, `${new URL(env.MEDIA_URL).host} answered ${r.status}: is the domain attached to the bucket?`)
      must(r.headers.get('access-control-allow-origin'), `CORS is not set on ${env.S3_BUCKET_MEDIA}`)
      const again = await look(); if (rehearsal || !cf) return `edge cache: ${state(again) ?? 'not Cloudflare'}`
      must(state(again) === 'HIT', `the second request was not served from the edge: ${state(again)}`)
      await s.remove('media', [pic]); await purgeCdn([dir])
      let last = 200; for (let i = 0; i < 10 && last !== 404; i++) { await new Promise((ok) => setTimeout(ok, 1000)); last = (await look()).status }
      must(last === 404, 'a deleted picture is still served from the edge'); return 'cached, and gone after deletion'
    } finally { await s.remove('media', [pic]) }
  })
  if (!rehearsal) await check('Cloudflare keys', async () => { must(cf, 'CLOUDFLARE_* is empty: deleted photos stay in the edge cache') })
  if (!rehearsal) await check('storage: backups', async () => {
    const c = new S3Client({ endpoint: `https://${e.BACKUP_S3_ENDPOINT}`, region: e.BACKUP_S3_REGION, forcePathStyle: true, credentials: { accessKeyId: e.BACKUP_S3_ACCESS_KEY ?? '', secretAccessKey: e.BACKUP_S3_SECRET_KEY ?? '' } })
    await c.send(new ListObjectsV2Command({ Bucket: e.BACKUP_S3_BUCKET, MaxKeys: 1 }))
    if (e.BACKUP_S3_ACCESS_KEY === env.S3_ACCESS_KEY) say('warn', 'BACKUP_S3_ACCESS_KEY', 'same key as the originals: one leak would reach the copies too')
    if (e.BACKUP_S3_ENDPOINT && env.S3_ENDPOINT.includes(e.BACKUP_S3_ENDPOINT)) say('warn', 'BACKUP_S3_ENDPOINT', 'same location as the originals')
  })
}

async function names() {
  await check(`DNS: ${e.APP_HOST}`, async () => {
    const at = await resolve4(e.APP_HOST!), me = (await (await get('https://api.ipify.org')).text()).trim()
    must(at.includes(me), `points to ${at.join(', ')}, this server is ${me}. A Cloudflare address here means the record is proxied: switch it to “DNS only”`)
  })
}

async function mail() {
  if (env.MAIL_DRIVER !== 'brevo') return say('warn', 'mail', 'SMTP is used, delivery is not checked')
  const domain = (/@([^>\s]+)/.exec(env.MAIL_FROM)?.[1] ?? '').toLowerCase()
  await check(`Brevo: ${domain}`, async () => {
    const r = await get(`https://api.brevo.com/v3/senders/domains/${encodeURIComponent(domain)}`, { headers: { 'api-key': env.BREVO_API_KEY! } })
    must(r.status !== 401, 'the key is refused, or this server is not among the authorised IPs: Brevo, Security, Authorised IPs'); must(r.status !== 404, 'the domain of MAIL_FROM is not in this account'); must(r.ok, `answered ${r.status}`)
    const d = (await r.json()) as { verified: boolean; authenticated: boolean }; must(d.verified && d.authenticated, `verified: ${d.verified}, authenticated: ${d.authenticated}. Check the DNS records`)
  })
  await check(`DMARC: ${domain}`, async () => { const { resolveTxt } = await import('node:dns/promises'), own = await resolveTxt(`_dmarc.${domain}`).catch(() => []), up = own.length ? own : await resolveTxt(`_dmarc.${domain.split('.').slice(-2).join('.')}`); must(up.flat().join('').startsWith('v=DMARC1'), 'no record') }, 'warn')
}

async function payments() {
  if (env.BILLING_DRIVER !== 'creem') return say(rehearsal ? 'ok' : 'FAIL', 'payments', 'stand-in is on')
  const test = env.CREEM_API_KEY!.startsWith('creem_test_')
  if (test === env.CREEM_LIVE) return say('FAIL', 'CREEM_LIVE', test ? 'is true, but the key is for tests' : 'is false, but the key is live')
  if (!env.CREEM_LIVE) say('warn', 'CREEM_LIVE', 'test mode: no real money is taken')
  const api = e.CREEM_URL || (env.CREEM_LIVE ? 'https://api.creem.io' : 'https://test-api.creem.io')
  for (const w of wantedProducts()) await check(`Creem: ${w.key}`, async () => {
    const id = env.CREEM_PRODUCTS[w.key]; must(id, 'missing in CREEM_PRODUCTS: scripts/creem-products.mjs')
    const r = await get(`${api}/v1/products/${encodeURIComponent(id!)}`, { headers: { 'x-api-key': env.CREEM_API_KEY! } }); must(r.ok, `answered ${r.status}`)
    const p = (await r.json()) as { price: number; currency: string; billing_type: string; billing_period: string; status: string }
    must(p.price === w.price && p.currency === 'USD', `costs ${p.price} ${p.currency}, the site says ${w.price} USD cents`)
    must(p.billing_type === w.type && (!w.period || p.billing_period === w.period), `is ${p.billing_type} ${p.billing_period}, must be ${w.type} ${w.period ?? ''}`)
    must(!p.status || p.status === 'active', `status is ${p.status}`)
  })
}

async function main() {
  if (!rehearsal) settings()
  await Promise.all([storage().catch((err) => say('FAIL', 'storage', String(err).slice(0, 220))), rehearsal ? null : names(), mail(), payments()])
  const order: Level[] = ['FAIL', 'warn', 'ok']
  for (const l of order) for (const r of rows.filter((x) => x.level === l)) console.log(`${l.padEnd(5)}${r.what}${r.note ? `: ${r.note}` : ''}`)
  const bad = rows.filter((r) => r.level === 'FAIL').length
  console.log(bad ? `not ready: ${bad} to fix` : 'ready')
  process.exit(bad ? 1 : 0)
}
if (require.main === module) void main()
