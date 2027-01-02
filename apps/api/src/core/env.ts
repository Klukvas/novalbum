import { resolve } from 'node:path'
import { z } from 'zod'
import { releaseTag, sentryDsn } from '@app/shared'

const bool = z.enum(['true', 'false']).default('false').transform((v) => v === 'true')
const optional = z.string().optional().transform((v) => v || undefined)

const positiveInt = z.coerce.number().int().positive()
const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LEGAL_PUBLISHED: bool,
  LEGAL_DATE: optional,
  PORT: z.coerce.number().default(4000),
  WORKER_PORT: z.coerce.number().default(4001),
  DATABASE_URL: z.string().default('postgresql://app:app@127.0.0.1:5433/app'),
  REDIS_URL: z.string().default('redis://127.0.0.1:6380'),
  APP_URL: z.url().default('http://localhost:3000'),
  /** Public base of previews: the CDN domain in production. */
  MEDIA_URL: z.url().default('http://127.0.0.1:9000/media'),
  APP_SECRET: z.string().min(16).default('dev-only-secret-change-me'),
  /** Number of proxies in front of the API whose X-Forwarded-For is trusted. */
  TRUST_PROXY: z.coerce.number().default(1),

  S3_ENDPOINT: z.url().default('http://127.0.0.1:9000'),
  /** Endpoint that browsers can reach, used for presigned URLs. */
  S3_PUBLIC_ENDPOINT: z.url().default('http://127.0.0.1:9000'),
  S3_REGION: z.string().default('eu-central'),
  S3_ACCESS_KEY: z.string().default('localaccess'),
  S3_SECRET_KEY: z.string().default('localsecret123'),
  S3_PATH_STYLE: z.enum(['true', 'false']).default('true').transform((v) => v === 'true'),
  /** Separate storage for public previews and videos (Cloudflare R2 in production). Empty: same storage as originals. */
  MEDIA_S3_ENDPOINT: optional,
  MEDIA_S3_REGION: z.string().default('auto'),
  MEDIA_S3_ACCESS_KEY: z.string().default(''),
  MEDIA_S3_SECRET_KEY: z.string().default(''),
  S3_BUCKET_ORIGINALS: z.string().default('originals'),
  S3_BUCKET_MEDIA: z.string().default('media'),
  S3_BUCKET_ARCHIVE: z.string().default('archive'),

  MAIL_DRIVER: z.enum(['smtp', 'brevo']).default('smtp'),
  MAIL_FROM: z.string().default('no-reply@example.com'),
  SMTP_URL: z.string().default('smtp://127.0.0.1:1025'),
  BREVO_API_KEY: optional,

  BILLING_DRIVER: z.enum(['fake', 'creem']).default('fake'),
  CREEM_API_KEY: optional,
  CREEM_WEBHOOK_SECRET: z.string().default('whsec_local'),
  CREEM_LIVE: bool,
  /** JSON map {"start:month":"prod_..."} */
  CREEM_PRODUCTS: z.string().default('{}').transform((v, ctx) => {
    try { return JSON.parse(v) as unknown } catch { ctx.addIssue({ code: 'custom', message: 'invalid JSON' }); return z.NEVER }
  }).pipe(z.record(z.string(), z.string())),

  /** Lets photographers move shoots from an open Google Drive folder. Empty: only archives by link. */
  GOOGLE_API_KEY: optional,
  GOOGLE_DRIVE_URL: z.url().default('https://www.googleapis.com/drive/v3'),
  /** Largest archive an import may download. It is kept on the worker's disk while files are read. */
  IMPORT_MAX_GB: z.coerce.number().positive().default(50),
  /** Tests only: allows http and private addresses in import links. */
  IMPORT_ALLOW_LOCAL: bool,

  ARCHIVE_MONTHS: positiveInt.default(12),
  ARCHIVE_DRIVER: z.enum(['delete', 'bucket']).default('bucket'),
  FACES_URL: z.url().default('http://127.0.0.1:8100'),
  FACES_TOKEN: z.string().default('dev-faces-token'),
  FACE_THRESHOLD: z.coerce.number().default(0.45),
  /** Stop 3 of the brief: face search stays off for EU accounts until the owner confirms. */
  FACES_ENABLED: z.string().optional().transform((v) => v === 'true'),
  FACES_EU_ENABLED: bool,
  TURNSTILE_SECRET: optional,
  CLOUDFLARE_ZONE_ID: optional,
  CLOUDFLARE_API_TOKEN: optional,
  /** A malformed value counts as empty, so it never reaches the SDK. */
  SENTRY_DSN: z.string().optional().transform((v) => sentryDsn(v) ?? undefined),
  /** The image tag that runs, handed over by Compose. Any other shape counts as none. */
  APP_RELEASE: z.string().optional().transform((v) => releaseTag(v)),
  METRICS_TOKEN: optional,
  IMAGE_CONCURRENCY: positiveInt.default(4),
  VIDEO_CONCURRENCY: positiveInt.default(1),
  LOG_LEVEL: z.string().default('info'),
})

// Only these two compiled entry points may omit the other service's credentials.
// Preflight, node -e and any unknown entry point validate the complete set.
export function parseEnv(input: NodeJS.ProcessEnv, entry?: string) {
  const script = entry && resolve(entry)
  const api = script === resolve(__dirname, '../../dist/main.js')
  const worker = script === resolve(__dirname, '../../dist/worker.js')
  const production = schema.superRefine((v, ctx) => {
    if (v.NODE_ENV !== 'production') return
    const need = (ok: unknown, key: string) => { if (!ok) ctx.addIssue({ code: 'custom', path: [key], message: 'required in production' }) }
    if (!worker) need(!v.APP_SECRET.startsWith('dev-only'), 'APP_SECRET')
    need(!v.IMPORT_ALLOW_LOCAL, 'IMPORT_ALLOW_LOCAL')
    need(v.FACES_TOKEN !== 'dev-faces-token', 'FACES_TOKEN')
    need(v.S3_SECRET_KEY !== 'localsecret123', 'S3_SECRET_KEY')
    if (v.MEDIA_S3_ENDPOINT) { need(v.MEDIA_S3_ACCESS_KEY, 'MEDIA_S3_ACCESS_KEY'); need(v.MEDIA_S3_SECRET_KEY, 'MEDIA_S3_SECRET_KEY') }
    // Local stand-ins would give paid plans away and lose every letter without a word.
    need(v.BILLING_DRIVER === 'creem' || input.REHEARSAL === 'yes', 'BILLING_DRIVER')
    if (!api) {
      need(v.MAIL_DRIVER === 'brevo' || !v.SMTP_URL.includes('127.0.0.1'), 'SMTP_URL')
      if (v.MAIL_DRIVER === 'brevo') need(v.BREVO_API_KEY, 'BREVO_API_KEY')
    }
    if (v.BILLING_DRIVER === 'creem') {
      need(v.CREEM_API_KEY, 'CREEM_API_KEY')
      if (!worker) need(v.CREEM_WEBHOOK_SECRET !== 'whsec_local', 'CREEM_WEBHOOK_SECRET')
    }
  })
  // An empty line in the env file means "use the default".
  return production.safeParse(Object.fromEntries(Object.entries(input).filter(([, v]) => v !== '')))
}

const parsed = parseEnv(process.env, process.argv[1])
if (!parsed.success) {
  console.error('Invalid environment:\n' + parsed.error.issues.map((i) => `  ${String(i.path[0])}`).join('\n'))
  process.exit(1)
}
export const env = parsed.data
export type Env = typeof env
