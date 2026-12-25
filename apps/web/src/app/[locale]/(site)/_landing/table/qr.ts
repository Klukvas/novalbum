import QR from 'qrcode'

/** A QR code as one stroked path in a `size`×`size` box, one unit per module. */
export interface QrPath {
  size: number
  d: string
}

const SIZE = /viewBox="0 0 (\d+) \1"/
const DARK = /<path stroke="[^"]+" d="([Mmhv\d. ]+)"\/>/

/** Reads the module count and the dark modules' path out of `qrcode`'s own SVG, so the hero can paint the code with a
 * token instead of the library's black and place it inside the card's own SVG. */
export function parseQrSvg(svg: string): QrPath {
  const size = SIZE.exec(svg)?.[1], d = DARK.exec(svg)?.[1]
  if (!size || !d) throw new Error('qrcode returned an SVG without the expected viewBox and path')
  return { size: Number(size), d }
}

// Links come from the site address and the demo token, so there are only a handful: one entry per language and link.
const cache = new Map<string, Promise<QrPath>>()

/** The same call as the slideshow's code (live/[token]/page.tsx): no margin, because the card's paper is the quiet zone. */
export function qrPath(link: string): Promise<QrPath> {
  const hit = cache.get(link)
  if (hit) return hit
  const made = QR.toString(link, { type: 'svg', margin: 0, errorCorrectionLevel: 'M' }).then(parseQrSvg)
  cache.set(link, made)
  made.catch(() => cache.delete(link))
  return made
}
