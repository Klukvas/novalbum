/** How each table photo is lit, so the printed card lies in the same light (owner's request, 2026-12-30). Every photo is
 * lit low from the upper left: the glasses throw their shadows to the lower right, and the card's does the same. Plain
 * data with erasable types only, so plain `node` imports it (scenes.ts, light.test.ts).
 *
 * The values become custom properties on the scene's own layers (table.tsx): the cast shadow lives in the scene's layer
 * under the card and the tint in a layer on the card, and both fade with the photo, so the card itself never moves. */

export interface Light {
  /** The shadows' colour as `r g b`, matched by eye to the glasses' shadows on the photo: warm on linen and wood, cool
   * on concrete, near black on the dark marble. */
  shade: string
  /** How dark the cast shadow is at its densest, as an alpha. */
  depth: number
  /** How far the cast shadow reaches past the card, as a share of the card's width (lower sun, longer shadow). */
  reach: number
  /** The light's colour as `r g b`, multiplied into the paper at `tone`: a warm sun yellows it, a cool room greys it. */
  tint: string
  tone: number
}

/** What still reads as the same white card in another light, and what still keeps its code readable. */
export const LIMITS = { depth: [0.15, 0.6], reach: [0.03, 0.14], tone: [0, 0.1] } as const

const rgb = (v: string): [number, number, number] => {
  const parts = v.split(' ').map(Number)
  if (parts.length !== 3 || parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) throw new Error(`not an "r g b" colour: ${v}`)
  return parts as [number, number, number]
}

/** The scene's light as the custom properties site.css reads (`--lt-*`). */
export function lightVars(l: Light): Record<`--lt-${string}`, string> {
  rgb(l.shade)
  rgb(l.tint)
  return { '--lt-shade': l.shade, '--lt-depth': String(l.depth), '--lt-reach': String(l.reach), '--lt-tint': l.tint, '--lt-tone': String(l.tone) }
}

/** The paper as it looks under this light: `tint` at `tone` multiplied into it, as `mix-blend-mode: multiply` paints it. */
export function tinted(paper: string, l: Light): [number, number, number] {
  const p = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(paper)
  if (!p) throw new Error(`not a #rrggbb colour: ${paper}`)
  const t = rgb(l.tint)
  return [1, 2, 3].map((i, k) => {
    const base = parseInt(p[i] ?? '0', 16)
    return Math.round(base * (1 - l.tone + (l.tone * (t[k] ?? 255)) / 255))
  }) as [number, number, number]
}
