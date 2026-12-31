// Which clicks the sign-in window takes. Plain node has no .tsx loader, so the island is transpiled with the app's own TypeScript.
// From the repo root: node --test --experimental-strip-types 'apps/web/src/app/[locale]/(site)/auth-window.test.ts'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'

const require = createRequire(import.meta.url)
const ts = require('typescript') as typeof import('typescript')
const source = readFileSync(new URL('./auth-window.tsx', import.meta.url), 'utf-8')
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText
  .replace(/from ["']react\/jsx-runtime["']/g, `from '${pathToFileURL(require.resolve('react/jsx-runtime')).href}'`).replace(/from ["']react["']/g, `from '${pathToFileURL(require.resolve('react')).href}'`)
const m = (await import(`data:text/javascript,${encodeURIComponent(js)}`)) as typeof import('./auth-window')
const here = 'https://novalbum.com/uk/for/weddings'

test('sign-in and sign-up links of this language open the window', () => {
  assert.deepEqual(m.authLink('/uk/login', here, 'uk'), { mode: 'login', own: false })
  assert.deepEqual(m.authLink('/uk/register', here, 'uk'), { mode: 'register', own: false })
  assert.deepEqual(m.authLink('https://novalbum.com/uk/register/', here, 'uk'), { mode: 'register', own: false })
  assert.deepEqual(m.authLink('/uk/register?for=event', here, 'uk'), { mode: 'register', own: true }, 'the own-event links open it with the choice made')
  assert.deepEqual(m.authLink('/uk/login?for=event', here, 'uk'), { mode: 'login', own: false })
})

test('everything else opens its page', () => {
  assert.equal(m.authLink('/uk/register?ref=abc', here, 'uk'), null, 'an invitation: only the page asks for the studio name')
  assert.equal(m.authLink('/pl/login', here, 'uk'), null, 'another language')
  assert.equal(m.authLink('https://elsewhere.example/uk/login', here, 'uk'), null, 'another site')
  for (const p of ['/uk/forgot', '/uk/reset', '/uk/terms', '/uk/login/more', '/uk', '/login', '#prices']) assert.equal(m.authLink(p, here, 'uk'), null, p)
  assert.equal(m.authLink('/uk/login', here, 'uk', '_blank'), null, 'a link that opens a new tab')
  assert.deepEqual(m.authLink('/uk/login', here, 'uk', '_self'), { mode: 'login', own: false }, 'the same tab is a plain link')
  assert.equal(m.authLink('/uk/login', here, 'uk', '', true), null, 'a download')
  assert.equal(m.authLink('http://[bad', here, 'uk'), null, 'a malformed address')
})

test('only a plain click: modified, middle and already taken clicks go their own way', () => {
  const click = { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, defaultPrevented: false }
  assert.equal(m.plainClick(click), true)
  for (const k of ['metaKey', 'ctrlKey', 'shiftKey', 'altKey', 'defaultPrevented'] as const) assert.equal(m.plainClick({ ...click, [k]: true }), false, k)
  assert.equal(m.plainClick({ ...click, button: 1 }), false, 'middle button')
})
