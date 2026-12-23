import { z } from 'zod'

const bool = z.enum(['true', 'false']).default('false').transform((v) => v === 'true')
const optional = z.string().optional().transform((v) => v || undefined)

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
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

  MAIL_DRIVER: z.enum(['smtp', 'resend']).default('smtp'),
  MAIL_FROM: z.string().default('no-reply@example.com'),
  SMTP_URL: z.string().default('smtp://127.0.0.1:1025'),
  RESEND_API_KEY: optional,

  BILLING_DRIVER: z.enum(['fake', 'creem']).default('fake'),
  CREEM_API_KEY: optional,
  CREEM_WEBHOOK_SECRET: z.string().default('whsec_local'),
  CREEM_LIVE: bool,
  /** JSON map {"start:month":"prod_..."} */
  CREEM_PRODUCTS: z.string().default('{}').transform((v) => z.record(z.string(), z.string()).parse(JSON.parse(v || '{}'))),

  /** Lets photographers move shoots from an open Google Drive folder. Empty: only archives by link. */
  GOOGLE_API_KEY: optional,
  GOOGLE_DRIVE_URL: z.url().default('https://www.googleapis.com/drive/v3'),
  /** Largest archive an import may download. It is kept on the worker's disk while files are read. */
  IMPORT_MAX_GB: z.coerce.number().default(50),
  /** Tests only: allows http and private addresses in import links. */
  IMPORT_ALLOW_LOCAL: bool,

  ARCHIVE_DRIVER: z.enum(['delete', 'bucket']).default('bucket'),
  FACES_URL: z.url().default('http://127.0.0.1:8100'),
  FACES_TOKEN: z.string().default('dev-faces-token'),
  FACE_THRESHOLD: z.coerce.number().default(0.45),
  /** Stop 3 of the brief: face search stays off for EU accounts until the owner confirms. */
  FACES_EU_ENABLED: bool,
  TURNSTILE_SECRET: optional,
  CLOUDFLARE_ZONE_ID: optional,
  CLOUDFLARE_API_TOKEN: optional,
  SENTRY_DSN: optional,
  METRICS_TOKEN: optional,
  IMAGE_CONCURRENCY: z.coerce.number().default(4),
  VIDEO_CONCURRENCY: z.coerce.number().default(1),
  LOG_LEVEL: z.string().default('info'),
}).superRefine((v, ctx) => {
  if (v.NODE_ENV !== 'production') return
  const need = (ok: unknown, key: string) => { if (!ok) ctx.addIssue({ code: 'custom', path: [key], message: 'required in production' }) }
  need(!v.APP_SECRET.startsWith('dev-only'), 'APP_SECRET')
  need(!v.IMPORT_ALLOW_LOCAL, 'IMPORT_ALLOW_LOCAL')
  need(v.FACES_TOKEN !== 'dev-faces-token', 'FACES_TOKEN')
  need(v.S3_SECRET_KEY !== 'localsecret123', 'S3_SECRET_KEY')
  if (v.MEDIA_S3_ENDPOINT) { need(v.MEDIA_S3_ACCESS_KEY, 'MEDIA_S3_ACCESS_KEY'); need(v.MEDIA_S3_SECRET_KEY, 'MEDIA_S3_SECRET_KEY') }
  // Local stand-ins would give paid plans away and lose every letter without a word.
  need(v.BILLING_DRIVER === 'creem' || process.env.REHEARSAL === 'yes', 'BILLING_DRIVER')
  need(v.MAIL_DRIVER === 'resend' || !v.SMTP_URL.includes('127.0.0.1'), 'MAIL_DRIVER')
  if (v.MAIL_DRIVER === 'resend') need(v.RESEND_API_KEY, 'RESEND_API_KEY')
  if (v.BILLING_DRIVER === 'creem') { need(v.CREEM_API_KEY, 'CREEM_API_KEY'); need(v.CREEM_WEBHOOK_SECRET !== 'whsec_local', 'CREEM_WEBHOOK_SECRET') }
})

// An empty line in the env file means "use the default", not an empty value.
const parsed = schema.safeParse(Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== '')))
if (!parsed.success) {
  console.error('Invalid environment:\n' + parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n'))
  process.exit(1)
}
export const env = parsed.data
export type Env = typeof env
