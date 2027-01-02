import assert from 'node:assert/strict'
import { test } from 'node:test'
import { errorRef, fromOwnScript, REF, refFromDigest, releaseTag, scrubEvent, scrubText, sentryDsn } from './report'

const TOKEN = 'Qx7vN2kLm9PzR4tW', SHORT = 'aB3dE6gH9jK2', INVITE = 'iNv1t3AbCdEfGhIjKlMnOpQrStUvWxYz', RESET = 'rEs3tAbCdEfGhIjKlMnOpQrStUvWxYz0'
const EMAIL = 'canary.person@example.test', NAME = 'Canary Person', IP = '203.0.113.77', IP6 = '2001:db8::77'
const COOKIE = `sid=s%3AsIdVaLuE0123456789.SiGn; g_${TOKEN.slice(0, 10)}=gUeStVaLuE42; p_${TOKEN.slice(0, 10)}=PiNvAlUe77`
const PRESIGNED = `https://s3.eu-central.example/originals/a/clx1abc2def/o/clx3ghi4jkl?X-Amz-Credential=AKIDCANARY&X-Amz-Signature=CANARYSIG`
const PRISMA = `\nInvalid \`prisma.subscriber.upsert()\` invocation in\n/app/apps/api/dist/guest/guest.controller.js:305:5\n\n→ 305 await this.db.subscriber.upsert({\n  where: { albumId_email: { albumId: "clx1abc2def", email: "${EMAIL}" } },\n  create: { name: "${NAME}" }\nUnknown argument \`nmae\`.`
const CANARIES = [TOKEN, TOKEN.slice(0, 10), SHORT, INVITE, RESET, EMAIL, 'canary.person', NAME, 'Olena', 'Kovalenko', IP, IP6, 'sIdVaLuE', 'gUeStVaLuE', 'PiNvAlUe',
  'CANARYSIG', 'AKIDCANARY', 'clx1abc2def', 'clx3ghi4jkl', 'novalbum.com', 'studio-olena.example', 'NESTEDCANARY', 'albumId_email', 'reset-5f2a']
const clean = (out: unknown) => {
  const json = JSON.stringify(out)
  for (const c of CANARIES) assert.ok(!json.includes(c), `${c} in ${json}`)
}

test('a DSN is accepted only in the shape Sentry hands out', () => {
  for (const v of [`https://${'a1'.repeat(16)}@o4508123.ingest.de.sentry.io/4508123456789`, `https://${'0f'.repeat(16)}@o1.ingest.sentry.io/2`,
    `https://${'b2'.repeat(16)}@o77.ingest.us.sentry.io/9`, `http://${'c3'.repeat(16)}@127.0.0.1:9999/1`, `http://${'d4'.repeat(16)}@localhost:9999/1`]) assert.equal(sentryDsn(v), v, v)
  for (const v of [undefined, null, '', 'not-a-dsn', 'https://', `https://${'A1'.repeat(16)}@o1.ingest.sentry.io/2`, `https://${'a1'.repeat(15)}@o1.ingest.sentry.io/2`,
    `http://${'a1'.repeat(16)}@o1.ingest.sentry.io/2`, `https://${'a1'.repeat(16)}@o1.ingest.sentry.io.evil.test/2`, `https://${'a1'.repeat(16)}@evil.test/2`,
    `https://${'a1'.repeat(16)}@o1.ingest.de.sentry.io/2 `, `https://${'a1'.repeat(16)}:secret@o1.ingest.sentry.io/2`, `http://${'a1'.repeat(16)}@10.0.0.1:9999/1`,
    `https://${'a1'.repeat(16)}@o1.ingest.sentry.io/2\n`]) assert.equal(sentryDsn(v), null, String(v))
})

test('free text loses addresses, links, values, keys and long codes', () => {
  const cases: [string, string][] = [
    [`mail to ${EMAIL} bounced`, 'mail to [email] bounced'],
    [`PUT ${PRESIGNED} failed`, 'PUT [url] failed'],
    [`ENOENT: no such file or directory, open '/tmp/import/Olena Kovalenko wedding.jpg'`, 'ENOENT: no such file or directory, open [value]'],
    [`cannot read /srv/import/x/IMG_2041.jpg`, 'cannot read [path]'],
    [`GET /a/${TOKEN}/join?i=${INVITE} 500`, 'GET [path] 500'],
    [`/live/${TOKEN} and /api/guest/${TOKEN}/photos`, '[path] and [path]'],
    [`/uk/reset?token=${RESET}`, '[path]'],
    [`key a/clx1abc2def/o/clx3ghi4jkl and logos/u1/${SHORT}.png`, 'key [key] and [key]'],
    [`cookie: ${COOKIE}`, 'cookie: [cookie]; [cookie]; [cookie]'],
    [`token ${TOKEN} code ${SHORT} plain wordswithoutdigits`, 'token [id] code [id] plain wordswithoutdigits'],
    [`connect ECONNREFUSED ${IP}:5432 or ${IP6}`, 'connect ECONNREFUSED [ip]:5432 or [ip]'],
    [`Cannot read properties of undefined (reading 'email')`, 'Cannot read properties of undefined (reading [value])'],
    [`Name «${NAME}» and „${NAME}“ and "${NAME}"`, 'Name [value] and [value] and [value]'],
    [`can't open C:\\Users\\Olena\\a.jpg`, `can't open [path]`],
    [`redis://default:pw@cache:6379 down`, '[url] down'],
  ]
  for (const [input, out] of cases) assert.equal(scrubText(input), out, input)
  assert.equal(scrubText(PRISMA), '\nInvalid [value] invocation')
  assert.equal(scrubText('x'.repeat(600)).length, 500)
  // Masking runs on the whole text first, so a cut never leaves half an address behind.
  assert.equal(scrubText(`${'y '.repeat(248)}${EMAIL}`), `${'y '.repeat(248)}[email]`.slice(0, 500))
  assert.equal(scrubText(`${'z'.repeat(490)} ${TOKEN}`), `${'z'.repeat(490)} [id]`.slice(0, 500))
})

const node = {
  event_id: 'a'.repeat(32), timestamp: 1767000000.5, platform: 'node', level: 'error', environment: 'production', server_name: 'main',
  release: `abc-${TOKEN}`, dist: TOKEN, transaction: `/a/${TOKEN}`, fingerprint: [TOKEN], modules: { pg: '8.13.0' },
  sdk: { name: 'sentry.javascript.node', version: '10.78.2', integrations: ['LinkedErrors'], packages: [{ name: 'npm:@sentry/node', version: '10.78.2' }] },
  request: { url: `https://novalbum.com/a/${TOKEN}/join?i=${INVITE}`, method: 'POST', query_string: `i=${INVITE}&ref=${SHORT}`, cookies: { sid: 'sIdVaLuE', [`g_${TOKEN.slice(0, 10)}`]: 'gUeStVaLuE42' },
    headers: { cookie: COOKIE, 'x-forwarded-for': IP, 'x-forwarded-host': 'studio-olena.example', referer: `https://studio-olena.example/a/${TOKEN}` }, data: { email: EMAIL } },
  user: { ip_address: IP, email: EMAIL, id: 'clx1abc2def' },
  tags: { route: '/api/guest/:token/subscribe', method: 'POST', queue: 'mail', job: 'reset', url: `/a/${TOKEN}`, email: EMAIL, id: 'reset-5f2a9c1e7b3d', kind: `/a/${TOKEN}`, digest: '2338285423', extra: 'x' },
  extra: { id: 'reset-5f2a9c1e7b3d', deep: { nested: { secret: 'NESTEDCANARY', email: EMAIL } } },
  custom: { nested: { value: 'NESTEDCANARY' } },
  breadcrumbs: [{ category: 'fetch', data: { url: PRESIGNED } }, { category: 'console', message: EMAIL }],
  contexts: {
    os: { name: 'Linux', version: '6.8.0', kernel_version: `Linux ${IP}` }, runtime: { name: 'node', version: 'v24.18.1' },
    trace: { trace_id: 'b'.repeat(32), span_id: 'c'.repeat(16), data: { 'url.full': PRESIGNED } }, device: { memory_size: 1 }, culture: { timezone: 'Europe/Kyiv' },
    app: { app_memory: 1 }, cloud_resource: { 'host.id': 'studio-olena.example' }, browser: { name: `Chrome ${EMAIL}`, version: '1' },
  },
  exception: { values: [
    { type: 'PrismaClientValidationError', value: PRISMA, module: 'clx1abc2def', mechanism: { type: 'chained', handled: true, source: 'cause', exception_id: 1, parent_id: 0, data: { email: EMAIL } },
      stacktrace: { frames: [{ filename: '/app/apps/api/dist/guest/guest.controller.js', abs_path: '/app/apps/api/dist/guest/guest.controller.js', function: 'GuestController.subscribe', lineno: 305, colno: 5, in_app: true,
        context_line: `email: "${EMAIL}"`, pre_context: [TOKEN], post_context: [NAME], vars: { email: EMAIL }, module: 'guest.controller' }] } },
    { type: `Error ${EMAIL}`, value: `ENOENT: no such file or directory, open '/tmp/import/Olena Kovalenko wedding.jpg' for ${EMAIL} at ${IP}`, mechanism: { type: 'generic', handled: true },
      stacktrace: { frames: [{ filename: 'node:internal/fs/promises', function: 'open', lineno: 1, colno: 2, in_app: false }, { filename: '/home/olena/other.js', function: 'x', lineno: 3, colno: 4, in_app: false }] } },
  ] },
}

test('a server event keeps only the listed fields', () => {
  const out = scrubEvent(node, { root: '/app' })
  assert.deepEqual(JSON.parse(JSON.stringify(out)), {
    event_id: 'a'.repeat(32), timestamp: 1767000000.5, platform: 'node', level: 'error', environment: 'production', server_name: 'main',
    sdk: { name: 'sentry.javascript.node', version: '10.78.2' },
    exception: { values: [
      { type: 'PrismaClientValidationError', value: '\nInvalid [value] invocation', mechanism: { type: 'chained', handled: true },
        stacktrace: { frames: [{ filename: 'apps/api/dist/guest/guest.controller.js', function: 'GuestController.subscribe', lineno: 305, colno: 5, in_app: true }] } },
      { type: 'Error', value: 'ENOENT: no such file or directory, open [value] for [email] at [ip]', mechanism: { type: 'generic', handled: true },
        stacktrace: { frames: [{ filename: '[other]', function: 'open', lineno: 1, colno: 2, in_app: false }, { filename: '[other]', function: 'x', lineno: 3, colno: 4, in_app: false }] } },
    ] },
    tags: { route: '/api/guest/:token/subscribe', method: 'POST', queue: 'mail', job: 'reset', digest: '2338285423' },
    contexts: { os: { name: 'Linux', version: '6.8.0' }, runtime: { name: 'node', version: 'v24.18.1' } },
  })
  clean(out)
})

test('a browser event keeps script paths of the site only', () => {
  const browser = {
    ...node, platform: 'javascript', server_name: undefined, message: `Failed for ${EMAIL} on /a/${TOKEN}`,
    exception: { values: [{ type: 'TypeError', value: `x is undefined at https://studio-olena.example/a/${TOKEN}?i=${INVITE}`, mechanism: { type: 'onerror', handled: false },
      stacktrace: { frames: [
        { filename: `https://studio-olena.example/_next/static/chunks/app/a/[token]/page-1a2b3c4d.js?dpl=${TOKEN}`, function: 'onClick', lineno: 1, colno: 2045, in_app: true },
        { filename: `https://novalbum.com/a/${TOKEN}`, function: 'inline', lineno: 3, colno: 1 },
        { filename: 'chrome-extension://abcdef/content.js', function: 'ext', lineno: 1, colno: 1 },
        { filename: '<anonymous>', function: `eval ${EMAIL}`, lineno: 1, colno: 1 },
      ] } }] },
  }
  const out = scrubEvent(browser)
  assert.deepEqual(out.exception?.values[0]?.stacktrace?.frames.map((f) => f.filename), ['/_next/static/chunks/app/a/[token]/page-1a2b3c4d.js', '[other]', '[other]', '[other]'])
  assert.equal(out.exception?.values[0]?.value, 'x is undefined at [url]')
  assert.equal(out.message, 'Failed for [email] on [path]')
  assert.equal(out.contexts?.browser, undefined)
  clean(out)
})

test('a script of the site carries what Sentry needs to apply its map, and nothing of the page', () => {
  const site = 'https://studio-olena.example'
  const browser = {
    event_id: 'b'.repeat(32), platform: 'javascript', level: 'error', release: '0123456789ab', dist: TOKEN,
    request: { url: `${site}/a/${TOKEN}?i=${INVITE}`, headers: { Referer: `${site}/a/${TOKEN}` } },
    debug_meta: { images: [{ type: 'sourcemap', code_file: `${site}/a/${TOKEN}`, debug_id: 'c'.repeat(32) }] },
    exception: { values: [{ type: 'TypeError', value: 'x is undefined', mechanism: { type: 'onerror', handled: false }, stacktrace: { frames: [
      { filename: `${site}/_next/static/chunks/022v_j6zwaanb.js?dpl=${TOKEN}#${INVITE}`, abs_path: `${site}/a/${TOKEN}?i=${INVITE}`, function: 'onClick', lineno: 1, colno: 2045, in_app: true },
      { filename: `${site}/a/${TOKEN}?i=${INVITE}`, abs_path: `${site}/a/${TOKEN}`, function: 'inline', lineno: 3, colno: 1 },
      { filename: `${site}/_next/image?url=%2Fa%2F${TOKEN}`, function: 'img', lineno: 1, colno: 1 },
      { filename: `${site}/_next/static/css/0a1b2c3d4e5f6.css`, function: 'css', lineno: 1, colno: 1 },
      { filename: `${site}/_next/data/${TOKEN}/a.json`, function: 'data', lineno: 1, colno: 1 },
    ] } }] },
  }
  const out: { exception: { values: { stacktrace: { frames: { abs_path: string }[] } }[] } } = JSON.parse(JSON.stringify(scrubEvent(browser)))
  assert.deepEqual(out, {
    event_id: 'b'.repeat(32), platform: 'javascript', level: 'error', release: '0123456789ab',
    exception: { values: [{ type: 'TypeError', value: 'x is undefined', mechanism: { type: 'onerror', handled: false }, stacktrace: { frames: [
      { filename: '/_next/static/chunks/022v_j6zwaanb.js', abs_path: 'app:///_next/static/chunks/022v_j6zwaanb.js', function: 'onClick', lineno: 1, colno: 2045, in_app: true },
      { filename: '[other]', function: 'inline', lineno: 3, colno: 1 },
      { filename: '[other]', function: 'img', lineno: 1, colno: 1 },
      { filename: '/_next/static/css/0a1b2c3d4e5f6.css', function: 'css', lineno: 1, colno: 1 },
      { filename: '[other]', function: 'data', lineno: 1, colno: 1 },
    ] } }] },
  })
  clean(out)
  // Sentry looks a frame up by its abs_path and by `~` plus the path of that URL; the upload names files `~/_next/static/<path in .next/static>`.
  const abs = out.exception.values[0]!.stacktrace.frames[0]!.abs_path
  assert.equal(`~${new URL(abs).pathname}`, '~/_next/static/chunks/022v_j6zwaanb.js')
  assert.equal(new URL(abs).host, '')
  // A server frame never gets one.
  const server = scrubEvent({ exception: { values: [{ stacktrace: { frames: [{ filename: '/app/apps/api/dist/main.js', abs_path: '/app/apps/api/dist/main.js' }] } }] } }, { root: '/app' })
  assert.equal(server.exception?.values[0]?.stacktrace?.frames[0]?.abs_path, undefined)
})

test('rubbish in, an empty event out', () => {
  for (const v of [null, undefined, 'x', 1, [], { exception: { values: 'x' }, tags: [], contexts: 'x', sdk: 1 }]) assert.deepEqual(JSON.parse(JSON.stringify(scrubEvent(v))), {})
  assert.deepEqual(scrubEvent({ tags: { route: `/api/guest/${TOKEN}`, method: 'GET', job: IP } }).tags, { method: 'GET' })
})

test('a rejection counts as ours only by a stack frame of our scripts', () => {
  const site = 'https://studio-olena.example', ours = `${site}/_next/static/chunks/app/a/page-1a2b3c4d.js`
  const err = (stack: string | undefined, message = 'boom') => Object.assign(new Error(message), { stack })
  const yes = [
    `Error: boom\n    at onClick (${ours}:1:2045)\n    at https://cdn.example/lib.js:1:1`,
    `TypeError: boom\n    at async Promise.all (index 0)\n    at ${ours}?dpl=x:3:7`,
    `onClick@${ours}:1:2045\n@https://cdn.example/lib.js:1:1`,
    `global code@${ours}:4:9`,
    `@${ours}:1:2\nfetch@[native code]`,
  ]
  for (const stack of yes) assert.equal(fromOwnScript(err(stack), site), true, stack)
  const no: [string | undefined, string?][] = [
    ['Error: boom\n    at handler (chrome-extension://abcdef/content.js:1:2)'],
    ['inject@moz-extension://abcdef/content.js:1:2\n@safari-web-extension://abcdef/x.js:3:4'],
    [`Error: boom\n    at f (https://evil.test/_next/static/chunks/x.js:1:2)\n    at g (${site}.evil.test/_next/x.js:1:2)`],
    [`Error: boom\n    at f (https://evil.test/x.js?u=${ours}:1:2)`],
    [`Error: see\n    at f (${ours}:1:2)\n    at g (https://evil.test/x.js:1:2)`, `see\n    at f (${ours}:1:2)`],
    [`failed at ${ours}:1:2`, `failed at ${ours}:1:2`],
    ['f@https://evil.test/x.js:1:2', `loaded ${ours}:1:2`],
    [`Error: boom\n    at f (${site}/a/Qx7vN2kLm9PzR4tW:1:2)`],
    [undefined],
    [''],
  ]
  for (const [stack, message] of no) assert.equal(fromOwnScript(err(stack, message), site), false, String(stack))
  for (const v of [null, 'x', { stack: `at f (${ours}:1:2)`, message: '' }]) assert.equal(fromOwnScript(v, site), false)
})

test('an error number is 8 characters without look-alikes, random each time', () => {
  const seen = new Set<string>()
  for (let i = 0; i < 2000; i++) { const r = errorRef(); assert.match(r, REF); assert.doesNotMatch(r, /[01OIL]/); seen.add(r) }
  assert.equal(seen.size, 2000)
  const counts = new Map<string, number>()
  for (let i = 0; i < 3000; i++) for (const c of errorRef()) counts.set(c, (counts.get(c) ?? 0) + 1)
  assert.equal(counts.size, 31)
  for (const n of counts.values()) assert.ok(n > 500 && n < 1050, String(n))
})

test('a server crash gets the same number from its digest on both sides', () => {
  assert.equal(refFromDigest('2338285423'), refFromDigest('2338285423'))
  assert.notEqual(refFromDigest('2338285423'), refFromDigest('2338285424'))
  for (const d of ['', '1', '2338285423', 'x'.repeat(200)]) assert.match(refFromDigest(d), REF)
})

test('release and error number pass only in their exact shape', () => {
  assert.equal(releaseTag('4d1aa2a1b2c3'), '4d1aa2a1b2c3')
  for (const v of [undefined, null, '', 'latest', 'rehearsal', '4D1AA2A1B2C3', '4d1aa2a1b2c', '4d1aa2a1b2c3d', ' 4d1aa2a1b2c3']) assert.equal(releaseTag(v), undefined, String(v))
  const out = scrubEvent({ release: '4d1aa2a1b2c3', tags: { ref: 'K7QXM4PA', route: '/api/x' } })
  assert.deepEqual(JSON.parse(JSON.stringify(out)), { release: '4d1aa2a1b2c3', tags: { route: '/api/x', ref: 'K7QXM4PA' } })
  for (const ref of ['K7QXM4P0', 'k7qxm4pa', 'K7QXM4PAB', TOKEN, EMAIL, 1]) assert.equal(scrubEvent({ tags: { ref } }).tags, undefined, String(ref))
  for (const release of [`abc-${TOKEN}`, EMAIL, 'latest']) assert.equal(scrubEvent({ release }).release, undefined)
})
