// The Sentry quota is shared by every project of the organization: a long outage must not use it up.
export const SAME_PER_HOUR = 5, PER_HOUR = 30, PER_DAY = 50
const HOUR = 3_600_000, DAY = 24 * HOUR

type Frame = { function?: string; filename?: string; lineno?: number; in_app?: boolean }
type Scrubbed = { exception?: { values?: { type?: string; stacktrace?: { frames?: Frame[] } }[] }; tags?: Record<string, unknown> }

/** Error type and place in our code, read from the scrubbed event; never the message, which varies with ids. */
export const reportKey = (event: Scrubbed) => {
  const values = event.exception?.values ?? [], top = values.at(-1), frames = top?.stacktrace?.frames ?? []
  // Sentry lists frames from the outermost call in.
  const own = frames.findLast((f) => f.in_app !== false && f.filename !== undefined && f.filename !== '[other]'), f = own ?? frames.at(-1)
  const place = f ? `${f.function ?? ''}@${f.filename ?? ''}:${f.lineno ?? ''}` : ''
  const tags = own ? '' : ['route', 'queue', 'job'].map((k) => String(event.tags?.[k] ?? '')).join('|')
  return `${top?.type ?? ''}|${place}|${tags}`
}

/** Fixed hourly and daily windows on a monotonic clock. Only events let through are counted, so at most PER_HOUR keys are kept. */
export const reportLimit = (now: () => number = () => performance.now()) => {
  let hourStart = -Infinity, dayStart = -Infinity, hour = 0, day = 0
  const same = new Map<string, number>()
  const limit = <E extends Scrubbed>(event: E | null): E | null => {
    if (!event) return null
    try {
      const t = now()
      if (t - dayStart >= DAY) { dayStart = t; day = 0 }
      if (t - hourStart >= HOUR) { hourStart = t; hour = 0; same.clear() }
      const key = reportKey(event), n = same.get(key) ?? 0
      if (n >= SAME_PER_HOUR || hour >= PER_HOUR || day >= PER_DAY) return null
      same.set(key, n + 1); hour++; day++
      return event
    } catch {
      return null
    }
  }
  return Object.assign(limit, { size: () => same.size })
}
