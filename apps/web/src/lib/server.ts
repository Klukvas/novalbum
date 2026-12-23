import 'server-only'
import { cookies, headers } from 'next/headers'
import { cache } from 'react'
import { brand } from '@app/config'
import type { RuntimeConfig } from './config'

/** Server-side read with the visitor's own cookies and address. */
export const load = cache(async <T,>(path: string): Promise<{ status: number; data: T | null }> => {
  const h = await headers()
  const res = await fetch(`${process.env.API_URL ?? 'http://127.0.0.1:4000'}/api${path}`, { cache: 'no-store', headers: { cookie: (await cookies()).toString(), 'x-forwarded-for': h.get('x-forwarded-for') ?? '127.0.0.1' } })
  return { status: res.status, data: res.ok ? ((await res.json()) as T) : null }
})
export const runtimeConfig = (): RuntimeConfig => ({
  media: process.env.MEDIA_URL ?? 'http://127.0.0.1:9000/media', brand: { ...brand }, turnstile: process.env.TURNSTILE_SITE_KEY || null,
  sentry: process.env.SENTRY_DSN_WEB || null, yearly: process.env.YEARLY_BILLING === 'true', demo: process.env.DEMO_ALBUM_TOKEN || null, fakeBilling: (process.env.BILLING_DRIVER ?? 'fake') === 'fake',
  legal: process.env.LEGAL_PUBLISHED === 'true',
})
