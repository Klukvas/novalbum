// Interface neutrals have no hue (owner's request, 2026-12-31: no beige, cream or warm grey anywhere). Fails on a tinted
// neutral: channels 3 or more apart at low chroma (the old #FCFBF9 was 3). From the repo root: node apps/web/src/app/neutral.test.ts
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const FILES = ['apps/web/src/app/tokens.css', 'apps/web/src/app/base.css', 'apps/web/src/app/icon.svg', 'apps/web/src/app/live/[token]/live.css', 'apps/web/src/app/[locale]/(site)/site.css', 'apps/web/src/guest/guest.css', 'apps/web/src/studio/studio.css', 'apps/web/src/profile/profile.css', 'apps/web/src/studio/brand.tsx', 'apps/web/src/studio/card.tsx', 'apps/web/src/ui/shell.tsx', 'design/system/tokens.css', 'apps/api/src/notify/templates.ts', 'apps/api/src/studio/qr-card.ts', 'packages/shared/src/color.ts', 'packages/shared/src/card.ts',
  // The QR look: its sheet, the inline renderer and the server's picture and check. The looks' own hues (QR_LOOKS) are the
  // album's code colour, not interface neutrals, so packages/shared/src/qr.ts is not listed.
  'apps/web/src/studio/qr-look.css', 'apps/web/src/studio/qr-look.tsx', 'apps/web/src/ui/card-svg.tsx', 'apps/api/src/studio/qr-image.ts', 'apps/api/src/studio/qr-check.ts']
// Allowed: the hero card on its table photos and that photo's light (--tbl-*, .site-tbl), the swatches a studio picks and the brand accent.
const ALLOW = /--tbl-|\.site-tbl|SWATCHES =|BRAND_ACCENT =/
const tinted = (r: number, g: number, b: number) => { const s = Math.max(r, g, b) - Math.min(r, g, b); return s >= 3 && s <= 48 }

test('interface colours stay neutral', () => {
  const bad: string[] = []
  for (const rel of FILES) readFileSync(new URL(`../../../../${rel}`, import.meta.url), 'utf-8').split('\n').forEach((line, i) => {
    if (ALLOW.test(line)) return
    for (const m of line.matchAll(/#([0-9a-fA-F]{6})\b|rgba?\((\d+)[ ,]+(\d+)[ ,]+(\d+)/g)) {
      const [r, g, b] = m[1] ? [0, 2, 4].map((k) => parseInt(m[1]!.slice(k, k + 2), 16)) : [m[2], m[3], m[4]].map(Number)
      if (tinted(r!, g!, b!)) bad.push(`${rel}:${i + 1} ${m[0]}`)
    }
  })
  assert.deepEqual(bad, [])
})

test('the check catches the old cream and warm greys', () => {
  for (const [r, g, b] of [[0xFC, 0xFB, 0xF9], [0x17, 0x15, 0x13], [0x69, 0x64, 0x5D], [0xF7, 0xF3, 0xEC]] as const) assert.ok(tinted(r, g, b))
  for (const [r, g, b] of [[255, 255, 255], [0x16, 0x16, 0x16], [0xA3, 0x27, 0x1F]] as const) assert.ok(!tinted(r, g, b))
})
