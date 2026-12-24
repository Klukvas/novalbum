'use client'
import { createContext, useContext, useEffect, type ReactNode } from 'react'

export interface RuntimeConfig { media: string; brand: { name: string; domain: string; supportEmail: string; abuseEmail: string; legalEntity: string }; turnstile: string | null; sentry: string | null; yearly: boolean; demo: string | null; fakeBilling: boolean; legal: boolean; facesEu: boolean }
const Ctx = createContext<RuntimeConfig | null>(null)
export const useConfig = () => useContext(Ctx)!
export function ConfigProvider({ value, children }: { value: RuntimeConfig; children: ReactNode }) {
  useEffect(() => {
    if (!value.sentry) return
    // Loaded after the page is usable, so monitoring never delays the first photo.
    const t = setTimeout(() => void import('@sentry/browser').then((s) => s.init({ dsn: value.sentry!, sendDefaultPii: false, beforeSend: (e) => { if (e.request?.url) e.request.url = e.request.url.replace(/\/(a|live|download|unsubscribe)\/[^/?#]+/, '/$1/[token]').split('?')[0]!; return e } })), 4000)
    return () => clearTimeout(t)
  }, [value.sentry])
  return <Ctx value={value}>{children}</Ctx>
}
export { imageUrl, srcSet, type Size } from './images'
