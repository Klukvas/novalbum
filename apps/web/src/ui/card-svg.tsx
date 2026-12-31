import { Fragment, useMemo, type ReactNode, type SVGProps } from 'react'
import QRCode from 'qrcode'
import { CARD_H, CARD_W, TIGHT, type CardFont, type CardItem } from '@app/shared/dist/card'
import { QR_INITIALS, qrCentreFor, qrDrawing, qrLayout, qrMarkBox, type QrStyle } from '@app/shared/dist/qr'

/** The faces the printed card embeds, as the browser loads them (fonts.css). */
export const CARD_FONT: Record<CardFont, { family: string; weight: number; style: string }> = {
  d: { family: 'Spectral', weight: 200, style: 'normal' },
  i: { family: 'Spectral', weight: 300, style: 'italic' },
  t: { family: 'Commissioner', weight: 400, style: 'normal' },
}

type Of<K extends CardItem['is']> = Extract<CardItem, { is: K }>

interface Props extends Omit<SVGProps<SVGSVGElement>, 'viewBox' | 'textLength'> {
  items: readonly CardItem[]
  /** Draws the code: the studio links its server-made SVG, the landing paints a path. */
  qr: (item: Of<'qr'>) => ReactNode
  photo?: (item: Of<'photo'>) => ReactNode
  /** Measured width of the text item at this index. Set, it pins the line to that width, so a fallback font before the
   * real one loads can never overflow the card. */
  textLength?: (index: number) => number | undefined
}

/** One `cardLayout()` drawn as SVG: the same picture as the printed PDF. Pure, so it renders on the server and in the studio. */
export function CardSvg({ items, qr, photo, textLength, ...svg }: Props) {
  return <svg viewBox={`0 0 ${CARD_W} ${CARD_H}`} {...svg}>{items.map((i, n) => {
    if (i.is === 'rect') return <rect key={n} x={i.x} y={i.y} width={i.w} height={i.h} fill={i.fill} />
    if (i.is === 'text') {
      const f = CARD_FONT[i.font], length = textLength?.(n)
      return <text key={n} x={i.x} y={i.y} fill={i.fill} fontSize={i.size} fontFamily={f.family} fontWeight={f.weight} fontStyle={f.style} letterSpacing={i.tight ? TIGHT * i.size : 0}
        {...(length ? { textLength: length, lengthAdjust: 'spacingAndGlyphs' } : {})}>{i.text}</text>
    }
    return <Fragment key={n}>{i.is === 'photo' ? photo?.(i) : qr(i)}</Fragment>
  })}</svg>
}

/** Shrinks a text to `max` wide with one scale for width and height, as the server's textPath does in print. A ref
 * callback, not a hook: this file also renders in server components. Measured again once the web faces have loaded. */
const fit = (max: number) => (el: SVGTextElement | null) => {
  if (!el) return
  const go = () => {
    el.removeAttribute('transform')
    const w = el.getComputedTextLength(), x = Number(el.getAttribute('x')), y = Number(el.getAttribute('y'))
    if (w > max) el.setAttribute('transform', `translate(${x} ${y}) scale(${max / w}) translate(${-x} ${-y})`)
  }
  go(); void document.fonts?.ready.then(go)
}
/** A stored logo the browser cannot load gives way to the initials drawn under it, as the server falls back when it
 * cannot decode the logo. Probed with an Image, so an error that came before hydration is not missed. */
const probe = (logo: string, max: number) => (el: SVGImageElement | null) => {
  if (!el) return
  const img = new Image()
  img.onerror = () => { el.style.display = 'none'; const next = el.nextElementSibling as SVGTextElement | null; if (next) { next.style.removeProperty('display'); fit(max)(next) } }
  img.src = logo
}

/** The album's own look drawn inline from the shared renderer, the same shapes the server puts into qr.svg and the PDF.
 * Caption and initials use the loaded web faces here; the server draws them as outlines of the same faces, and the
 * schema only lets through characters both faces have (QR_TEXT_CHARS). */
export function QrArt({ link, look, initials, logo, x = 0, y = 0, s }: { link: string; look: QrStyle; initials: string; logo: string | null; x?: number; y?: number; s: number }) {
  const centre = qrCentreFor(look.centre, !!logo, initials), style = { ...look, centre }
  const { d, l } = useMemo(() => { const draw = qrDrawing(QRCode.create(link, { errorCorrectionLevel: centre === 'none' ? 'M' : 'H' }).modules, style); return { d: draw, l: qrLayout(draw.n, style) } }, [link, JSON.stringify(style)]) // eslint-disable-line react-hooks/exhaustive-deps
  const u = s / Math.max(l.w, l.h), b = d.centre && qrMarkBox(d.centre), sw = b ? b.h * QR_INITIALS.stroke : 0
  const marks = b && initials ? <text ref={fit(b.w - sw)} x={b.x + b.w / 2} y={b.y + b.h * QR_INITIALS.base} fontSize={b.h * QR_INITIALS.size} textAnchor="middle" fill={d.ink} stroke={d.ink} strokeWidth={sw} strokeLinejoin="round"
    fontFamily={CARD_FONT.d.family} fontWeight={CARD_FONT.d.weight} style={centre === 'logo' ? { display: 'none' } : undefined}>{initials}</text> : null
  return <g data-qr transform={`translate(${x + (s - l.w * u) / 2} ${y}) scale(${u})`}>
    <rect width={l.w} height={l.h} fill="#FFFFFF" />
    {l.frame && <path d={l.frame} fill={d.ink} />}
    {l.caption && style.caption && <text ref={fit(l.w - 4)} x={l.caption.x} y={l.caption.y} fontSize={l.caption.size} textAnchor="middle" fill={d.ink} fontFamily={CARD_FONT.t.family}>{style.caption}</text>}
    <g transform={`translate(${l.ox} ${l.oy})`}><path d={d.d} fill={d.ink} />
      {b && centre === 'logo' && logo && <image ref={probe(logo, b.w - sw)} href={logo} x={b.x} y={b.y} width={b.w} height={b.h} preserveAspectRatio="xMidYMid meet" />}
      {marks}
    </g>
  </g>
}
