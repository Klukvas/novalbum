/** Longest preview edge per size, see SIZES in the worker. */
export type Size = 't' | 'm' | 'g' | 'l'
const EDGE = { t: 480, m: 720, g: 1080, l: 2400 } as const
export const imageUrl = (media: string, k: string, size: Size, ext: 'webp' | 'jpg' = 'webp') => `${media}/${k}/${size}.${ext}`
const ORDER: Size[] = ['t', 'm', 'g', 'l']
/** `m` joins every set that has `g`; it exists as WebP only. */
export const srcSet = (media: string, k: string, r: number, sizes: Size[]) => ORDER.filter((s) => sizes.includes(s) || (s === 'm' && sizes.includes('g'))).map((s) => `${imageUrl(media, k, s)} ${Math.round(r >= 1 ? EDGE[s] : EDGE[s] * r)}w`).join(', ')
