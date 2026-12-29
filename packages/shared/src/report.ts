/** Error reports: Sentry receives an event rebuilt from an allow-list, never the one the SDK assembled. */

const DSN = /^https:\/\/[0-9a-f]{32}@o\d+\.ingest(\.[a-z]{2})?\.sentry\.io\/\d+$/
/** A fake ingest server for the local proof of what leaves. */
const LOCAL_DSN = /^http:\/\/[0-9a-f]{32}@(127\.0\.0\.1|localhost):\d{2,5}\/\d+$/
/** Any other shape counts as empty: an SDK given a malformed DSN prints it whole. */
export const sentryDsn = (v: string | null | undefined): string | null => (v && (DSN.test(v) || LOCAL_DSN.test(v)) ? v : null)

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
/** Frames keep a place in our code: the part after the application root, or a script of the site. */
const fileName = (v: unknown, root?: string) => {
  if (typeof v !== 'string') return undefined
  let path = root && v.startsWith(`${root}/`) ? v.slice(root.length + 1) : undefined
  if (path === undefined) {
    try { path = new URL(v).pathname } catch { path = v }
    if (!path.startsWith('/_next/')) return '[other]'
  }
  return /^[\w@.+/[\]()-]{1,300}$/.test(path) ? path : '[other]'
}
const frame = (f: Obj, root?: string) => ({
  filename: fileName(f.filename, root), function: str(f.function, /^[\w$.<> ()[\]-]{1,200}$/),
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
  const tags = Object.fromEntries(TAGS.map((k) => [k, tagValue(obj(e.tags)[k])]).filter(([, v]) => v !== undefined))
  const ctx = Object.fromEntries((['os', 'runtime', 'browser'] as const).map((k) => [k, context(contexts[k])]).filter(([, v]) => v))
  return {
    event_id: str(e.event_id, /^[0-9a-f]{32}$/), timestamp: num(e.timestamp), platform: str(e.platform, /^[a-z]{1,20}$/),
    level: str(e.level, /^(fatal|error|warning|info|debug)$/), environment: str(e.environment, /^[\w-]{1,40}$/),
    server_name: str(e.server_name, /^[a-z-]{1,20}$/),
    sdk: sdk.name ? { name: str(sdk.name, /^[\w.-]{1,60}$/), version: str(sdk.version, /^[\w.+-]{1,40}$/) } : undefined,
    exception: Array.isArray(values) ? { values: values.map((v) => exception(obj(v), opts.root)) } : undefined,
    message: typeof e.message === 'string' ? scrubText(e.message) : undefined,
    tags: Object.keys(tags).length ? tags : undefined,
    contexts: Object.keys(ctx).length ? ctx : undefined,
  }
}
