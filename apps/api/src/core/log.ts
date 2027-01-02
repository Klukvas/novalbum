import { basename, resolve } from 'node:path'
import pino from 'pino'
import * as Sentry from '@sentry/node'
import { errorRef, scrubEvent } from '@app/shared'
import { env } from './env'
import { reportLimit } from './report-limit'

export const log = pino({
  level: env.NODE_ENV === 'test' ? 'silent' : env.LOG_LEVEL,
  redact: ['req.headers.cookie', 'req.headers.authorization', 'res.headers["set-cookie"]', '*.password', '*.email'],
})
/** This file runs from `<app>/dist/core` (in the image `<app>` is /app) or, in tests, `<app>/src/core`. */
export const appRoot = (dir: string) => resolve(dir, '../..')
const root = appRoot(__dirname), entry = basename(process.argv[1] ?? '', '.js'), limit = reportLimit()
// Errors only: no request data, breadcrumbs, sessions or traces. The SDK reads SENTRY_* variables for any option left out.
if (env.SENTRY_DSN) Sentry.init({
  dsn: env.SENTRY_DSN, environment: env.NODE_ENV, release: env.APP_RELEASE, serverName: ['main', 'worker'].includes(entry) ? entry : 'other',
  defaultIntegrations: false, integrations: [Sentry.linkedErrorsIntegration(), Sentry.onUncaughtExceptionIntegration()],
  registerEsmLoaderHooks: false, tracePropagationTargets: [], maxBreadcrumbs: 0, sendClientReports: false, sendDefaultPii: false, spotlight: false, debug: false,
  beforeSend: (e) => limit(scrubEvent(e, { root }) as Sentry.ErrorEvent), beforeSendTransaction: () => null,
})
/**
 * `path` is the route pattern (`req.route.path`), never the address itself.
 * Returns the error number, which the log line, the Sentry tag `ref` and the answer share.
 */
export const capture = (err: unknown, extra: { path?: string; method?: string; queue?: string; job?: string; id?: string } = {}) => {
  const ref = errorRef()
  log.error({ err, ...extra, ref }, 'unexpected error')
  if (!env.SENTRY_DSN) return ref
  const { path: route, method, queue, job } = extra
  Sentry.captureException(err, { tags: Object.fromEntries(Object.entries({ route, method, queue, job, ref }).filter(([, v]) => typeof v === 'string')) })
  return ref
}
