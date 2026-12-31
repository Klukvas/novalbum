// Who the studio talks to, and what the sign-up form sends. From the repo root: node --test --experimental-strip-types apps/web/src/studio/kind.test.ts
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { accountInput, registerInput } from '@app/shared'
import { isHost, keepsLeads, logoHintKey, registerBody, showLogoHint, studioLinks } from './kind.ts'

const base = { email: 'a@example.com', password: 'correct horse battery', studio: 'Леся і Тарас', locale: 'uk' }

test('the contract: the kind is optional and only one of two values', () => {
  assert.equal(registerInput.parse(base).kind, undefined, 'a page opened before the question sends none: the account stays without one')
  assert.equal(registerInput.parse({ ...base, kind: 'EVENT' }).kind, 'EVENT')
  assert.equal(registerInput.parse({ ...base, kind: 'PHOTOGRAPHER' }).kind, 'PHOTOGRAPHER')
  for (const kind of ['event', 'GUEST', '', null, 1]) assert.equal(registerInput.safeParse({ ...base, kind }).success, false, `refused: ${JSON.stringify(kind)}`)
  assert.deepEqual(accountInput.parse({ kind: 'EVENT' }), { kind: 'EVENT' })
  assert.equal(accountInput.safeParse({ kind: null }).success, false, 'settings switch between the two, never back to none')
  assert.equal(accountInput.safeParse({}).success, true)
})

test('the form sends the choice, and `own` for the release before this one', () => {
  const v = { studio: 'Леся і Тарас', email: 'a@example.com', password: 'correct horse battery', country: 'UA', kind: 'PHOTOGRAPHER' }
  const host = registerBody(v, { kind: 'EVENT', locale: 'pl', termsVersion: '2026-12-01' })
  assert.deepEqual(host, { studio: 'Леся і Тарас', email: 'a@example.com', password: 'correct horse battery', country: 'UA', locale: 'pl', ref: undefined, termsVersion: '2026-12-01', kind: 'EVENT', own: true }, 'the chosen kind wins over a stale radio value')
  assert.equal(registerInput.parse(host).kind, 'EVENT')
  const invited = registerBody({ ...v, kind: undefined as never }, { kind: 'PHOTOGRAPHER', locale: 'uk', ref: 'abc' })
  assert.equal(invited.own, false); assert.equal(invited.ref, 'abc'); assert.equal(registerInput.parse(invited).kind, 'PHOTOGRAPHER')
})

test('only a host is a host; accounts from before the question keep the photographer view', () => {
  assert.equal(isHost({ kind: 'EVENT' }), true)
  for (const kind of ['PHOTOGRAPHER', null, undefined] as const) assert.equal(isHost({ kind }), false)
})

test('the menu: a host has no enquiries, report, brand or profile; the rest is the same for everybody', () => {
  const names = (host: boolean) => studioLinks(host).map(([, k]) => k)
  assert.deepEqual(names(false), ['albums', 'leads', 'report', 'brand', 'profile', 'billing', 'settings'])
  assert.deepEqual(names(true), ['albums', 'billing', 'settings'])
  assert.deepEqual(studioLinks(true).map(([h]) => h), ['', '/billing', '/settings'], 'the same addresses')
  assert.deepEqual(studioLinks(true, true).map(([, k]) => k), ['albums', 'leads', 'billing', 'settings'], 'a host who keeps enquiries sees only them added')
})

test('enquiries stay in sight for a host until the button is off and none are new', () => {
  const me = (kind: 'EVENT' | 'PHOTOGRAPHER' | null, leadMode: 'FORM' | 'LINK' | 'OFF', newLeads = 0) => ({ kind, newLeads, brand: { leadMode } })
  for (const kind of ['PHOTOGRAPHER', null] as const) assert.equal(keepsLeads(me(kind, 'OFF')), true, `a photographer always has them: ${kind}`)
  assert.equal(keepsLeads(me('EVENT', 'OFF')), false, 'the short menu')
  assert.equal(keepsLeads(me('EVENT', 'FORM')), true, 'switched from photographer with the form on')
  assert.equal(keepsLeads(me('EVENT', 'LINK')), true)
  assert.equal(keepsLeads(me('EVENT', 'OFF', 2)), true, 'unanswered enquiries')
})

test('the logo hint: photographers without a logo, until closed', () => {
  const me = (kind: 'EVENT' | 'PHOTOGRAPHER' | null, logo: string | null = null) => ({ kind, brand: { logo } })
  assert.equal(showLogoHint(me('PHOTOGRAPHER'), false), true)
  assert.equal(showLogoHint(me(null), false), true, 'an older account is a photographer')
  assert.equal(showLogoHint(me('PHOTOGRAPHER'), true), false, 'closed for good')
  assert.equal(showLogoHint(me('PHOTOGRAPHER', 'https://media/logo.png'), false), false, 'not once there is a logo')
  assert.equal(showLogoHint(me('EVENT'), false), false, 'never to a host')
  assert.notEqual(logoHintKey('a'), logoHintKey('b'), 'two accounts in one browser keep their own')
})
