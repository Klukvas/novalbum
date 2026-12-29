import { scrubEvent } from '@app/shared/dist/report'

/** Visitors' networks and tabs left open across a release, not faults of the site. */
const IGNORED = /Failed to fetch|Load failed|NetworkError|AbortError|aborted|ResizeObserver loop|ChunkLoadError|Loading (CSS )?chunk|dynamically imported module/i
const MAX = 5
let sent = 0, sdk: Promise<typeof import('@sentry/browser') | null> | null = null

/** The SDK is downloaded on the first error only, so a visit without one never contacts Sentry. */
export function report(dsn: string | null, err: unknown, kind: string) {
  if (!dsn || !(err instanceof Error) || IGNORED.test(`${err.name} ${err.message}`) || sent >= MAX) return
  sent++
  sdk ??= import('@sentry/browser').then((s) => {
    s.init({
      dsn, defaultIntegrations: false, integrations: [s.linkedErrorsIntegration(), s.dedupeIntegration()],
      tracePropagationTargets: [], maxBreadcrumbs: 0, sendClientReports: false, sendDefaultPii: false,
      beforeSend: (e) => scrubEvent(e) as typeof e, beforeSendTransaction: () => null,
    })
    return s
  }).catch(() => null)
  const digest = (err as { digest?: unknown }).digest
  void sdk.then((s) => s?.captureException(err, { tags: { kind, ...(typeof digest === 'string' && { digest }) } })).catch(() => undefined)
}
