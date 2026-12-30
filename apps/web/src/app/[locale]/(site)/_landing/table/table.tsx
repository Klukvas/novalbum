import type { CSSProperties } from 'react'
import { CARD_W, type CardItem } from '@app/shared/dist/card'
import type { Locale } from '@app/shared/dist/constants'
import { site } from '@/lib/seo'
import { CardSvg } from '@/ui/card-svg'
import type { Facts, T } from '../facts'
import layouts from './card-layout.json'
import type { CropKind, Rect } from './crop'
import photos from './photos.json'
import { lightVars } from './light'
import { TablePlay } from './play'
import { qrPath, type QrPath } from './qr'
import { SCENES, type SceneId } from './scenes'

/** One language's card from `apps/api/scripts/hero-card.mjs`: the `table` layout with each text's measured width. */
type Measured = CardItem & { w?: number }
interface HeroCard { name: string; items: Measured[] }

function cardFor(locale: Locale): HeroCard {
  // Written by the generator and checked against the dictionary by its test, so only its presence is in doubt.
  const card = (layouts as unknown as Partial<Record<Locale, HeroCard>>)[locale]
  if (!card) throw new Error(`card-layout.json has no card for ${locale}: run node apps/api/scripts/hero-card.mjs`)
  return card
}

export const EVENT: Record<SceneId, `hero.tables.${SceneId}`> = {
  dinner: 'hero.tables.dinner', wedding: 'hero.tables.wedding', kids: 'hero.tables.kids', office: 'hero.tables.office', reception: 'hero.tables.reception',
}

/** One table's files from `node scripts/site-pictures.mjs --tables`, checked against the scenes by photos.test.ts. */
interface PhotoFile { width: number; file: string }
interface PhotoCut { crop: Rect; avif: PhotoFile[]; webp: PhotoFile[] }
type Photo = Record<CropKind, PhotoCut>

function photoFor(id: SceneId): Photo {
  const photo = (photos as unknown as Partial<Record<SceneId, Photo>>)[id]
  if (!photo) throw new Error(`photos.json has no ${id} table: run node scripts/site-pictures.mjs --tables`)
  return photo
}

const TABLES = '/demo/tables/'
/** From 900 px the table is a column up to 680 px tall: the wide crop covers it, so it is drawn at 680 × its aspect,
 * or wider once the column outgrows that (about 60 % of the screen). Below 900 px the 4:3 crop fills a 4:3 table edge to edge. */
const WIDE = '(min-width:900px)', TALLEST = 680
const srcSet = (files: readonly PhotoFile[]) => files.map((f) => `${TABLES}${f.file} ${f.width}w`).join(', ')

/** A hidden table's addresses wait in `data-*` until the island asks for it (play.tsx): browsers ignore
 * `loading="lazy"` when scripting is off, so a plain lazy picture would load all five tables without JavaScript. */
const urls = (first: boolean, srcSet: string) => (first ? { srcSet } : { 'data-srcset': srcSet })

/** A table's photo: the wide crop from 900 px, the 4:3 one below, AVIF first and WebP for the rest. The first table
 * loads at once with high priority; the others only when the island asks for them. */
function TablePhoto({ id, first }: { id: SceneId; first: boolean }) {
  const { phone, wide } = photoFor(id), fallback = phone.webp[0]
  if (!fallback) throw new Error(`photos.json has no WebP for the ${id} table`)
  const wideSizes = `(min-width:1800px) 60vw, ${Math.round(TALLEST * (wide.crop.width / wide.crop.height))}px`, src = `${TABLES}${fallback.file}`
  return <picture>
    <source type="image/avif" media={WIDE} sizes={wideSizes} {...urls(first, srcSet(wide.avif))} />
    <source type="image/webp" media={WIDE} sizes={wideSizes} {...urls(first, srcSet(wide.webp))} />
    <source type="image/avif" sizes="100vw" {...urls(first, srcSet(phone.avif))} />
    <img {...(first ? { src } : { 'data-src': src })} width={phone.crop.width} height={phone.crop.height} alt=""
      loading={first ? 'eager' : 'lazy'} fetchPriority={first ? 'high' : 'low'} decoding="async" />
  </picture>
}

/** Every table is on the page as its own layer; only the ones marked `data-on` show (site.css), and only the first
 * one's photo loads with the page. The motion island (play.tsx) fades the next one in over the current. Each layer also
 * holds the card's shadow in that photo's light, at the card's place: it fades with its photo, under the card. */
function Scenes({ label }: { label: string }) {
  return <div className="site-tbl-scene" role="img" aria-label={label}>
    {SCENES.map((scene, i) => <div key={scene.id} data-scene={scene.id} data-on={i === 0 ? '' : undefined} style={lightVars(scene.light) as CSSProperties}>
      <TablePhoto id={scene.id} first={i === 0} />
      <i className="site-tbl-shade" />
    </div>)}
  </div>
}

/** The tint each table's light gives the paper, one layer per table on the card. play.tsx crossfades them with the
 * photos; the first one is on without JavaScript and under reduced motion, as its table is. */
const Lights = () => <>{SCENES.map((scene, i) => <i key={scene.id} data-light={scene.id} data-on={i === 0 ? '' : undefined} style={lightVars(scene.light) as CSSProperties} />)}</>

/** Each line ends in a space: SVG drops it from the drawing, but text read from the DOM keeps the lines apart, so the
 * last word of one line and the first of the next never run together as one word (WCAG 2.5.3 matches by words). */
const spaced = (items: readonly Measured[]): Measured[] => items.map((i) => i.is === 'text' ? { ...i, text: `${i.text} ` } : i)

type QrItem = Extract<CardItem, { is: 'qr' }>

/** The code as its own layer over the card at the printed place, so site.css can give each module whole pixels: inside
 * the card's scaled drawing a module would land on 2.4 px or so, which some readers fail on. */
function QrLayer({ item, qr }: { item: QrItem; qr: QrPath }) {
  const share = (v: number) => String(v / CARD_W)
  const place = { '--qr-n': String(qr.size), '--qr-x': share(item.x), '--qr-y': share(item.y), '--qr-s': share(item.s) } as CSSProperties
  return <svg className="site-tbl-qr" style={place} viewBox={`0 0 ${qr.size} ${qr.size}`} shapeRendering="crispEdges" aria-hidden><path d={qr.d} stroke={item.fill} /></svg>
}

/** The real `table` card, with a working code: the demo album when there is one, otherwise this page. As a link, its
 * name is the card's own words followed by where it leads, so what a voice user reads aloud is part of the name. */
async function Card({ t, f }: { t: T; f: Facts }) {
  const card = cardFor(f.locale), qr = await qrPath(f.demo ? `${site()}/a/${f.demo}` : `${site()}/${f.locale}`)
  const code = card.items.find((i): i is QrItem => i.is === 'qr')
  if (!code) throw new Error(`card-layout.json has no code on the ${f.locale} card: run node apps/api/scripts/hero-card.mjs`)
  const picture = <>
    <CardSvg items={spaced(card.items)} aria-hidden className="site-tbl-paper" textLength={(n) => card.items[n]?.w} qr={() => null} />
    <Lights />
    <QrLayer item={code} qr={qr} />
  </>
  if (!f.demo) return <div className="site-tbl-card">{picture}</div>
  const words = card.items.flatMap((i) => i.is === 'text' ? [i.text] : []).join(' ')
  return <a className="site-tbl-card" href={`/a/${f.demo}`} aria-label={`${words} — ${t('hero.openDemo')}`}>{picture}</a>
}

/** The hero's table: a photo per event with the card fixed in its exact centre, and a row under it for the
 * event's name, where the motion island adds its buttons. Nothing is written over the table. */
export function HeroTable({ t, f }: { t: T; f: Facts }) {
  return <div className="site-tbl-wrap">
    <div className="site-tbl">
      <Scenes label={t('hero.sceneAlt')} />
      <Card t={t} f={f} />
    </div>
    <div className="site-tbl-bar">
      <TablePlay names={SCENES.map((scene) => t(EVENT[scene.id]))} labels={{ group: t('hero.tablesLabel'), pause: t('hero.pause'), play: t('hero.play') }} />
    </div>
    {f.demo && <p className="site-tbl-hint mute t-s">{t('hero.scanHint')}</p>}
  </div>
}
