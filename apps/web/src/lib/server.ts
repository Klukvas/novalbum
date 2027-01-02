import 'server-only'
import { cookies, headers } from 'next/headers'
import { cache } from 'react'
import { brand } from '@app/config'
import { releaseTag, sentryDsn } from '@app/shared/dist/report'
import type { RuntimeConfig } from './config'

/** Server-side read with the visitor's own cookies and address. */
export const load = cache(async <T,>(path: string, timeoutMs?: number): Promise<{ status: number; data: T | null }> => {
  const h = await headers()
  const res = await fetch(`${process.env.API_URL ?? 'http://127.0.0.1:4000'}/api${path}`, { cache: 'no-store', signal: timeoutMs ? AbortSignal.timeout(timeoutMs) : undefined, headers: { cookie: (await cookies()).toString(), 'x-forwarded-for': h.get('x-forwarded-for') ?? '127.0.0.1' } })
  return { status: res.status, data: res.ok ? ((await res.json()) as T) : null }
})
/** A hung API must not hold a public page: past this, the page renders without the data. */
const PUBLIC_LOAD_TIMEOUT_MS = 3000
/** For public pages that must still render while the API is away: an unreachable or slow API reads as no data, and is logged. */
export const loadOrNothing = async <T,>(path: string): Promise<{ status: number; data: T | null }> => {
  try { return await load<T>(path, PUBLIC_LOAD_TIMEOUT_MS) } catch (e) {
    console.error(`api ${path} unreachable: ${e instanceof Error ? e.message : String(e)}`)
    return { status: 0, data: null }
  }
}
export const runtimeConfig = (): RuntimeConfig & { facesEnabled: boolean } => ({
  media: process.env.MEDIA_URL ?? 'http://127.0.0.1:9000/media', brand: { ...brand }, turnstile: process.env.TURNSTILE_SITE_KEY || null,
  sentry: sentryDsn(process.env.SENTRY_DSN_WEB), release: releaseTag(process.env.APP_RELEASE) ?? null, yearly: process.env.YEARLY_BILLING === 'true', demo: process.env.DEMO_ALBUM_TOKEN || null, fakeBilling: (process.env.BILLING_DRIVER ?? 'fake') === 'fake',
  legal: process.env.LEGAL_PUBLISHED === 'true', termsVersion: process.env.LEGAL_PUBLISHED === 'true' ? process.env.LEGAL_DATE : undefined, facesEnabled: process.env.FACES_ENABLED === 'true', facesEu: process.env.FACES_EU_ENABLED === 'true',
})
