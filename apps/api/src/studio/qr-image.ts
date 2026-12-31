import { join } from 'node:path'
import PDFDocument from 'pdfkit'
import QRCode from 'qrcode'
import sharp from 'sharp'
import { QR_INITIALS, qrCentreFor, qrDrawing, qrInitials, qrLayout, qrMarkBox, type QrBox, type QrDrawing, type QrLayout, type QrStyle } from '@app/shared'

const font = (n: string) => join(__dirname, '..', '..', 'assets', 'fonts', n)
/** H only when something covers the middle: the plain code keeps M, so its pattern stays as dense as before. */
export const qrLevel = (style: QrStyle | null) => (style && style.centre !== 'none' ? 'H' : 'M')
export const qrMatrix = (link: string, style: QrStyle | null) => QRCode.create(link, { errorCorrectionLevel: qrLevel(style) }).modules

/** What goes in the centre, already resolved: initials as glyph outlines, or the studio's logo as PNG bytes. */
export type QrMark = { is: 'initials'; text: string } | { is: 'logo'; png: Buffer } | null
export interface QrPicture { draw: QrDrawing; layout: QrLayout; mark: QrMark; style: QrStyle }

export function qrPicture(link: string, style: QrStyle, names: { nameA: string; nameB: string | null }, logo: Buffer | null): QrPicture {
  // A host without a logo, or a logo that went missing, gets initials or nothing, never an empty hole (qrCentreFor).
  const initials = qrInitials(names.nameA, names.nameB), centre = qrCentreFor(style.centre, !!logo, initials)
  const s = { ...style, centre }, draw = qrDrawing(qrMatrix(link, s), s)
  const mark: QrMark = !draw.centre ? null : centre === 'logo' ? { is: 'logo', png: logo! } : { is: 'initials', text: initials }
  return { draw, layout: qrLayout(draw.n, s), mark, style: s }
}

// fontkit comes with pdfkit; its glyph outlines make the downloaded SVG look the same with or without the fonts installed.
type Glyphs = { unitsPerEm: number; layout(t: string): { glyphs: { path: { scale(x: number, y: number): { translate(x: number, y: number): { toSVG(): string } } } }[]; positions: { xAdvance: number }[] } }
const faces = new Map<string, Glyphs>()
function face(file: string): Glyphs {
  let f = faces.get(file)
  if (!f) { const doc = new PDFDocument({ autoFirstPage: false }); doc.font(font(file)); f = (doc as unknown as { _font: { font: Glyphs } })._font.font; faces.set(file, f) }
  return f
}
/** Text as outlines, centred on x with its baseline on y; `size` is the em in the caller's units. */
export function textPath(text: string, file: string, x: number, y: number, size: number, maxW = Infinity) {
  const f = face(file), run = f.layout(text)
  let k = size / f.unitsPerEm
  const width = run.positions.reduce((s, p) => s + p.xAdvance, 0)
  if (width * k > maxW) k = maxW / width
  let at = x - (width * k) / 2
  return run.glyphs.map((g, i) => { const d = g.path.scale(k, -k).translate(at, y).toSVG(); at += run.positions[i]!.xAdvance * k; return d }).join('')
}
/** The mark sits inside the cleared square with QR_MARK_MARGIN of light around it. */
const inner = qrMarkBox
/** Initials as outlines, plus the width of the outline stroke that makes them heavier (QR_INITIALS). */
export function initialsPath(text: string, c: QrBox) {
  const b = inner(c), sw = b.h * QR_INITIALS.stroke
  return { d: textPath(text, 'Spectral-ExtraLight.ttf', b.x + b.w / 2, b.y + b.h * QR_INITIALS.base, b.h * QR_INITIALS.size, b.w - sw), sw }
}

/** A standalone SVG in module units. `quiet` adds light modules round it, as a code used on its own needs. */
export function qrSvg(p: QrPicture, quiet = 0): string {
  const { layout: l, draw: d, mark } = p, W = l.w + 2 * quiet, H = l.h + 2 * quiet
  const parts = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" shape-rendering="geometricPrecision">`, `<path fill="#ffffff" d="M0 0h${W}v${H}H0z"/>`, `<g transform="translate(${quiet} ${quiet})">`]
  if (l.frame) parts.push(`<path fill="${d.ink}" d="${l.frame}"/>`)
  if (l.caption && p.style.caption) parts.push(`<path fill="${d.ink}" d="${textPath(p.style.caption, 'Commissioner-Regular.ttf', l.caption.x, l.caption.y, l.caption.size, l.w - 4)}"/>`)
  parts.push(`<g transform="translate(${l.ox} ${l.oy})"><path fill="${d.ink}" d="${d.d}"/>`)
  if (mark && d.centre) {
    if (mark.is === 'initials') { const i = initialsPath(mark.text, d.centre); parts.push(`<path fill="${d.ink}" stroke="${d.ink}" stroke-width="${+i.sw.toFixed(3)}" stroke-linejoin="round" d="${i.d}"/>`) }
    else { const b = inner(d.centre); parts.push(`<image x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" preserveAspectRatio="xMidYMid meet" href="data:image/png;base64,${mark.png.toString('base64')}"/>`) }
  }
  parts.push('</g></g></svg>')
  return parts.join('')
}
/** At least 1024 px wide with a quiet zone of four modules, for a home-made invitation. */
export function qrPng(p: QrPicture, min = 1024) {
  const svg = qrSvg(p, 4), w = p.layout.w + 8, scale = Math.ceil(min / w)
  return sharp(Buffer.from(svg), { density: 72 * scale }).flatten({ background: '#ffffff' }).png().toBuffer()
}

/** Draws the picture into a PDF box of `s` points at x, y; the same shapes as qrSvg. */
export function qrPdf(doc: PDFKit.PDFDocument, p: QrPicture, x: number, y: number, s: number) {
  const { layout: l, draw: d, mark } = p, u = s / Math.max(l.w, l.h), left = x + (s - l.w * u) / 2
  doc.save().translate(left, y).scale(u)
  if (l.frame) doc.path(l.frame).fill(d.ink)
  if (l.caption && p.style.caption) doc.path(textPath(p.style.caption, 'Commissioner-Regular.ttf', l.caption.x, l.caption.y, l.caption.size, l.w - 4)).fill(d.ink)
  doc.translate(l.ox, l.oy).path(d.d).fill(d.ink)
  if (mark && d.centre) {
    if (mark.is === 'initials') { const i = initialsPath(mark.text, d.centre); doc.path(i.d).lineWidth(i.sw).lineJoin('round').fillAndStroke(d.ink, d.ink) }
    else { const b = inner(d.centre); doc.image(mark.png, b.x, b.y, { fit: [b.w, b.h], align: 'center', valign: 'center' }) }
  }
  doc.restore()
}
