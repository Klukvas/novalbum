// The site, sign-in and studio get the plum brand accent through the one locale Shell; albums never do.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { BRAND_ACCENT, contrast, NIGHT, PAPER, safeAccent } from '../../../../packages/shared/src/color.ts'

const src = (rel: string) => readFileSync(new URL(`../app/${rel}`, import.meta.url), 'utf-8')

test('the site, auth and studio pass the brand accent', () => {
  assert.match(src('[locale]/layout.tsx'), /<Shell [^>]*accent=\{BRAND_ACCENT\}/)
  assert.doesNotMatch(src('[locale]/studio/layout.tsx'), /<Shell /)
})

test('an album, the slideshow and a profile never get it', () => {
  for (const rel of ['a/[token]/layout.tsx', 'live/[token]/layout.tsx', 's/[slug]/layout.tsx']) assert.doesNotMatch(src(rel), /BRAND_ACCENT/, rel)
  assert.match(src('a/[token]/layout.tsx'), /accent=\{data\?\.studio\.accent\}/)
  assert.match(readFileSync(new URL('../app/tokens.css', import.meta.url), 'utf-8'), /--accent:var\(--ink\)/)
})

test('plum keeps its contrast in both themes', () => {
  for (const page of [PAPER, NIGHT]) {
    const a = safeAccent(BRAND_ACCENT, page)
    assert.equal(a.onAccent, '#FFFFFF')
    assert.ok(contrast(a.accent, page) >= 3 && contrast(a.accent, a.onAccent) >= 4.5, page)
  }
  assert.equal(safeAccent(BRAND_ACCENT, PAPER).accent, BRAND_ACCENT)
})
