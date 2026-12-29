import { NextResponse, type NextRequest } from 'next/server'
import { sentryDsn } from '@app/shared/dist/report'

const origin = (v: string | undefined) => { try { return v ? new URL(v).origin : '' } catch { return '' } }
/** Per-request nonce CSP. Hosts come from runtime env, so one image works in every environment. */
export function proxy(req: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString('base64')
  const media = origin(process.env.MEDIA_URL ?? 'http://127.0.0.1:9000'), s3 = origin(process.env.S3_PUBLIC_ENDPOINT ?? 'http://127.0.0.1:9000'), sentry = origin(sentryDsn(process.env.SENTRY_DSN_WEB) ?? undefined)
  const s3Wild = process.env.S3_PATH_STYLE === 'false' && s3 ? s3.replace('://', '://*.') : ''
  const turnstile = process.env.TURNSTILE_SITE_KEY ? 'https://challenges.cloudflare.com' : ''
  const dev = process.env.NODE_ENV === 'development'
  const csp = [
    `default-src 'self'`, `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' ${dev ? "'unsafe-eval'" : "'wasm-unsafe-eval'"}`, `style-src 'self' 'unsafe-inline'`, `font-src 'self'`,
    `img-src 'self' data: blob: ${media} ${s3} ${s3Wild}`, `media-src 'self' blob: ${media} ${s3} ${s3Wild}`, `connect-src 'self' ${media} ${s3} ${s3Wild} ${sentry} ${dev ? 'ws:' : ''}`,
    `worker-src 'self' blob:`, `frame-src 'self' ${turnstile}`, `frame-ancestors 'self'`, `form-action 'self'`, `base-uri 'none'`, `object-src 'none'`,
  ].map((d) => d.replace(/\s+/g, ' ').trim()).join('; ')
  const headers = new Headers(req.headers)
  headers.set('x-nonce', nonce)
  headers.set('content-security-policy', csp)
  // The not-found pages learn the address from here; a value sent by the client is overwritten.
  headers.set('x-path', req.nextUrl.pathname)
  const res = NextResponse.next({ request: { headers } })
  res.headers.set('Content-Security-Policy', csp)
  res.headers.set('X-Content-Type-Options', 'nosniff')
  // Album links are secrets: they must not leak to the photographer's site or messengers' analytics.
  res.headers.set('Referrer-Policy', 'strict-origin')
  res.headers.set('Permissions-Policy', 'camera=(self), geolocation=(), microphone=(self)')
  return res
}
export const config = { matcher: ['/((?!api|_next/static|_next/image|fonts|demo|favicon|icon).*)'] }
