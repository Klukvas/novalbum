import type { ReactNode } from 'react'

/** Shared bits for the table drawings. Colours are only `--tbl-*` tokens; lines stay one device pixel at every scale. */
export const tone = (name: string) => `var(--tbl-${name})`

/** A detail line: inner edges, folds, grain. Never an outline for its own sake. */
export const hair = (stroke = tone('detail'), opacity?: number) =>
  ({ fill: 'none', stroke, strokeWidth: 1, vectorEffect: 'non-scaling-stroke' as const, ...(opacity === undefined ? {} : { strokeOpacity: opacity }) })

/** A filled shape with a hairline edge. */
export const shape = (fill: string, stroke = tone('detail')) => ({ fill: tone(fill), stroke, strokeWidth: 1, vectorEffect: 'non-scaling-stroke' as const })

/** Drawn around (0, 0) inside the box `scenes.ts` declares for it, so a scene places it with one transform. */
export const Sym = ({ id, children }: { id: string; children: ReactNode }) => <symbol id={`t-${id}`} overflow="visible">{children}</symbol>

/** Repeatable scatter for confetti, specks and ice: the server and every visit draw the same picture. */
export function scatter(seed: number, count: number) {
  let s = seed
  const next = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648)
  return Array.from({ length: count }, () => ({ a: next(), b: next(), c: next(), d: next() }))
}

export const r1 = (n: number) => Math.round(n * 10) / 10
