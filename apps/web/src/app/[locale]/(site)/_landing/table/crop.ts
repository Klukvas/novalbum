/** Where each table photo is cut, shared by `scripts/site-pictures.mjs --tables` (which writes the files) and
 * `photos.test.ts` (which checks them). Pure and with erasable types only, so plain `node` imports it. */
import type { Box } from './scenes.ts'

export interface Size {
  width: number
  height: number
}

/** Whole source pixels. */
export interface Rect extends Size {
  left: number
  top: number
}

/** How much of the table's height the card takes, its width / height, and the room kept around it. */
export interface Fit {
  share: number
  ratio: number
  margin: number
}

export type CropKind = 'phone' | 'wide'

/** Phones (and every table below 900 px) are exactly 4:3. Wider screens take up to 16:10, never squarer than 4:3. */
export const ASPECT = { phone: 4 / 3, wideMax: 16 / 10 } as const

/** Widths offered per crop: AVIF up to the crop's own width, one WebP fallback. */
export const LADDER = {
  phone: { avif: [480, 720, 960, 1440], webp: 720 },
  wide: { avif: [960, 1280, 1600, 1920, 2560], webp: 1280 },
} as const

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/** The card and its margin in source pixels, centred on the crop. `object-fit: cover` scales the crop by the larger
 * ratio, so the table shows the crop's full height or less of it: the card is never more than `share` of the crop's height. */
export function cardIn(crop: Rect, fit: Fit): Box {
  const w = fit.share * crop.height * (1 + fit.margin), h = w / fit.ratio
  const cx = crop.left + crop.width / 2, cy = crop.top + crop.height / 2
  return { x0: cx - w / 2, x1: cx + w / 2, y0: cy - h / 2, y1: cy + h / 2 }
}

export const clearIn = (source: Size, clear: Box): Box =>
  ({ x0: clear.x0 * source.width, x1: clear.x1 * source.width, y0: clear.y0 * source.height, y1: clear.y1 * source.height })

export const within = (inner: Box, outer: Box) => inner.x0 >= outer.x0 && inner.x1 <= outer.x1 && inner.y0 >= outer.y0 && inner.y1 <= outer.y1

function widthFor(kind: CropKind, source: Size, height: number): number {
  const want = kind === 'phone' ? ASPECT.phone * height : Math.min(ASPECT.wideMax * height, source.width)
  return Math.round(want)
}

/** A rectangle of the crop's aspect centred on the clear area, moved back inside the source where it runs over. */
function place(kind: CropKind, source: Size, clear: Box, height: number): Rect {
  const width = widthFor(kind, source, height), cx = (clear.x0 + clear.x1) / 2, cy = (clear.y0 + clear.y1) / 2
  const left = clamp(Math.round(cx - width / 2), 0, source.width - width), top = clamp(Math.round(cy - height / 2), 0, source.height - height)
  return { left, top, width, height }
}

/** The largest crop of the given kind in which the card, with its margin, lies on the clear area. A smaller crop
 * zooms in, so it is always safer; it shrinks a pixel at a time when moving it inside the source pushes the card out. */
export function cropFor(kind: CropKind, source: Size, clear: Box, fit: Fit): Rect {
  const area = clearIn(source, clear), cardH = fit.share / fit.ratio
  const byClear = Math.min((area.y1 - area.y0) / (cardH * (1 + fit.margin)), (area.x1 - area.x0) / (fit.share * (1 + fit.margin)))
  // A 4:3 crop may not be wider than the source; a wide one may narrow to fit, but never past 4:3.
  let height = Math.floor(Math.min(source.height, byClear, source.width / ASPECT.phone))
  for (; height > 0; height--) {
    const crop = place(kind, source, area, height)
    if (within(cardIn(crop, fit), area)) return crop
  }
  throw new Error(`no ${kind} crop of ${source.width}×${source.height} keeps the card on its clear area`)
}

/** The ladder's widths below 90 % of the crop's own, then the crop's own width; a crop wider than the ladder gets the ladder. */
export function widthsFor(native: number, ladder: readonly number[]): number[] {
  const top = ladder.at(-1) ?? native
  if (native >= top) return [...ladder]
  return [...ladder.filter((w) => w < native * 0.9), native]
}
