/** Error reports: Sentry receives an event rebuilt from an allow-list, never the one the SDK assembled. */

const DSN = /^https:\/\/[0-9a-f]{32}@o\d+\.ingest(\.[a-z]{2})?\.sentry\.io\/\d+$/
/** A fake ingest server for the local proof of what leaves. */
const LOCAL_DSN = /^http:\/\/[0-9a-f]{32}@(127\.0\.0\.1|localhost):\d{2,5}\/\d+$/
/** Any other shape counts as empty: an SDK given a malformed DSN prints it whole. */
export const sentryDsn = (v: string | null | undefined): string | null => (v && (DSN.test(v) || LOCAL_DSN.test(v)) ? v : null)

/** Characters of an error number: no 0, O, 1, I or L, so it can be read aloud and typed back. */
export const REF_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'
export const REF = /^[2-9A-HJKMNP-Z]{8}$/
/** Random number of one unexpected error. It carries no meaning and no data. */
export function errorRef(): string {
  const out: string[] = [], n = REF_ALPHABET.length, top = 256 - (256 % n)
  while (out.length < 8) {
    for (const b of crypto.getRandomValues(new Uint8Array(16))) if (b < top && out.length < 8) out.push(REF_ALPHABET[b % n]!)
  }
  return out.join('')
}
/** The number of a crash while rendering on the server: the web server and the page derive it from the same Next.js digest. */
export function refFromDigest(digest: string): string {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57
  for (let i = 0; i < digest.length; i++) { const c = digest.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677) }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  let v = 4294967296 * (2097151 & h2) + (h1 >>> 0), out = ''
  for (let i = 0; i < 8; i++) { out += REF_ALPHABET[v % REF_ALPHABET.length]; v = Math.floor(v / REF_ALPHABET.length) }
  return out
}
/** The image tag that runs: the first 12 characters of the commit. Any other value counts as none. */
export const RELEASE = /^[0-9a-f]{12}$/
export const releaseTag = (v: string | null | undefined): string | undefined => (v && RELEASE.test(v) ? v : undefined)

const ID_RUN = /[A-Za-z0-9_-]{12,}/g
/** Album tokens and keys are 12 to 32 random characters; words rarely mix in a digit or a capital after a small letter. */
const idLike = (s: string) => /\d|[a-z][A-Z]/.test(s)
const MASKS: [RegExp, string | ((m: string) => string)][] = [
  // Prisma quotes the call and its arguments after this word.
  [/(invocation)[\s\S]*/, '$1'],
  [/[\w.+-]{1,64}@[\w-]{1,63}(?:\.[\w-]{1,63})+/g, '[email]'],
  [/\b[a-z][a-z0-9+.-]{0,20}:\/\/[^\s"'`<>]*/gi, '[url]'],
  [/(?<![A-Za-z0-9])'[^'\n]{0,500}'|"[^"\n]{0,500}"|`[^`\n]{0,500}`|«[^»\n]{0,500}»|„[^“”\n]{0,500}[“”]/g, '[value]'],
  [/\b[A-Za-z]:\\[^\s"'`<>]+/g, '[path]'],
  [/(?<![\w\]/.:-])\/[^\s"'`<>()]+/g, (m) => (/^\/(a|live|s|download|unsubscribe|api)(\/|$)|^\/[^/]+\//.test(m) ? '[path]' : m)],
  [/(?<![\w/.-])(?:a|p|logos|preflight)\/[^\s"'`<>()]*/g, '[key]'],
  [/\b[gp]_[\w-]+(?:=[^;\s]*)?|\bsid=[^;\s]*/g, '[cookie]'],
  [/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '[ip]'],
  [/(?<![\w:])(?:(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}|(?:[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){0,6})?::(?:[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){0,6})?)(?![\w:])/gi, '[ip]'],
  [ID_RUN, (m) => (idLike(m) ? '[id]' : m)],
]
/** Free text of an error, masked first and only then cut. */
export function scrubText(text: string): string {
  let s = text
  for (const [re, to] of MASKS) s = typeof to === 'string' ? s.replace(re, to) : s.replace(re, to)
  return s.slice(0, 500)
}

/**
 * True when a stack frame of `err` is a script of `origin` under /_next/: V8 `at f (url:1:2)`, Firefox and Safari `f@url:1:2`.
 * V8 puts the message at the head of the stack, so that part is cut off first: an address quoted in a message is not a frame.
 */
export function fromOwnScript(err: unknown, origin: string): boolean {
  if (!(err instanceof Error) || typeof err.stack !== 'string') return false
  const at = err.message ? err.stack.indexOf(err.message) : -1
  const stack = at >= 0 ? err.stack.slice(at + err.message.length) : err.stack
  const site = origin.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
  const frame = new RegExp(`^(?:\\s*at (?:.*? \\()?|[^\\s@]*(?: code)?@)${site}/_next/[^\\s()]+:\\d+:\\d+\\)?$`)
  return stack.split('\n').some((line) => frame.test(line.trimEnd()))
}

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {})
const str = (v: unknown, re: RegExp) => (typeof v === 'string' && re.test(v) ? v : undefined)
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
const IDENT = /^[A-Za-z_$][\w$.]{0,99}$/
const SHORT = /^[\w .()+-]{1,60}$/
const TAGS = ['route', 'method', 'queue', 'job', 'kind', 'digest']
const tagValue = (v: unknown) => {
  const s = str(v, /^[\w:/.[\]{}*-]{1,120}$/)
  return s && !/\d{1,3}(\.\d{1,3}){3}/.test(s) && !(s.match(ID_RUN) ?? []).some(idLike) ? s : undefined
}
/** Frames keep a place in our code: the part after the application root, or a file of the site's build. */
const fileName = (v: unknown, root?: string) => {
  if (typeof v !== 'string') return undefined
  let path = root && v.startsWith(`${root}/`) ? v.slice(root.length + 1) : undefined
  if (path === undefined) {
    try { path = new URL(v).pathname } catch { path = v }
    // Scripts and styles of the build only: other /_next/ addresses (images, data) may carry a page or an album in the path.
    if (!path.startsWith('/_next/static/')) return '[other]'
  }
  return /^[\w@.+/[\]()-]{1,300}$/.test(path) ? path : '[other]'
}
/**
 * A script of the site gets `abs_path` so Sentry can apply its map: a URL whose path names the upload `~/_next/static/...`
 * (scripts/upload-sourcemaps.sh, same release). It is made from the scrubbed file name alone, so the host, the page and any query stay out.
 */
const OWN_SCRIPT = /^\/_next\/static\/[\w@.+/[\]()-]+\.js$/
const absPath = (filename: string | undefined) => (filename && OWN_SCRIPT.test(filename) ? `app://${filename}` : undefined)
const frame = (f: Obj, root?: string, filename = fileName(f.filename, root)) => ({
  filename, abs_path: absPath(filename), function: str(f.function, /^[\w$.<> ()[\]-]{1,200}$/),
  lineno: num(f.lineno), colno: num(f.colno), in_app: typeof f.in_app === 'boolean' ? f.in_app : undefined,
})
const exception = (e: Obj, root?: string) => {
  const m = obj(e.mechanism), frames = obj(e.stacktrace).frames
  return {
    type: typeof e.type === 'string' ? (IDENT.test(e.type) ? e.type : 'Error') : undefined,
    value: typeof e.value === 'string' ? scrubText(e.value) : undefined,
    mechanism: e.mechanism ? { type: str(m.type, IDENT), handled: typeof m.handled === 'boolean' ? m.handled : undefined } : undefined,
    stacktrace: Array.isArray(frames) ? { frames: frames.map((f) => frame(obj(f), root)) } : undefined,
  }
}
const context = (v: unknown) => {
  const c = obj(v), name = str(c.name, SHORT)
  return name ? { name, version: str(c.version, SHORT) } : undefined
}

export interface ScrubOptions {
  /** Absolute directory of the application on a server; frame file names outside it become `[other]`. */
  root?: string
}
/** Builds a new event from the fields listed here; nothing else of the input survives. */
export function scrubEvent(event: unknown, opts: ScrubOptions = {}) {
  const e = obj(event), sdk = obj(e.sdk), contexts = obj(e.contexts), values = obj(e.exception).values
  const tags = Object.fromEntries([...TAGS.map((k) => [k, tagValue(obj(e.tags)[k])]), ['ref', str(obj(e.tags).ref, REF)]].filter(([, v]) => v !== undefined))
  const ctx = Object.fromEntries((['os', 'runtime', 'browser'] as const).map((k) => [k, context(contexts[k])]).filter(([, v]) => v))
  return {
    event_id: str(e.event_id, /^[0-9a-f]{32}$/), timestamp: num(e.timestamp), platform: str(e.platform, /^[a-z]{1,20}$/),
    level: str(e.level, /^(fatal|error|warning|info|debug)$/), environment: str(e.environment, /^[\w-]{1,40}$/),
    server_name: str(e.server_name, /^[a-z-]{1,20}$/), release: str(e.release, RELEASE),
    sdk: sdk.name ? { name: str(sdk.name, /^[\w.-]{1,60}$/), version: str(sdk.version, /^[\w.+-]{1,40}$/) } : undefined,
    exception: Array.isArray(values) ? { values: values.map((v) => exception(obj(v), opts.root)) } : undefined,
    message: typeof e.message === 'string' ? scrubText(e.message) : undefined,
    tags: Object.keys(tags).length ? tags : undefined,
    contexts: Object.keys(ctx).length ? ctx : undefined,
  }
}
