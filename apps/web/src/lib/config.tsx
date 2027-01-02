'use client'
import { createContext, useContext, useEffect, type ReactNode } from 'react'
import { fromOwnScript } from '@app/shared/dist/report'
import { report } from './report'

export interface RuntimeConfig { media: string; brand: { name: string; domain: string; supportEmail: string; abuseEmail: string; legalEntity: string }; turnstile: string | null; sentry: string | null; release: string | null; yearly: boolean; demo: string | null; fakeBilling: boolean; legal: boolean; termsVersion?: string; facesEu: boolean }
const Ctx = createContext<RuntimeConfig | null>(null)
export const useConfig = () => useContext(Ctx)!
export function ConfigProvider({ value, children }: { value: RuntimeConfig; children: ReactNode }) {
  useEffect(() => {
    const cfg = { sentry: value.sentry, release: value.release }
    if (!cfg.sentry) return
    // Only our own scripts: extensions and other sites' code also raise errors on the page.
    const onError = (e: ErrorEvent) => { if (e.filename?.startsWith(`${location.origin}/_next/`)) report(cfg, e.error, 'error') }
    const onRejection = (e: PromiseRejectionEvent) => { if (fromOwnScript(e.reason, location.origin)) report(cfg, e.reason, 'rejection') }
    addEventListener('error', onError)
    addEventListener('unhandledrejection', onRejection)
    return () => { removeEventListener('error', onError); removeEventListener('unhandledrejection', onRejection) }
  }, [value.sentry, value.release])
  return <Ctx value={value}>{children}</Ctx>
}
export { imageUrl, srcSet, type Size } from './images'
