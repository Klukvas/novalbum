const channel = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number]
const toHex = (c: number[]) => '#' + c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('')
export const luminance = (hex: string) => {
  const [r, g, b] = rgb(hex).map((v) => channel(v / 255)) as [number, number, number]
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
export const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number]
  return (hi + 0.05) / (lo + 0.05)
}
const mix = (hex: string, target: number, t: number) => toHex(rgb(hex).map((v) => v + (target - v) * t))

export const PAPER = '#FFFFFF'
export const INK = '#161616'
export const NIGHT = '#121212'
/** The product's own accent on the site, sign-in and studio (owner's request, 2026-12-31). Albums keep the studio's colour or ink. */
export const BRAND_ACCENT = '#5A2A55'

/**
 * Turns any studio colour into a pair that is safe on the given page background:
 * at least 3:1 against the page and 4.5:1 for the text on it. The hue is kept,
 * only lightness moves, in the smallest step that passes.
 */
export function safeAccent(hex: string, page: string): { accent: string; onAccent: string; adjusted: boolean } {
  const target = luminance(page) > 0.5 ? 0 : 255
  for (let t = 0; t <= 1.0001; t += 0.04) {
    const accent = t === 0 ? hex : mix(hex, target, t)
    const onAccent = contrast(accent, '#FFFFFF') >= contrast(accent, INK) ? '#FFFFFF' : INK
    if (contrast(accent, page) >= 3 && contrast(accent, onAccent) >= 4.5) return { accent, onAccent, adjusted: t > 0 }
  }
  return target === 0 ? { accent: INK, onAccent: PAPER, adjusted: true } : { accent: PAPER, onAccent: INK, adjusted: true }
}
