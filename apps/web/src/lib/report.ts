import { errorRef, scrubEvent } from '@app/shared/dist/report.js'

/** Visitors' networks and tabs left open across a release, not faults of the site. */
const IGNORED = /Failed to fetch|Load failed|NetworkError|AbortError|aborted|ResizeObserver loop|ChunkLoadError|Loading (CSS )?chunk|dynamically imported module/i
const MAX = 5
let sent = 0, sdk: Promise<typeof import('@sentry/browser') | null> | null = null

export interface Reporting { sentry: string | null; release?: string | null }
/**
 * The SDK is downloaded on the first error only, so a visit without one never contacts Sentry.
 * Returns the error number sent as the tag `ref`, or null when nothing is sent: a page shows only a number that exists elsewhere.
 */
export function report(cfg: Reporting, err: unknown, kind: string, ref: string = errorRef()): string | null {
  const dsn = cfg.sentry
  if (!dsn || !(err instanceof Error) || IGNORED.test(`${err.name} ${err.message}`) || sent >= MAX) return null
  sent++
  const release = cfg.release ?? undefined
  sdk ??= import('@sentry/browser').then((s) => {
    s.init({
      dsn, release, defaultIntegrations: false, integrations: [s.linkedErrorsIntegration(), s.dedupeIntegration()],
      tracePropagationTargets: [], maxBreadcrumbs: 0, sendClientReports: false, sendDefaultPii: false,
      beforeSend: (e) => scrubEvent(e) as typeof e, beforeSendTransaction: () => null,
    })
    return s
  }).catch(() => null)
  const digest = (err as { digest?: unknown }).digest
  void sdk.then((s) => s?.captureException(err, { tags: { kind, ref, ...(typeof digest === 'string' && { digest }) } })).catch(() => undefined)
  return ref
}
