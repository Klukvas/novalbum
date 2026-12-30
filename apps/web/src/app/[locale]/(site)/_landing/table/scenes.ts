import type { Light } from './light.ts'

/** The hero's five tables as data: one source for the server render (table.tsx), the picture script
 * (`scripts/site-pictures.mjs --tables`) and the tests. Plain data with erasable types only, so plain `node` imports it. */

/** The card's width as a share of the table's height, as site.css sets it (`min(30cqh, 204px)`), and its width / height.
 * The photos' empty middles are 31–44 % of their height, so a larger card would land on glasses and plates. */
export const CARD_FIT = { maxShare: 0.3, ratio: 297.64 / 419.53 } as const

/** Room kept between the card and anything standing on the table, as a share of the card's size. */
export const CARD_MARGIN = 0.06

export type SceneId = 'dinner' | 'wedding' | 'kids' | 'office' | 'reception'

/** A rectangle in fractions of the source picture's width and height. */
export interface Box {
  x0: number
  y0: number
  x1: number
  y1: number
}

export interface Scene {
  id: SceneId
  /** Marked by hand on the source: only flat cloth, paper, stone, confetti, petals or crumbs lie inside, no upright
   * object, food, plate or cutlery. The card and its margin always stay inside it. */
  clear: Box
  /** How the photo is lit, so the card's shadow and paper match it (light.ts). */
  light: Light
}

/** Order: the wedding first (the core event, and light linen encodes smallest), so it is also the table shown without
 * JavaScript, under reduced motion and at the end of the cycle; the dinner, the tightest fit, last. */
export const SCENES: readonly Scene[] = [
  { id: 'wedding', clear: { x0: 0.331, y0: 0.317, x1: 0.558, y1: 0.677 }, light: { shade: '66 54 40', depth: 0.3, reach: 0.09, tint: '255 244 226', tone: 0.05 } },
  { id: 'kids', clear: { x0: 0.226, y0: 0.299, x1: 0.647, y1: 0.694 }, light: { shade: '74 46 20', depth: 0.36, reach: 0.12, tint: '255 232 200', tone: 0.08 } },
  { id: 'office', clear: { x0: 0.395, y0: 0.289, x1: 0.66, y1: 0.729 }, light: { shade: '36 39 42', depth: 0.32, reach: 0.1, tint: '228 236 244', tone: 0.06 } },
  { id: 'reception', clear: { x0: 0.26, y0: 0.301, x1: 0.781, y1: 0.7 }, light: { shade: '4 14 9', depth: 0.55, reach: 0.08, tint: '214 228 218', tone: 0.09 } },
  { id: 'dinner', clear: { x0: 0.439, y0: 0.364, x1: 0.563, y1: 0.694 }, light: { shade: '60 40 26', depth: 0.34, reach: 0.1, tint: '255 236 212', tone: 0.07 } },
]
