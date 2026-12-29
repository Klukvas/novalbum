'use client'
import { usePathname } from 'next/navigation'
import { useEffect } from 'react'
import { countedPage, METRILARK, optedOut } from '@app/shared/dist/visits'

declare global { interface Window { metrilark?: { pageview: () => void } } }
/** One decision per document: the vendor script cannot be unloaded, so only the address the document was loaded with may bring it in. */
let state: 'off' | 'loading' | 'ready' | undefined
const loadedFrom = () => {
  const entry = performance.getEntriesByType?.('navigation')[0]
  try { return entry ? new URL(entry.name) : null } catch { return null }
}
const count = () => { if (countedPage(location.pathname, location.search)) window.metrilark?.pageview() }

/** Visits of public pages, in manual mode: one pageview per counted address, nothing on any other. */
export function Visits({ project, nonce }: { project: string; nonce?: string }) {
  const pathname = usePathname()
  useEffect(() => {
    if (state === 'ready') return count()
    if (state) return
    const first = loadedFrom()
    if (!first || !countedPage(first.pathname, first.search) || optedOut(navigator, Reflect.get(window, 'doNotTrack'))) { state = 'off'; return }
    state = 'loading'
    const s = document.createElement('script')
    Object.assign(s, { async: true, src: METRILARK.src, integrity: METRILARK.integrity, crossOrigin: 'anonymous', nonce: nonce ?? '' })
    Object.assign(s.dataset, { project, endpoint: METRILARK.endpoint, mode: 'manual' })
    s.onload = () => { state = 'ready'; count() }
    s.onerror = () => { state = 'off' }
    document.head.append(s)
  }, [pathname, project, nonce])
  return null
}
