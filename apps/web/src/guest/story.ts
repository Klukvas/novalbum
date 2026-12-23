import { imageUrl } from '@/lib/images'

export interface Story { media: string; k: string; r: number; names: string[]; and: string; date: string; by: string; studio: string; site: string | null }
const W = 1080, H = 1920, M = 88
/** Instagram and Telegram cover about 250 px at the top and 320 px at the bottom, so all text stays between them. */
const FLOOR = 1590

export async function fetchImage(url: string) {
  // The page shows the same address without CORS. A cached answer without its headers would be refused here.
  const r = await fetch(url, { cache: 'reload' })
  if (!r.ok) throw new Error(`image ${r.status}`)
  return r.blob()
}
/** Draws a 9:16 card with the fonts and colours of this album. Nothing leaves the phone. */
export async function storyCard(s: Story): Promise<File> {
  const probe = document.createElement('p'); probe.style.cssText = 'position:absolute;visibility:hidden'; document.body.append(probe)
  const css = (cls: string) => { probe.className = cls; const c = getComputedStyle(probe); return { family: c.fontFamily, weight: c.fontWeight } }
  const display = css('d-l'), ui = css('t-m'), root = getComputedStyle(document.documentElement), v = (n: string) => root.getPropertyValue(n).trim()
  probe.style.cssText += ';color:var(--accent)'; const accent = getComputedStyle(probe).color, paper = v('--bg'), ink = v('--ink'), soft = v('--ink-2'); probe.remove()
  const big = (px: number) => `${display.weight} ${px}px ${display.family}`, small = (px: number, w = 400) => `${w} ${px}px ${ui.family}`
  // The joining word has its own italic, as in the album title.
  const joint = (px: number) => `italic ${display.weight} ${px}px ${root.getPropertyValue('--font-and')}, ${display.family}`
  await Promise.all([document.fonts.load(big(100), s.names.join(' ')), document.fonts.load(joint(100), s.and), document.fonts.load(small(34), s.by + s.studio + s.date)])
  const url = URL.createObjectURL(await fetchImage(imageUrl(s.media, s.k, 'l', 'jpg'))), img = new Image()
  try { img.src = url; await img.decode() } finally { URL.revokeObjectURL(url) }

  const c = document.createElement('canvas'); c.width = W; c.height = H
  const x = c.getContext('2d')!; x.fillStyle = paper; x.fillRect(0, 0, W, H); x.textBaseline = 'alphabetic'
  x.font = joint(100); const lead = x.measureText(s.and).width + 22
  x.font = big(100)
  const wide = Math.max(...s.names.map((n, i) => x.measureText(n).width + (i ? lead : 0))), size = Math.min(148, Math.floor((100 * (W - 2 * M)) / wide)), line = Math.round(size * 1.02)
  // Portraits lean on the right edge and lose at most a sliver; landscapes run edge to edge.
  const text = 64 + s.names.length * line + 60 + 118, r = img.naturalWidth / img.naturalHeight, room = FLOOR - text
  let w = W, h = W / r
  if (h > room) { h = room; w = Math.min(W, Math.max(h * r, 860)) }
  const y = r < 1 ? 0 : Math.max(0, Math.round(room - h)), k = Math.max(w / img.naturalWidth, h / img.naturalHeight), sw = w / k, sh = h / k
  x.imageSmoothingQuality = 'high'; x.drawImage(img, (img.naturalWidth - sw) / 2, (img.naturalHeight - sh) * 0.35, sw, sh, W - w, y, w, h)
  let at = y + h + 64 + size * 0.72
  x.fillStyle = ink; x.font = big(size); if ('letterSpacing' in x) x.letterSpacing = `${-0.03 * size}px`
  for (const [i, n] of s.names.entries()) {
    const left = M - size * 0.03
    if (i) { x.font = joint(size); x.fillText(s.and, left, at); x.font = big(size) }
    x.fillText(n, left + (i ? (lead * size) / 100 : 0), at); at += line
  }
  if ('letterSpacing' in x) x.letterSpacing = '0px'
  at += 60 - line * 0.72 + 14; x.fillStyle = soft; x.font = small(34); x.fillText(s.date, M, at)
  at += 40; x.fillStyle = accent; x.fillRect(M, at, 56, 3)
  at += 56; x.fillStyle = ink; x.font = small(34, 500); fit(x, `${s.by} ${s.studio}`, M, at)
  if (s.site) { at += 46; x.fillStyle = soft; x.font = small(30); fit(x, s.site, M, at) }
  const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/jpeg', 0.92))
  if (!blob) throw new Error('canvas')
  return new File([blob], 'story.jpg', { type: 'image/jpeg' })
}
function fit(x: CanvasRenderingContext2D, text: string, left: number, y: number) {
  let s = text; while (s.length > 4 && x.measureText(s).width > W - 2 * M) s = `${s.slice(0, -2).trimEnd()}…`
  x.fillText(s, left, y)
}
