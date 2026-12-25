import type { CardItem } from '@app/shared/dist/card'
import type { Locale } from '@app/shared/dist/constants'
import { site } from '@/lib/seo'
import { CardSvg } from '@/ui/card-svg'
import type { Facts, T } from '../facts'
import layouts from './card-layout.json'
import { TablePlay } from './play'
import { qrPath } from './qr'
import { SCENES, VIEW, type Item, type SceneId } from './scenes'
import { SHADES, shadeAt, ShadeSymbols } from './shades'
import { TableTop } from './surfaces'
import { DiningSymbols } from './symbols-dining'
import { PartySymbols } from './symbols-party'

/** One language's card from `apps/api/scripts/hero-card.mjs`: the journal layout with each text's measured width. */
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

const place = ({ x, y, r, s }: Item) => [`translate(${x} ${y})`, r ? `rotate(${r})` : '', s ? `scale(${s})` : ''].filter(Boolean).join(' ')

/** An object and, under it, its contact shade. Each shade is drawn just before its own object, so it falls on whatever
 * lies beneath (a plate's shade on its napkin) and never over the objects laid after it. */
const Placed = ({ item }: { item: Item }) => <>
  {SHADES[item.o] && <use href={`#t-${item.o}-shade`} transform={place(shadeAt(item))} />}
  <use href={`#t-${item.o}`} transform={place(item)} />
</>

/** Every scene is on the page as its own layer; only the ones marked `data-on` show (site.css). The motion island
 * (play.tsx) lays the next one over the current with a wipe, so each scene is an HTML-level box `clip-path` can cut.
 * The symbols sit in one sizeless SVG of their own, which stays rendered so every layer can `<use>` them. */
function Scenes({ label }: { label: string }) {
  return <div className="site-tbl-scene" role="img" aria-label={label}>
    <svg className="site-tbl-defs" aria-hidden width={0} height={0}><defs><DiningSymbols /><PartySymbols /><ShadeSymbols /></defs></svg>
    {SCENES.map((scene, i) => <svg key={scene.id} data-scene={scene.id} data-on={i === 0 ? '' : undefined} viewBox={`0 0 ${VIEW.w} ${VIEW.h}`} preserveAspectRatio="xMidYMid slice" aria-hidden>
      <TableTop kind={scene.surface} />
      <g data-items>{scene.items.map((item) => <Placed key={`${item.o}-${item.x}-${item.y}`} item={item} />)}</g>
    </svg>)}
  </div>
}

/** Each line ends in a space: SVG drops it from the drawing, but text read from the DOM keeps the lines apart, so the
 * last word of one line and the first of the next never run together as one word (WCAG 2.5.3 matches by words). */
const spaced = (items: readonly Measured[]): Measured[] => items.map((i) => i.is === 'text' ? { ...i, text: `${i.text} ` } : i)

/** The real journal card, with a working code: the demo album when there is one, otherwise this page. As a link, its
 * name is the card's own words followed by where it leads, so what a voice user reads aloud is part of the name. */
async function Card({ t, f }: { t: T; f: Facts }) {
  const card = cardFor(f.locale), qr = await qrPath(f.demo ? `${site()}/a/${f.demo}` : `${site()}/${f.locale}`)
  const picture = <CardSvg items={spaced(card.items)} aria-hidden className="site-tbl-paper"
    textLength={(n) => card.items[n]?.w}
    qr={(i) => <svg x={i.x} y={i.y} width={i.s} height={i.s} viewBox={`0 0 ${qr.size} ${qr.size}`} shapeRendering="crispEdges"><path d={qr.d} stroke={i.fill} /></svg>} />
  if (!f.demo) return <div className="site-tbl-card">{picture}</div>
  const words = card.items.flatMap((i) => i.is === 'text' ? [i.text] : []).join(' ')
  return <a className="site-tbl-card" href={`/a/${f.demo}`} aria-label={`${words} — ${t('hero.openDemo')}`}>{picture}</a>
}

/** The hero's table: a scene drawn by the server with the card fixed in its exact centre, and a row under it for the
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
