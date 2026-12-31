// The landing hero shows the real `table` card. The web server cannot measure fonts, so this lays the card out once per
// language with pdfkit and the same font files as the printed PDF (src/studio/qr-card.ts) and writes the result next to
// the hero's tables. Run it after changing `landing.hero.cardName` in the dictionary or the card layout:
//   node apps/api/scripts/hero-card.mjs
// `hero-card.test.mjs` fails while the file is out of date.
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import PDFDocument from 'pdfkit'
import { cardLayout, TIGHT } from '@app/shared/dist/card.js'

const here = dirname(fileURLToPath(import.meta.url))
const FONTS = join(here, '..', 'assets', 'fonts')
export const DICTIONARY = join(here, '..', '..', 'web', 'messages', 'dictionary.tsv')
export const OUT = join(here, '..', '..', 'web', 'src', 'app', '[locale]', '(site)', '_landing', 'table', 'card-layout.json')
export const LOCALES = ['uk', 'pl', 'en']
const NAME_KEY = 'landing.hero.cardName'

/** The card's own colours (`@app/shared` color.ts and card.ts) become the fixed `--tbl-*` tokens of the hero's card. */
const PAINT = { '#161616': 'var(--tbl-ink)', '#636363': 'var(--tbl-soft)', '#808080': 'var(--tbl-rule)', '#FFFFFF': 'var(--tbl-paper)' }

/** `landing.hero.cardName` in each language, read straight from the dictionary. */
export function cardNames(tsv = readFileSync(DICTIONARY, 'utf-8')) {
  const row = tsv.split('\n').find((line) => line.startsWith(`${NAME_KEY}\t`))
  if (!row) throw new Error(`${NAME_KEY} is missing from dictionary.tsv`)
  const cells = row.split('\t').map((c) => c.trim())
  return Object.fromEntries(LOCALES.map((l, i) => [l, cells[i + 1]]))
}

const round = (n) => Math.round(n * 100) / 100

function paint(fill) {
  const token = PAINT[fill]
  if (!token) throw new Error(`hero card: no --tbl-* token for the colour ${fill}`)
  return token
}

/** Every number rounded, every colour a token, and each text with the width pdfkit measured (used as `textLength`). */
function layout(locale, name) {
  const doc = new PDFDocument({ size: 'A6', margin: 0 })
  doc.registerFont('d', join(FONTS, 'Spectral-ExtraLight.ttf')).registerFont('i', join(FONTS, 'Spectral-LightItalic.ttf')).registerFont('t', join(FONTS, 'Commissioner-Regular.ttf'))
  const measure = (text, f, s, tight) => doc.font(f).fontSize(s).widthOfString(text, tight ? { characterSpacing: TIGHT * s } : {})
  const items = cardLayout({ design: 'table', locale, nameA: name, nameB: null, date: '', studio: null, accent: null }, measure)
  // The hero card has no date and no studio; a design that still sets an empty line for them loses it here.
  return items.filter((item) => item.is !== 'text' || item.text).map((item) => {
    const out = Object.fromEntries(Object.entries(item).map(([k, v]) => [k, typeof v === 'number' ? round(v) : k === 'fill' ? paint(v) : v]))
    return item.is === 'text' ? { ...out, w: round(measure(item.text, item.font, item.size, item.tight)) } : out
  })
}

export function build(names = cardNames()) {
  return Object.fromEntries(LOCALES.map((l) => [l, { name: names[l], items: layout(l, names[l]) }]))
}

export const serialize = (data) => `${JSON.stringify(data)}\n`

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(OUT, serialize(build()))
  process.stdout.write(`wrote ${OUT}\n`)
}
