'use client'
import { Download } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useEffect, useMemo, useState } from 'react'
import { CARD_H, CARD_W, cardLayout, TIGHT, type CardDesign, type CardFont, type Measure } from '@app/shared/dist/card'
import { imageUrl, useConfig } from '@/lib/config'
import { dayText } from '@/lib/format'
import { Sheet } from '@/ui/sheet'
import { useStudio } from './shell'
import type { AlbumFull } from './types'

const DESIGNS: CardDesign[] = ['journal', 'classic', 'photo', 'colour'], SIZES = ['A6', 'A5', 'A3', 'sheet'] as const
const FONT: Record<CardFont, { family: string; weight: number; style: string }> = { d: { family: 'Spectral', weight: 200, style: 'normal' }, i: { family: 'Spectral', weight: 300, style: 'italic' }, t: { family: 'Commissioner', weight: 400, style: 'normal' } }
const css = (f: CardFont, s: number) => `${FONT[f].style} ${FONT[f].weight} ${s}px ${FONT[f].family}`

/** The same layout as in the PDF, drawn as SVG. */
export function CardPicture({ album, design }: { album: AlbumFull; design: CardDesign }) {
  const { me } = useStudio(), { media } = useConfig(), [ready, setReady] = useState(false)
  useEffect(() => { void Promise.all((['d', 'i', 't'] as const).map((f) => document.fonts.load(css(f, 40), `${album.nameA}${album.nameB ?? ''}Aaі`))).finally(() => setReady(true)) }, [album.nameA, album.nameB])
  const items = useMemo(() => {
    if (!ready) return []
    const g = document.createElement('canvas').getContext('2d')!
    // Measured large and scaled down: canvas rounds small sizes.
    const measure: Measure = (text, f, s, tight) => { g.font = css(f, 100); return (g.measureText(text).width * s) / 100 + (tight ? TIGHT * s * text.length : 0) }
    return cardLayout({ design, locale: album.locale, nameA: album.nameA, nameB: album.nameB, date: dayText(album.eventDate, 'uk'), studio: me.brand.leadMode === 'OFF' ? null : me.brand.studioName, accent: me.brand.accent, coverRatio: album.cover?.r }, measure)
  }, [ready, album, design, me.brand])
  return <svg viewBox={`0 0 ${CARD_W} ${CARD_H}`} aria-hidden style={{ width: '100%', height: 'auto', aspectRatio: `${CARD_W}/${CARD_H}`, background: '#FCFBF9' }}>{items.map((i, n) => i.is === 'rect' ? <rect key={n} x={i.x} y={i.y} width={i.w} height={i.h} fill={i.fill} />
    : i.is === 'text' ? <text key={n} x={i.x} y={i.y} fill={i.fill} fontSize={i.size} fontFamily={FONT[i.font].family} fontWeight={FONT[i.font].weight} fontStyle={FONT[i.font].style} letterSpacing={i.tight ? TIGHT * i.size : 0}>{i.text}</text>
      : i.is === 'photo' ? album.cover && <svg key={n} x={i.x} y={i.y} width={i.w} height={i.h}><image href={imageUrl(media, album.cover.k, 'g')} x={i.at.x} y={i.at.y} width={i.at.w} height={i.at.h} preserveAspectRatio="none" /></svg>
        : <image key={n} href={`/api/studio/albums/${album.id}/qr.svg`} x={i.x} y={i.y} width={i.s} height={i.s} />)}</svg>
}
export function CardSheet({ album, open, onClose }: { album: AlbumFull; open: boolean; onClose: () => void }) {
  const t = useTranslations('studio'); return <Sheet open={open} onClose={onClose} label={t('cardTitle')}><Choice album={album} /></Sheet>
}
function Choice({ album }: { album: AlbumFull }) {
  const t = useTranslations('studio'), [design, setDesign] = useState<CardDesign>(() => { try { const v = localStorage.getItem('card') as CardDesign; return DESIGNS.includes(v) && (v !== 'photo' || album.cover) ? v : 'journal' } catch { return 'journal' } }), [size, setSize] = useState<(typeof SIZES)[number]>('A6')
  const pick = (d: CardDesign) => { setDesign(d); try { localStorage.setItem('card', d) } catch { /* storage blocked */ } }
  return <div className="stack"><h2 className="d-m">{t('cardTitle')}</h2>
    <fieldset className="cards"><legend className="sr">{t('cardDesign')}</legend>{DESIGNS.map((d) => <label key={d} className="card-o"><input type="radio" name="design" className="sr" value={d} checked={design === d} disabled={d === 'photo' && !album.cover} onChange={() => pick(d)} /><span className="card-p"><CardPicture album={album} design={d === 'photo' && !album.cover ? 'journal' : d} /></span><span className="t-s">{t(`cd_${d}`)}</span></label>)}</fieldset>
    {!album.cover && <p className="mute t-s">{t('cardNoCover')}</p>}
    <fieldset className="sizes"><legend className="t-s mute">{t('cardSize')}</legend>{SIZES.map((s) => <label key={s}><input type="radio" name="size" className="sr" value={s} checked={size === s} onChange={() => setSize(s)} /><span className="num">{t(`cs_${s}`)}</span></label>)}</fieldset>
    {size === 'sheet' && <p className="mute t-s">{t('cardSheetHint')}</p>}
    <a className="btn full" href={`/api/studio/albums/${album.id}/card.pdf?size=${size}&design=${design}`} download><Download size={20} strokeWidth={1.5} />{t('cardGet')}</a></div>
}
