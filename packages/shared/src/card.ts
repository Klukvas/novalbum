import type { Locale } from './constants'
import { INK, PAPER, safeAccent } from './color'
import { fitNames } from './names'
// Type-only: erased at run time, so card.ts never loads contracts.ts (and zod), and there is no import cycle.
import type { CARD_DESIGNS } from './contracts'

/** One layout for the printed file and for the picture on screen, so what is chosen is what comes out of the printer.
 * Every design `contracts.ts` CARD_DESIGNS lists, and no other: derived, so the compiler keeps the two equal. */
export type CardDesign = (typeof CARD_DESIGNS)[number]
export type CardFont = 'd' | 'i' | 't'
export type CardItem =
  | { is: 'rect'; x: number; y: number; w: number; h: number; fill: string }
  | { is: 'text'; x: number; y: number; size: number; font: CardFont; fill: string; text: string; tight?: boolean }
  | { is: 'qr'; x: number; y: number; s: number; fill: string }
  /** The picture is drawn at `at` and shows only inside x, y, w, h. */
  | { is: 'photo'; x: number; y: number; w: number; h: number; at: { x: number; y: number; w: number; h: number } }
export interface CardInput { design: CardDesign; locale: Locale; nameA: string; nameB: string | null; date: string; studio: string | null; accent: string | null; coverRatio?: number }
export type Measure = (text: string, font: CardFont, size: number, tight?: boolean) => number

/** A6 in points. Every other size is this one scaled: ISO sheets keep their proportions. */
export const CARD_W = 297.64, CARD_H = 419.53
export const TIGHT = -0.02
const SOFT = '#5E5952', LINE = '#DBD7D0', M = 26
/** The `table` design's own stock: warm paper and a mid-grey hairline frame. Only that design uses them. */
const WARM = '#F7F3EC', RULE = '#9A9389'
const copy: Record<Locale, { scan: string; hint: string; faces: string; and: string }> = {
  uk: { scan: 'Наведіть камеру телефона', hint: 'Дивіться фото й додавайте свої. Без застосунку й реєстрації.', faces: 'В альбомі може працювати пошук за обличчям. Він вмикається лише за вашою згодою, а приховати себе можна в розділі «Мої фото».', and: 'і' },
  pl: { scan: 'Skieruj aparat telefonu na kod', hint: 'Oglądaj zdjęcia i dodawaj swoje. Bez aplikacji i rejestracji.', faces: 'W albumie może działać wyszukiwanie po twarzy. Uruchamia się tylko za Twoją zgodą, a ukryć się możesz w sekcji „Moje zdjęcia”.', and: 'i' },
  en: { scan: 'Point your phone camera here', hint: 'See the photos and add your own. No app, no sign-up.', faces: 'This album may offer face search. It only runs with your consent, and you can hide yourself under “My photos”.', and: '&' },
}

export function cardLayout(c: CardInput, measure: Measure): CardItem[] {
  const t = copy[c.locale] ?? copy.en, out: CardItem[] = [], W = CARD_W, H = CARD_H, inner = W - 2 * M
  const tone = c.accent ? safeAccent(c.accent, PAPER) : { accent: INK, onAccent: PAPER }
  const ink = c.design === 'colour' ? tone.onAccent : INK, soft = c.design === 'colour' ? tone.onAccent : SOFT, back = c.design === 'colour' ? tone.accent : PAPER
  const rect = (x: number, y: number, w: number, h: number, fill: string) => out.push({ is: 'rect', x, y, w, h, fill })
  type Align = 'l' | 'c' | 'r'
  const line = (text: string, x: number, y: number, w: number, size: number, font: CardFont, fill: string, align: Align = 'l', tight = false) => {
    const left = align === 'l' ? x : x + (w - measure(text, font, size, tight)) * (align === 'c' ? 0.5 : 1)
    out.push({ is: 'text', x: left, y, size, font, fill, text, ...(tight ? { tight } : {}) })
  }
  /** Returns the baseline after the last line. */
  const para = (text: string, x: number, y: number, w: number, size: number, lead: number, fill: string, align: Align = 'l') => {
    let row = ''
    const rows: string[] = []
    for (const word of text.split(' ')) { const next = row ? `${row} ${word}` : word; if (row && measure(next, 't', size) > w) { rows.push(row); row = word } else row = next }
    rows.push(row)
    rows.forEach((r, i) => line(r, x, y + i * size * lead, w, size, 't', fill, align))
    return y + rows.length * size * lead
  }
  /** Long studio names lose their end, never the layout. */
  const cut = (s: string, w: number, size: number) => { if (measure(s, 't', size) <= w) return s; let v = s; while (v && measure(`${v}…`, 't', size) > w) v = v.slice(0, -1); return `${v.trimEnd()}…` }
  // A long title of an event without a second name takes that name's line instead of shrinking to nothing.
  const words = c.nameB ? [] : c.nameA.split(' '), half = words.length < 2 || c.nameA.length < 16 ? 0 : words.reduce((best, _, i) => { const off = (n: number) => Math.abs(words.slice(0, n).join(' ').length - c.nameA.length / 2); return i && off(i) < off(best) ? i : best }, 1)
  const first = half ? words.slice(0, half).join(' ') : c.nameA, rest = half ? words.slice(half).join(' ') : c.nameB, and = half || !rest ? '' : `${t.and} `
  const size = (w: number, max: number) => { let s = Math.min(max, fitNames(first, rest && (half ? rest.slice(2) : rest), w, max)); const widest = () => Math.max(measure(first, 'd', s, true), rest ? (and ? measure(and, 'i', s) : 0) + measure(rest, 'd', s, true) : 0); while (s > 9 && widest() > w) s -= 0.5; return s }
  /** Both lines of names from the baseline `y`. Returns the last baseline. */
  const names = (w: number, y: number, s: number, center = false) => {
    const short = (v: string, room: number) => { let o = v; while (o && measure(o === v ? o : `${o}…`, 'd', s, true) > room) o = o.slice(0, -1); return o === v ? v : `${o.trimEnd()}…` }
    line(short(first, w), M, y, w, s, 'd', ink, center ? 'c' : 'l', true)
    if (!rest) return y
    const wa = and ? measure(and, 'i', s) : 0, text = short(rest, w - wa), at = center ? M + (w - wa - measure(text, 'd', s, true)) / 2 : M
    if (and) line(and, at, y + s, w, s, 'i', ink)
    line(text, at + wa, y + s, w, s, 'd', ink, 'l', true)
    return y + s
  }
  const notice = (align: Align = 'l') => para(t.faces, M, H - M - 13.6, inner, 6.4, 1.3, soft, align)

  if (c.design === 'table') {
    // Stationery for the table itself (owner's request, 2026-12-30): warm stock, a hairline frame inside the edge, the
    // title centred over a code 58 % of the card wide, one line under it and the small print at the foot.
    rect(0, 0, W, H, WARM)
    const F = 13, hair = 0.6, box = 172, top = 150
    for (const [x, y, w, h] of [[F, F, W - 2 * F, hair], [F, H - F - hair, W - 2 * F, hair], [F, F, hair, H - 2 * F], [W - F - hair, F, hair, H - 2 * F]] as const) rect(x, y, w, h, RULE)
    // The title block is centred between the frame and the code: one line sits on 84 + its x-height, two share it.
    const s = size(inner, 32), lines = rest ? 2 : 1
    names(inner, 84 + s * 0.27 - ((lines - 1) * s) / 2, s, true)
    out.push({ is: 'qr', x: (W - box) / 2, y: top, s: box, fill: INK })
    line(t.scan, M, top + box + 26, inner, 10.5, 't', INK, 'c')
    const small = [c.date, c.studio].filter(Boolean).join(' · ')
    if (small) line(cut(small, inner, 7.5), M, H - M - 25, inner, 7.5, 't', SOFT, 'c')
    notice('c')
    return out
  }
  rect(0, 0, W, H, back)
  if (c.design === 'classic') {
    line(c.studio ? cut(c.studio, inner, 8) : c.date, M, M + 8, inner, 8, 't', c.studio ? ink : soft, 'c')
    const s = size(inner, 42), y = names(inner, 62 + s * 0.75, s, true)
    if (c.studio) line(c.date, M, y + 22, inner, 8, 't', soft, 'c')
    const box = 132, top = Math.max(y + 38, 178)
    out.push({ is: 'qr', x: (W - box) / 2, y: top, s: box, fill: ink })
    line(t.scan, M, top + box + 22, inner, 11, 't', ink, 'c')
    para(t.hint, M, top + box + 37, inner, 8, 1.35, soft, 'c')
    notice('c')
    return out
  }
  if (c.design === 'photo') {
    const h = 206, r = c.coverRatio ?? 1.5, wide = r > W / h, w = wide ? h * r : W, ih = wide ? h : W / r
    // Heads are usually above the middle, so a tall picture keeps more of its top.
    out.push({ is: 'photo', x: 0, y: 0, w: W, h, at: { x: (W - w) / 2, y: (h - ih) * 0.3, w, h: ih } })
    const box = 96, top = h + 22, left = inner - box - 16, s = size(left, 30), y = names(left, top + s * 0.72, s)
    out.push({ is: 'qr', x: W - M - box, y: top, s: box, fill: ink })
    line(c.studio ? cut(`${c.date}. ${c.studio}`, left, 7.5) : c.date, M, y + 16, left, 7.5, 't', soft)
    line(t.scan, M, top + box + 20, inner, 11, 't', ink)
    para(t.hint, M, top + box + 34, inner, 8, 1.35, soft)
    notice()
    return out
  }
  const s = size(inner, 44)
  if (c.studio) line(cut(c.studio, inner * 0.62, 8), M, M + 8, inner, 8, 't', ink)
  line(c.date, M, M + 8, inner, 8, 't', ink, c.studio ? 'r' : 'l')
  names(inner, M + 26 + s * 0.8, s)
  if (c.design === 'colour') {
    // The code itself always stays dark on light: phones read an inverted one badly.
    const panel = 158, pad = 14, top = H - M - 44 - panel
    rect(M, top, panel, panel, PAPER)
    out.push({ is: 'qr', x: M + pad, y: top + pad, s: panel - 2 * pad, fill: INK })
    const tx = M + panel + 14, tw = W - M - tx, after = para(t.scan, tx, top + 10, tw, 10.5, 1.3, ink)
    para(t.hint, tx, after + 6, tw, 8, 1.35, soft)
    notice()
    return out
  }
  const box = 118, top = H - M - 58 - box, tx = M + box + 16, tw = W - M - tx
  out.push({ is: 'qr', x: M, y: top, s: box, fill: ink })
  const after = para(t.scan, tx, top + 9, tw, 11, 1.25, ink)
  para(t.hint, tx, after + 6, tw, 8.5, 1.35, soft)
  rect(M, H - M - 42, inner, 0.4, LINE)
  notice()
  return out
}
