import type { Instrumentation } from 'next'
import { errorRef, refFromDigest } from '@app/shared'

/**
 * One line per unexpected error of the web server: its number, type and route pattern, never the message or the address.
 * A crash while rendering has a digest, and the page derives the same number from it (src/ui/crash.tsx).
 */
/** Next reports one crash once per render pass of the same request: the same digest within this window is one line. */
const SAME_MS = 2000
const recent = new Map<string, number>()
export const onRequestError: Instrumentation.onRequestError = (err, _request, context) => {
  const digest = (err as { digest?: unknown })?.digest, name = err instanceof Error ? err.name : '', now = Date.now()
  if (typeof digest === 'string') {
    if (now - (recent.get(digest) ?? -Infinity) < SAME_MS) return
    if (recent.size >= 200) recent.clear()
    recent.set(digest, now)
  }
  console.error(JSON.stringify({
    level: 50, time: now, service: 'web', msg: 'unexpected error', ref: typeof digest === 'string' ? refFromDigest(digest) : errorRef(),
    type: /^[A-Za-z_$][\w$.]{0,99}$/.test(name) ? name : 'Error', route: /^\/[\w/[\]().@-]{0,200}$/.test(context.routePath) ? context.routePath : undefined, kind: context.routeType,
  }))
}
