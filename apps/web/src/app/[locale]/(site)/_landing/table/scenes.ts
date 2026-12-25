/** The hero's five tables as data: one source for the server render (table.tsx) and, later, the motion island.
 * Plain data with erasable types only, so `apps/api/scripts/hero-card.test.mjs` can import it under `node --test`. */

/** Every scene shares this space and is cropped from the centre (`xMidYMid slice`). */
export const VIEW = { w: 1600, h: 1200 } as const

/** The card's width as a share of the table's height, as site.css sets it (`min(42cqh, 280px)`). The share is largest
 * on phones; from 900 px the 280 px cap on a table up to 680 px tall gives about 0.41. `minShare` keeps a margin below
 * that, so the tucked objects still reach under a smaller card. */
export const CARD_FIT = { maxShare: 0.42, minShare: 0.34, ratio: 297.64 / 419.53 } as const

/** Nothing sits within this multiple of the card's footprint, except the items marked `tuck`. */
export const CLEAR = 1.25

/** Bounding box of each symbol in `symbols-*.tsx` at scale 1, drawn around (0, 0). Contact shades (shades.tsx) are left out:
 * they lie flat on the table and may run under the card. */
export const SYMBOLS = {
  plate: [340, 340], charger: [410, 410], napkin: [160, 250], fork: [30, 300], knife: [26, 300], wineglass: [124, 124],
  flute: [88, 88], bottle: [480, 110], taper: [104, 104], votive: [88, 88], bread: [300, 440], olives: [120, 120], gift: [190, 190],
  flowers: [380, 380], sprig: [90, 360], ribbon: [640, 120], menu: [180, 270], rings: [196, 196],
  cake: [400, 400], hat: [200, 290], cup: [130, 200], confetti: [300, 260], crayon: [22, 170],
  streamer: [600, 200], juice: [160, 300],
  laptop: [760, 520], notebook: [300, 400], pen: [22, 290], coffee: [220, 220], badge: [160, 700], water: [420, 110],
  bucket: [360, 360], tray: [300, 460], cocktail: [180, 180],
} as const satisfies Record<string, readonly [number, number]>

export type SymbolId = keyof typeof SYMBOLS
export type Surface = 'oak' | 'linen' | 'kraft' | 'laminate' | 'marble'
export type SceneId = 'dinner' | 'wedding' | 'kids' | 'office' | 'reception'

export interface Item {
  o: SymbolId
  x: number
  y: number
  /** Degrees, clockwise. */
  r?: number
  s?: number
  /** Slides under the card's edge on purpose, so the card lies on the table rather than over a hole in it. */
  tuck?: true
  /** The object that names the event; it must stay in view on the squarest crop. */
  key?: true
}

export interface Scene {
  id: SceneId
  surface: Surface
  items: readonly Item[]
}

/** Order: the strongest change of surface (dark oak to white linen) is softened by putting kraft and grey between the
 * light ones, so each change moves tone by a moderate step. Scene 1 is the static one (no JS, reduced motion). */
export const SCENES: readonly Scene[] = [
  {
    id: 'dinner', surface: 'oak', items: [
      { o: 'napkin', x: 70, y: 640, r: -4 },
      { o: 'fork', x: 70, y: 640, r: -4 },
      { o: 'plate', x: 300, y: 650 },
      { o: 'wineglass', x: 410, y: 330 },
      { o: 'olives', x: 260, y: 1080 },
      { o: 'taper', x: 640, y: 80 }, { o: 'taper', x: 800, y: 80 }, { o: 'taper', x: 960, y: 80 },
      { o: 'bottle', x: 830, y: 1135, r: -4 },
      { o: 'gift', x: 1330, y: 190, r: -8 },
      { o: 'bread', x: 1300, y: 640, r: 8, key: true },
      { o: 'wineglass', x: 1230, y: 1040 },
      { o: 'knife', x: 1490, y: 990, r: 14 },
      { o: 'napkin', x: 640, y: 880, r: 22, tuck: true },
    ],
  },
  {
    id: 'wedding', surface: 'linen', items: [
      { o: 'flowers', x: 290, y: 360, key: true },
      { o: 'sprig', x: 360, y: 760, r: 24 },
      { o: 'sprig', x: 120, y: 690, r: -38 },
      { o: 'votive', x: 300, y: 1060 }, { o: 'votive', x: 680, y: 1110 }, { o: 'votive', x: 960, y: 90 }, { o: 'votive', x: 1180, y: 1060 },
      { o: 'charger', x: 1360, y: 660 },
      { o: 'plate', x: 1360, y: 660, s: 0.94 },
      { o: 'menu', x: 1360, y: 660, r: -4 },
      { o: 'rings', x: 1250, y: 220, key: true },
      { o: 'ribbon', x: 560, y: 930, r: -18, tuck: true },
    ],
  },
  {
    id: 'kids', surface: 'kraft', items: [
      { o: 'streamer', x: 170, y: 200, r: -38 },
      { o: 'hat', x: 320, y: 560, r: -28 },
      { o: 'cup', x: 280, y: 930, r: 64 },
      { o: 'confetti', x: 620, y: 72, s: 0.5 },
      { o: 'confetti', x: 980, y: 1130, r: 90, s: 0.45 },
      { o: 'confetti', x: 110, y: 1090, r: 30, s: 0.45 },
      { o: 'cake', x: 1300, y: 560, s: 0.92, key: true },
      { o: 'cup', x: 1320, y: 1050, r: -58 },
      { o: 'juice', x: 1300, y: 160, r: 76 },
      { o: 'crayon', x: 590, y: 470, r: 68, tuck: true },
      { o: 'crayon', x: 1170, y: 880, r: -20 },
    ],
  },
  {
    id: 'office', surface: 'laminate', items: [
      { o: 'notebook', x: 310, y: 420, r: -6, key: true },
      { o: 'coffee', x: 320, y: 900 },
      { o: 'laptop', x: 1540, y: 250, r: -8 },
      { o: 'coffee', x: 1250, y: 860 },
      { o: 'badge', x: 1440, y: 960, r: 10 },
      { o: 'water', x: 800, y: 1130, r: 2 },
      { o: 'pen', x: 600, y: 690, r: 76, tuck: true },
    ],
  },
  {
    id: 'reception', surface: 'marble', items: [
      { o: 'bucket', x: 300, y: 600, key: true },
      { o: 'flute', x: 400, y: 170 }, { o: 'flute', x: 250, y: 990 }, { o: 'flute', x: 380, y: 1080 },
      { o: 'tray', x: 1300, y: 470, r: 4, key: true },
      { o: 'flute', x: 1200, y: 960 }, { o: 'flute', x: 1340, y: 1010 },
      { o: 'cocktail', x: 990, y: 900, r: 14, tuck: true },
    ],
  },
]
