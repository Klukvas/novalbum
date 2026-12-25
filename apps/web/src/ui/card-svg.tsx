import { Fragment, type ReactNode, type SVGProps } from 'react'
import { CARD_H, CARD_W, TIGHT, type CardFont, type CardItem } from '@app/shared/dist/card'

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
