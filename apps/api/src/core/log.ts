import pino from 'pino'
import * as Sentry from '@sentry/node'
import { env } from './env'

export const log = pino({
  level: env.NODE_ENV === 'test' ? 'silent' : env.LOG_LEVEL,
  redact: ['req.headers.cookie', 'req.headers.authorization', 'res.headers["set-cookie"]', '*.password', '*.email'],
})
if (env.SENTRY_DSN) Sentry.init({ dsn: env.SENTRY_DSN, environment: env.NODE_ENV, sendDefaultPii: false, tracesSampleRate: 0.05 })
export const capture = (err: unknown, extra: Record<string, unknown> = {}) => {
  log.error({ err, ...extra }, 'unexpected error')
  if (env.SENTRY_DSN) Sentry.captureException(err, { extra })
}
