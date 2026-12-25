import { Pic, THUMB } from '@/lib/pic'
import type { T } from './facts'

/** Synthetic photos (design/synthetic-photos, cropped by `scripts/site-pictures.mjs --thumbs`). `match` marks the
 * same person as the selfie; the others have nobody like her. Mixed so every row and column holds both. */
const TILES: readonly { name: string; match: boolean }[] = [
  { name: 'found-1', match: true }, { name: 'candles', match: false }, { name: 'found-2', match: true }, { name: 'glasses', match: false },
  { name: 'table-detail', match: false }, { name: 'found-3', match: true }, { name: 'found-4', match: true }, { name: 'phone-table', match: false },
  { name: 'field', match: false }, { name: 'found-5', match: true }, { name: 'table', match: false }, { name: 'found-7', match: true },
]

/** 3 columns on phones, 4 from 768 px; inside the 6fr column from 900 px. */
const TILE_SIZES = '(min-width: 1440px) 170px, (min-width: 900px) 12vw, (min-width: 768px) 25vw, 33vw'

/** The product's drawn tick (the upload cell's `.ok`), so a found photo reads as "yours", not as a focused one. */
const Tick = () => <svg className="ld-find-tick" viewBox="0 0 24 24" aria-hidden>
  <circle cx="12" cy="12" r="12" /><path d="M7 12.5l3.2 3.2L17 8.8" pathLength={1} />
</svg>

/** Moment M2: scrolling through the section narrows the grid to the photos with the selfie's face (site.css
 * `.ld-find`). Without scroll timelines or with reduced motion it shows the narrowed grid at once. */
export function FacesGrid({ t }: { t: T }) {
  return <figure className="ld-find">
    <figcaption className="ld-find-cap">
      <span className="ld-find-selfie"><Pic n="thumbs/selfie-a" kind={THUMB} sizes="72px" /></span>
      <span className="t-l">{t('faces.gridCaption')}</span>
    </figcaption>
    <div className="ld-find-grid" role="img" aria-label={t('faces.gridAlt')}>
      {TILES.map(({ name, match }) => <span key={name} className="ld-find-tile" data-match={match || undefined}>
        <Pic n={`thumbs/${name}`} kind={THUMB} sizes={TILE_SIZES} />
        {match && <Tick />}
      </span>)}
    </div>
  </figure>
}
