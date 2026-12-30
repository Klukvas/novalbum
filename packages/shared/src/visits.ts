/** Visit counting with Metrilark: switched off unless the gate opens, and then only on public pages of the main host. */
import { LOCALES } from './constants'

/** The integrity hash pins the vendor's file: a changed file is blocked by the browser, which only stops counting. */
export const METRILARK = {
  origin: 'https://in.metrilark.com',
  src: 'https://in.metrilark.com/js/v0.2.1/script.js',
  integrity: 'sha384-wPzAEGFzqxyC574UQ/m0XgWvsNsFYADMLzr0nHD6xdBLpXp+QgRVDqp6kemTGf4g',
  endpoint: 'https://in.metrilark.com/v1/events',
} as const

/** The shape script.js v0.2.1 accepts (it lowercases the key first); any other value counts as empty. */
const KEY = /^mlk_(prod|stg)_pk_[0-9a-hjkmnp-tv-z]{33}$/i
export const metrilarkKey = (v: string | null | undefined): string | null => (v && KEY.test(v) ? v : null)

const SLUG = '[a-z0-9-]{1,80}'
const PAGE = new RegExp(`^/(?:${LOCALES.join('|')})(?:/blog(?:/${SLUG})?|/for/${SLUG}|/privacy|/terms|/dpa)?$`)
/** A public page whose address holds no secret. The script reports `ref`, so an address with a referral code is not counted. */
export const countedPage = (pathname: string, search = '') => PAGE.test(pathname) && !new URLSearchParams(search).has('ref')

/** The switch follows the text: every privacy policy must name the service. */
export const policiesNameMetrilark = (texts: readonly string[]) =>
  texts.length === LOCALES.length && texts.every((t) => /\bMetrilark\b/.test(t))

export interface VisitsInput {
  key: string | undefined
  legalPublished: string | undefined
  /** Read only once the key and LEGAL_PUBLISHED pass. */
  policies: () => readonly string[]
  appUrl: string | undefined
  pathname: string
  search: string
  header: (name: string) => string | null
}
export interface VisitsDecision {
  /** For the layout: the key on the main host when the visitor sends neither DNT nor GPC. The client still checks the page. */
  key: string | null
  /** For the CSP: only a page load of a counted page, never an RSC fetch or a prefetch. */
  csp: boolean
}
const host = (url: string | undefined) => { try { return url ? new URL(url).host.toLowerCase() : null } catch { return null } }
// Next hides its RSC headers from the proxy, so Sec-Fetch-Dest and Next-Url (sent only by the router's fetches) carry the decision there.
const isDocument = (h: VisitsInput['header']) =>
  !['rsc', 'next-router-prefetch', 'next-router-segment-prefetch', 'next-router-state-tree', 'next-url'].some((n) => h(n) !== null) &&
  !/prefetch|prerender/i.test(`${h('sec-purpose') ?? ''} ${h('purpose') ?? ''}`) && [null, 'document'].includes(h('sec-fetch-dest'))

export function visitsFor(r: VisitsInput): VisitsDecision {
  const off = { key: null, csp: false }
  const key = metrilarkKey(r.key)
  if (!key || r.legalPublished !== 'true' || !policiesNameMetrilark(r.policies())) return off
  const main = host(r.appUrl)
  if (!main || r.header('host')?.toLowerCase() !== main || r.header('dnt') === '1' || r.header('sec-gpc') === '1') return off
  return { key, csp: isDocument(r.header) && countedPage(r.pathname, r.search) }
}

/** The vendor's host joins script-src and connect-src; every other directive stays as it was. */
export const cspWithVisits = (csp: string, v: VisitsDecision) =>
  v.csp ? csp.replace(/(^|; )((?:script|connect)-src [^;]*)/g, `$1$2 ${METRILARK.origin}`) : csp

/** The cookie bar says visits are counted only while the gate is open for this visitor. The text has its own key,
 * so whoever closed the bar before counting started reads the new text once. */
export const cookieNote = (counting: boolean) =>
  counting ? ({ key: 'cookie-note-visits', text: 'cookies.visits' } as const) : ({ key: 'cookie-note', text: 'cookies.text' } as const)

/** Do Not Track or Global Privacy Control as the browser reports them; older browsers keep DNT on `window`. */
export const optedOut = (nav: { doNotTrack?: string | null; globalPrivacyControl?: unknown }, windowDoNotTrack?: unknown) =>
  nav.doNotTrack === '1' || windowDoNotTrack === '1' || nav.globalPrivacyControl === true
