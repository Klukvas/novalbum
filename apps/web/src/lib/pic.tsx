/** Which files exist for one picture under public/demo, and its intrinsic size. */
export interface PicKind { avif: readonly number[]; webp: readonly number[]; width: number; height: number; fallback: (path: string) => string }
/** Site photos: 1216×832 crops, with a JPEG for browsers that know neither format. */
export const PHOTO: PicKind = { avif: [640, 960, 1200], webp: [640, 1200], width: 1216, height: 832, fallback: (path) => `/demo/${path}.jpg` }
/** Product screens, captured at 390×780 CSS pixels with DPR 2 (`e2e/site-screens.mjs`). */
export const SCREEN: PicKind = { avif: [390, 780], webp: [780], width: 390, height: 780, fallback: (path) => `/demo/${path}-780.webp` }
/** Square tiles of the face grid (`node scripts/site-pictures.mjs --thumbs`), under /demo/thumbs. */
export const THUMB: PicKind = { avif: [240, 480], webp: [240], width: 480, height: 480, fallback: (path) => `/demo/${path}-240.webp` }

const set = (path: string, format: 'avif' | 'webp', widths: readonly number[]) => widths.map((w) => `/demo/${path}-${w}.${format} ${w}w`).join(', ')
/** AVIF first: it is a third of the weight on a phone. `path` is relative to /demo, e.g. `table` or `screens/uk/album`. */
export const avif = (path: string, kind: PicKind = PHOTO) => set(path, 'avif', kind.avif)

/** The picture keeps `display: contents`, so the image stays the item its parent lays out. Its <source> is hidden
 * because, as a box of its own, it took a cell whenever the picture sat in a grid. */
export const Pic = ({ n, sizes, eager, className, alt = '', kind = PHOTO }: { n: string; sizes: string; eager?: boolean; className?: string; alt?: string; kind?: PicKind }) => <picture style={{ display: 'contents' }}>
  <source type="image/avif" srcSet={avif(n, kind)} sizes={sizes} style={{ display: 'none' }} />
  <img className={className} src={kind.fallback(n)} srcSet={set(n, 'webp', kind.webp)} sizes={sizes} alt={alt} width={kind.width} height={kind.height} loading={eager ? undefined : 'lazy'} fetchPriority={eager ? 'high' : undefined} />
</picture>
