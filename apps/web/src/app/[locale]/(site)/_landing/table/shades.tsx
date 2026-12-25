import type { ReactNode } from 'react'
import { Sym, tone } from './draw'
import type { Item, SymbolId } from './scenes'
import { CONE, CUP } from './symbols-party'

/** Contact shades: each standing object drops a flat, neutral copy of its outline down and to the right, as under one
 * soft light from the top left. No blur and no colour, only the ink tone at low opacity, so the props sit on the table
 * instead of floating over it. Flat things (cutlery, paper scraps, confetti) cast none. */

/** Shade offset per unit of lift, in scene units: the light comes from the top left. */
const LIGHT = { x: 0.6, y: 1 } as const

/** The direction of the light as an SVG rotation that turns +y towards the shade: down and to the right. */
const AWAY = -Math.round((Math.atan2(LIGHT.x, LIGHT.y) * 180) / Math.PI)

const circle = (r: number) => <circle r={r} />
const box = (w: number, h: number, rx = 4, y = -h / 2) => <rect x={-w / 2} y={y} width={w} height={h} rx={rx} />

/** A glass on a stem casts its profile: the foot under the rim, a thin stem, then the bowl ending in the rim's ellipse.
 * That silhouette is what tells a glass on a stem from a cup or a disc when seen from above. */
const stemmed = (rim: number, height: number) => {
  const foot = rim * 0.8, stem = height * 0.42
  return <g transform={`rotate(${AWAY})`}>
    <circle r={foot} /><rect x={-4} y={0} width={8} height={stem} />
    <path d={`M-4 ${stem}C${-rim} ${stem + 20} ${-rim} ${height - 30} ${-rim} ${height}H${rim}C${rim} ${height - 30} ${rim} ${stem + 20} 4 ${stem}Z`} />
    <ellipse cy={height} rx={rim} ry={rim * 0.45} />
  </g>
}

/** A tall candle casts a long strip from its holder. */
const candle = (dish: number, width: number, height: number) => <>
  <circle cx={LIGHT.x * 6} cy={LIGHT.y * 6} r={dish} />
  <g transform={`rotate(${AWAY})`}><rect x={-width / 2} y={0} width={width} height={height} rx={width / 2} /></g>
</>

interface Shade { lift: number; body: ReactNode }

/** How far each object stands off the table (`lift`, scene units) and its outline at scale 1, drawn as in symbols-*.tsx.
 * Glasses and candles draw their own long shade and lift 0. */
export const SHADES: Partial<Record<SymbolId, Shade>> = {
  plate: { lift: 10, body: circle(170) }, charger: { lift: 6, body: circle(205) }, napkin: { lift: 4, body: box(160, 250) },
  wineglass: { lift: 0, body: stemmed(62, 190) }, flute: { lift: 0, body: stemmed(44, 230) },
  bottle: { lift: 12, body: <><rect x={-240} y={-55} width={320} height={110} rx={26} /><rect x={60} y={-30} width={180} height={60} rx={20} /></> },
  taper: { lift: 0, body: candle(52, 36, 250) }, votive: { lift: 10, body: circle(44) },
  bread: { lift: 8, body: <>{box(300, 350, 26, -220)}{box(88, 110, 30, 110)}</> }, olives: { lift: 8, body: circle(60) }, gift: { lift: 16, body: box(170, 170, 6) },
  flowers: { lift: 18, body: circle(190) }, menu: { lift: 4, body: box(180, 270, 3) }, rings: { lift: 6, body: circle(98) },
  bucket: { lift: 26, body: circle(180) }, tray: { lift: 8, body: box(300, 460, 22) }, cocktail: { lift: 3, body: box(180, 180, 3) },
  cake: { lift: 12, body: circle(200) }, hat: { lift: 10, body: <path d={CONE} /> }, cup: { lift: 8, body: <path d={CUP} /> },
  juice: { lift: 10, body: box(140, 220, 6) }, streamer: { lift: 4, body: <circle cx={250} cy={-20} r={44} /> },
  laptop: { lift: 8, body: box(760, 520, 24) }, notebook: { lift: 4, body: box(300, 400, 6) }, coffee: { lift: 8, body: circle(110) },
  badge: { lift: 3, body: box(150, 210, 10, 130) }, water: { lift: 10, body: box(420, 100, 40) },
}

/** The shade of a placed item: the same placement, moved away from the light by its lift (scaled with the item). */
export function shadeAt(item: Item) {
  const lift = (SHADES[item.o]?.lift ?? 0) * (item.s ?? 1)
  return { ...item, x: item.x + LIGHT.x * lift, y: item.y + LIGHT.y * lift }
}

/** Opaque ink inside each symbol so overlapping parts merge, then one low opacity for the whole outline. */
export const ShadeSymbols = () => <>
  {Object.entries(SHADES).map(([id, { body }]) => <Sym key={id} id={`${id}-shade`}><g fill={tone('ink')} opacity={0.12}>{body}</g></Sym>)}
</>
