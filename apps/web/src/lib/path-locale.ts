/**
 * The request path reaches the not-found pages through the `x-path` header set by the proxy. It is only a hint: anything
 * that does not look right falls back to the visitor's detected language. Pure, so plain `node --test` can run it.
 */

/** Album, live wall and download pages: their 404 speaks to album guests, not to site visitors. */
const ALBUM_PREFIXES = ['/a/', '/live/', '/download/']

export const isAlbumPath = (path: string | null | undefined): boolean => !!path && ALBUM_PREFIXES.some((p) => path.startsWith(p))

/** The locale named by the first path segment, or null when it names none. */
export function pathLocale<L extends string>(path: string | null | undefined, locales: readonly L[]): L | null {
  const first = path?.startsWith('/') ? path.split('/')[1] : undefined
  return locales.find((l) => l === first) ?? null
}

/** Next hands `[locale]` over decoded, while the path keeps its escapes. A broken escape matches nothing. */
function decodedSegment(path: string): string | null {
  try {
    return decodeURIComponent(path.split('/')[1] ?? '')
  } catch {
    return null
  }
}

/**
 * Where a locale-less address goes: the same path under `locale`, so its own 404 answers in the right language.
 * `segment` is the first segment Next matched as `[locale]`; the header is used only when it agrees with it.
 */
export function localeRedirect(path: string | null | undefined, segment: string, locale: string): string {
  const fits = !!path && /^\/[^/\\]/.test(path) && !/[\s\\]/.test(path) && decodedSegment(path) === segment
  return `/${locale}${fits ? path : `/${encodeURIComponent(segment)}`}`
}
