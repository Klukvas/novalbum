import { contrast, INK, PAPER } from './color'

/** How an album's code looks. NULL in the database means today's plain code, drawn by the old path byte for byte. */
export const QR_SHAPES = ['square', 'soft', 'round'] as const
export const QR_CENTRES = ['none', 'initials', 'logo'] as const
export type QrShape = (typeof QR_SHAPES)[number]
export type QrCentre = (typeof QR_CENTRES)[number]
export interface QrStyle {
  colour: string
  dots: QrShape
  corners: QrShape
  centre: QrCentre
  caption: string | null
}
export const QR_CAPTION_MAX = 32
export const QR_PLAIN: QrStyle = { colour: INK, dots: 'square', corners: 'square', centre: 'none', caption: null }
/** Field-wise compare; key order from the database does not matter. */
export function qrStyleEqual(a: QrStyle | null | undefined, b: QrStyle | null | undefined): boolean {
  if (a == null || b == null) return a === b
  return (
    a.colour === b.colour &&
    a.dots === b.dots &&
    a.corners === b.corners &&
    a.centre === b.centre &&
    (a.caption ?? null) === (b.caption ?? null)
  )
}
/** Starting points in the sheet. Pure neutrals and clear, dark hues only (owner, 2026-12-31: no beige). */
export const QR_LOOKS: readonly { id: string; style: QrStyle }[] = [
  { id: 'plain', style: QR_PLAIN },
  { id: 'soft', style: { ...QR_PLAIN, dots: 'soft', corners: 'soft' } },
  { id: 'round', style: { ...QR_PLAIN, dots: 'round', corners: 'round' } },
  { id: 'navy', style: { colour: '#1F3A68', dots: 'round', corners: 'soft', centre: 'initials', caption: null } },
  { id: 'forest', style: { colour: '#1E4D3A', dots: 'soft', corners: 'round', centre: 'none', caption: null } },
  { id: 'wine', style: { colour: '#5C1F33', dots: 'square', corners: 'soft', centre: 'initials', caption: null } },
]

/** Phones read a dark code on light paper best. 7:1 against both the card's paper and white keeps a margin for
 * cheap printers; a lighter choice keeps its hue and only gets darker, in the smallest step that passes. */
export function qrInk(hex: string): { ink: string; adjusted: boolean } {
  const ok = (c: string) => contrast(c, PAPER) >= 7 && contrast(c, '#FFFFFF') >= 7
  if (!/^#[0-9a-fA-F]{6}$/.test(hex)) return { ink: INK, adjusted: true }
  const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
  for (let t = 0; t <= 1.0001; t += 0.02) {
    const c =
      '#' +
      rgb
        .map((v) =>
          Math.round(v * (1 - t))
            .toString(16)
            .padStart(2, '0'),
        )
        .join('')
    if (ok(c)) return { ink: t === 0 ? hex : c, adjusted: t > 0 }
  }
  return { ink: INK, adjusted: true }
}

/** Anything with the shape of `qrcode`'s BitMatrix, so shared needs no QR library of its own. */
export interface QrMatrix {
  size: number
  get(row: number, col: number): boolean | number
}
export interface QrBox {
  x: number
  y: number
  w: number
  h: number
}
/** Everything in module units, origin at the top left of the code without a quiet zone. `d` is one SVG path, filled
 * with the non-zero rule: shapes run clockwise, holes counter-clockwise, so SVG, PDFKit and sharp agree. */
export interface QrDrawing {
  n: number
  ink: string
  adjusted: boolean
  d: string
  centre: QrBox | null
}

// Alignment pattern centres per version (ISO 18004 annex E), version 2 to 40.
const ALIGN: number[][] = [
  [],
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
  [6, 30, 54],
  [6, 32, 58],
  [6, 34, 62],
  [6, 26, 46, 66],
  [6, 26, 48, 70],
  [6, 26, 50, 74],
  [6, 30, 54, 78],
  [6, 30, 56, 82],
  [6, 30, 58, 86],
  [6, 34, 62, 90],
  [6, 28, 50, 72, 94],
  [6, 26, 50, 74, 98],
  [6, 30, 54, 78, 102],
  [6, 28, 54, 80, 106],
  [6, 32, 58, 84, 110],
  [6, 30, 58, 86, 114],
  [6, 34, 62, 90, 118],
  [6, 26, 50, 74, 98, 122],
  [6, 30, 54, 78, 102, 126],
  [6, 26, 52, 78, 104, 130],
  [6, 30, 56, 82, 108, 134],
  [6, 34, 60, 86, 112, 138],
  [6, 30, 58, 86, 114, 142],
  [6, 34, 62, 90, 118, 146],
  [6, 30, 54, 78, 102, 126, 150],
  [6, 24, 50, 76, 102, 128, 154],
  [6, 28, 54, 80, 106, 132, 158],
  [6, 32, 58, 84, 110, 136, 162],
  [6, 26, 54, 82, 110, 138, 166],
]
/** Top-left corners of the 5×5 alignment patterns, the ones under the finders left out. */
export function alignments(n: number): [number, number][] {
  const p = ALIGN[(n - 17) / 4] ?? [],
    out: [number, number][] = []
  for (const r of p)
    for (const c of p) if (!((r === 6 && c === 6) || (r === 6 && c === n - 7) || (r === n - 7 && c === 6))) out.push([r - 2, c - 2])
  return out
}

/** The cleared square in the middle: whole modules, odd so it sits centred, at most about 5 % of the area, one module of
 * margin to every timing and alignment pattern. Too small to be worth it (a long link on a dense code), there is none. */
export function qrCentre(n: number): QrBox | null {
  let k = Math.floor(Math.sqrt(0.05) * n)
  if (k % 2 === 0) k--
  const hits = (a: number, size: number) =>
    alignments(n).some(([r, c]) => r < a + size + 1 && r + 5 > a - 1 && c < a + size + 1 && c + 5 > a - 1)
  for (; k >= 5; k -= 2) {
    const a = (n - k) / 2
    if (a - 1 > 6 && !hits(a, k)) return { x: a, y: a, w: k, h: k }
  }
  return null
}

const f = (v: number) => +v.toFixed(3)
/** A rounded rectangle; `cw` false runs it backwards to cut a hole. r = 0 gives a plain rectangle. */
function rr(x: number, y: number, w: number, h: number, r: number, cw = true): string {
  r = Math.min(r, w / 2, h / 2)
  if (r <= 0) return cw ? `M${f(x)} ${f(y)}h${f(w)}v${f(h)}h${f(-w)}z` : `M${f(x)} ${f(y)}v${f(h)}h${f(w)}v${f(-h)}z`
  const a = (dx: number, dy: number) => `a${f(r)} ${f(r)} 0 0 ${cw ? 1 : 0} ${f(dx)} ${f(dy)}`
  return cw
    ? `M${f(x + r)} ${f(y)}h${f(w - 2 * r)}${a(r, r)}v${f(h - 2 * r)}${a(-r, r)}h${f(-(w - 2 * r))}${a(-r, -r)}v${f(-(h - 2 * r))}${a(r, -r)}z`
    : `M${f(x + r)} ${f(y)}${a(-r, r)}v${f(h - 2 * r)}${a(r, r)}h${f(w - 2 * r)}${a(r, -r)}v${f(-(h - 2 * r))}${a(-r, -r)}z`
}
/** Outer ring, its hole, the eye. OpenCV, like many phone readers, looks for square rings: past a 0.5 module radius
 * fewer cards read (docs/QA.md), so `round` rounds only the eye, which no reader relies on being square. */
const RING: Record<QrShape, [number, number, number]> = { square: [0, 0, 0], soft: [0.5, 0.3, 0.3], round: [0.5, 0.4, 1.0] }

/** One data module. 0.9 of a module for `round`: big enough for every decoder we tried, still reads as a dot. */
const dot = (c: number, r: number, shape: QrShape) =>
  shape === 'square'
    ? rr(c, r, 1, 1, 0)
    : shape === 'soft'
      ? rr(c + 0.04, r + 0.04, 0.92, 0.92, 0.3)
      : rr(c + 0.05, r + 0.05, 0.9, 0.9, 0.45)
/** The small drawing beside a choice in the sheet, from the very shapes above: a finder (7×7) or a few dots (3×3). */
export function qrSample(part: 'dots' | 'corners', shape: QrShape): string {
  if (part === 'corners') {
    const [o, i, d] = RING[shape]
    return rr(0, 0, 7, 7, o) + rr(1, 1, 5, 5, i, false) + rr(2, 2, 3, 3, d)
  }
  return (
    [
      [0, 0],
      [1, 0],
      [0, 1],
      [2, 1],
      [1, 2],
      [2, 2],
    ] as const
  )
    .map(([c, r]) => dot(c, r, shape))
    .join('')
}

/** Module matrix + style → plain vector shapes. qr.svg, the PDF, the studio card and the live slideshow all draw this. */
export function qrDrawing(m: QrMatrix, style: QrStyle, opts: { centre?: boolean } = {}): QrDrawing {
  const n = m.size,
    { ink, adjusted } = qrInk(style.colour)
  const centre = style.centre !== 'none' && opts.centre !== false ? qrCentre(n) : null
  const finder = (r: number, c: number) => (r < 7 && c < 7) || (r < 7 && c >= n - 7) || (r >= n - 7 && c < 7)
  // Timing rows and alignment patterns stay plain squares: a decoder walks along them, a dot there could fall apart.
  const fixed = new Set<number>()
  for (let i = 0; i < n; i++) {
    fixed.add(6 * n + i)
    fixed.add(i * n + 6)
  }
  for (const [r, c] of alignments(n)) for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) fixed.add((r + i) * n + c + j)
  const inCentre = (r: number, c: number) =>
    !!centre && r >= centre.y && r < centre.y + centre.h && c >= centre.x && c < centre.x + centre.w
  const parts: string[] = []
  for (const [r, c] of [
    [0, 0],
    [0, n - 7],
    [n - 7, 0],
  ] as const) {
    const [o, i, d] = RING[style.corners]
    parts.push(rr(c, r, 7, 7, o), rr(c + 1, r + 1, 5, 5, i, false), rr(c + 2, r + 2, 3, 3, d))
  }
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (!m.get(r, c) || finder(r, c) || inCentre(r, c)) continue
      if (style.dots === 'square' || fixed.has(r * n + c)) {
        // Runs of squares in one row merge into one rectangle, so no hairline shows between neighbours.
        let e = c
        while (
          e + 1 < n &&
          m.get(r, e + 1) &&
          !finder(r, e + 1) &&
          !inCentre(r, e + 1) &&
          (style.dots === 'square' || fixed.has(r * n + e + 1))
        )
          e++
        parts.push(rr(c, r, e - c + 1, 1, 0))
        c = e
      } else parts.push(dot(c, r, style.dots))
    }
  }
  return { n, ink, adjusted, d: parts.join(''), centre }
}

/** What the print can draw: the server turns caption and initials into outlines of Commissioner and Spectral, and a
 * character either face lacks would print as an empty box while the screen still shows it. So the set is the letters of
 * uk, pl and en, digits and plain punctuation; qr-check.test.ts proves every one has an outline in both faces. No emoji,
 * other scripts or symbols such as ♥ (Commissioner has none). */
export const QR_TEXT_CHARS = new Set(
  Array.from(
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789' +
      'АБВГҐДЕЄЖЗИІЇЙКЛМНОПРСТУФХЦЧШЩЬЮЯабвгґдеєжзиіїйклмнопрстуфхцчшщьюя' +
      'ĄĆĘŁŃÓŚŹŻąćęłńóśźż' +
      ' .,!?:;-–—()«»“”„\'’ʼ"&+/№…',
  ),
)
/** The first character the print cannot draw, or null when all of it prints. */
export function qrUnprintable(text: string): string | null {
  for (const ch of Array.from(text)) if (!QR_TEXT_CHARS.has(ch)) return ch
  return null
}

/** Initials for the centre from the album's names: "Леся" and "Тарас" give "ЛТ", one name gives its first two words.
 * Each initial is the first letter that prints, so a name starting with an emoji never leaves a box in the middle. */
export function qrInitials(nameA: string, nameB: string | null): string {
  const first = (s: string) =>
    Array.from(s)
      .find((ch) => /\p{L}/u.test(ch) && QR_TEXT_CHARS.has(ch.toUpperCase()))
      ?.toUpperCase() ?? ''
  if (nameB) return first(nameA) + first(nameB)
  const w = nameA
    .trim()
    .split(/\s+/)
    .filter((x) => first(x))
  return w.length > 1 ? first(w[0]!) + first(w[1]!) : first(nameA)
}
/** What really sits in the centre, the same on server and screen: no logo gives initials, no printable initial gives a
 * full code with nothing cleared, never an empty hole. */
export function qrCentreFor(centre: QrCentre, hasLogo: boolean, initials: string): QrCentre {
  const c = centre === 'logo' && !hasLogo ? 'initials' : centre
  return c === 'initials' && !initials ? 'none' : c
}
/** Initials in the centre: the em as a share of the mark's box, and an outline of the same ink as a share of its
 * height, so the thin display face reads as a mark (design check 31.12.2026). Screen and print use the same numbers. */
export const QR_INITIALS = { size: 0.9, stroke: 0.09, base: 0.8 } as const
/** Light between the cleared square's edge and the logo or initials, in modules. Half a module still reads with every
 * shape, short and long links (jsQR, qr-check.test.ts) and gives a wide logo more room than a whole one did. */
export const QR_MARK_MARGIN = 0.5
export const qrMarkBox = (c: QrBox): QrBox => ({
  x: c.x + QR_MARK_MARGIN,
  y: c.y + QR_MARK_MARGIN,
  w: c.w - 2 * QR_MARK_MARGIN,
  h: c.h - 2 * QR_MARK_MARGIN,
})

/** The whole picture in module units: the code at `ox, oy`, and with a caption a frame round it and the caption under it.
 * Without a caption it is just the code, so the card keeps its own box for it. */
export interface QrLayout {
  w: number
  h: number
  ox: number
  oy: number
  frame: string | null
  caption: { x: number; y: number; size: number } | null
}
export function qrLayout(n: number, style: QrStyle | null): QrLayout {
  if (!style?.caption) return { w: n, h: n, ox: 0, oy: 0, frame: null, caption: null }
  // Two modules of light inside the frame keep the quiet zone a phone needs; the line is thin enough not to read as data.
  const pad = 2.5,
    line = 0.5,
    cap = 4.5,
    w = n + 2 * (pad + line),
    h = w + cap
  const frame = rr(0, 0, w, h, 1.5) + rr(line, line, w - 2 * line, h - 2 * line, 1.1, false)
  return { w, h, ox: line + pad, oy: line + pad, frame, caption: { x: w / 2, y: w + cap * 0.52, size: 2.4 } }
}
