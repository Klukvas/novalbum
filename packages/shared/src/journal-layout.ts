// Reference layout for the "Journal" feed. Pure and deterministic: every box is known
// from aspect ratios alone, before any image loads. This gives CLS 0 and lets the feed
// render only the boxes near the viewport. Photo order is never changed.
export const CAPTION = 24
export interface Metrics { margin: number; gap: number; row: number; dense: number; space: number; wide: boolean }
export interface Box { x: number; y: number; w: number; h: number; spread: boolean }
export function metrics(width: number): Metrics {
  if (width >= 1100) return { margin: 56, gap: 10, row: 250, dense: 3, space: 72, wide: true }
  if (width >= 640) return { margin: 32, gap: 8, row: 210, dense: 3, space: 52, wide: true }
  return { margin: 20, gap: 6, row: 150, dense: 4, space: 34, wide: false }
}
/** `ratios` are width / height. */
export function journalLayout(ratios: number[], width: number): { boxes: Box[]; height: number } {
  const m = metrics(width), inner = width - 2 * m.margin, boxes: Box[] = [], n = ratios.length
  let i = 0, y = 0, turn = 0
  const put = (x: number, top: number, w: number, spread: boolean) => { const h = w / ratios[i]!; boxes.push({ x, y: top, w, h, spread }); i++; return h }
  while (i < n) {
    // 1. One spread
    const a = ratios[i]!, b = ratios[i + 1], flip = turn % 2 === 1
    if (m.wide && b) {
      // Two frames of deliberately different size, the first bleeds off the page edge.
      const w1 = width * (a > 1 ? 0.62 : 0.36), w2 = width * (b > 1 ? (a > 1 ? 0.25 : 0.46) : (a > 1 ? 0.22 : 0.27))
      const h1 = w1 / a, h2 = w2 / b, h = Math.max(h1, h2)
      put(flip ? width - w1 : 0, y + h - h1, w1, true)
      put(flip ? m.margin : width - m.margin - w2, y + h - h2, w2, true)
      y += h
    } else if (a > 1) y += put(0, y, width, true)
    else if (b && b <= 1) {
      const w1 = (inner - 12) * 0.62, w2 = inner - 12 - w1, h1 = w1 / a, h2 = w2 / b, h = Math.max(h1, h2)
      put(m.margin, y + h - h1, w1, true); put(m.margin + w1 + 12, y + h - h2, w2, true); y += h
    } else y += put(flip ? 0 : width * 0.24, y, width * 0.76, true)
    y += CAPTION + m.space * 0.5
    // 2. Several dense justified rows
    for (let r = 0; r < m.dense && i < n; r++) {
      let j = i, sum = 0
      while (j < n && sum * m.row + m.gap * (j - i - 1) < inner) sum += ratios[j++]!
      const count = j - i, fit = (inner - m.gap * (count - 1)) / sum
      const h = Math.min(fit, m.row * 1.35)
      let x = m.margin
      for (let k = 0; k < count; k++) { const w = h * ratios[i]!; put(x, y, w, false); x += w + m.gap }
      y += h + m.gap
    }
    y += m.space - m.gap; turn++
  }
  return { boxes, height: y }
}
/** Index range intersecting [top, bottom]. Binary search on a running max keeps it O(log n). */
export function visible(boxes: Box[], top: number, bottom: number, slack = 60): [number, number] {
  let lo = 0, hi = boxes.length
  while (lo < hi) { const mid = (lo + hi) >> 1; if (boxes[mid]!.y < bottom) lo = mid + 1; else hi = mid }
  const end = Math.min(boxes.length, lo + 2); let start = end
  while (start > 0 && (boxes[start - 1]!.y + boxes[start - 1]!.h > top || end - start < slack)) start--
  return [start, end]
}
