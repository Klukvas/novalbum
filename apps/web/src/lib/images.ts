/** Longest preview edge per size, see SIZES in the worker. */
export type Size = 't' | 'g' | 'l'
const EDGE = { t: 480, g: 1080, l: 2400 } as const
export const imageUrl = (media: string, k: string, size: Size, ext: 'webp' | 'jpg' = 'webp') => `${media}/${k}/${size}.${ext}`
export const srcSet = (media: string, k: string, r: number, sizes: Size[]) => sizes.map((s) => `${imageUrl(media, k, s)} ${Math.round(r >= 1 ? EDGE[s] : EDGE[s] * r)}w`).join(', ')
