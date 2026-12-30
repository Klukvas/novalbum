'use client'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { AlbumPublic } from '@app/shared'
import { api } from '@/lib/api'
import { turnstileToken } from '@/lib/turnstile'
import { useConfig } from '@/lib/config'
import { flag } from '@/lib/prefs'
import { IdentitySheet, type IdentityMode } from './identity'

interface Ctx {
  album: AlbumPublic; setAlbum: (fn: (a: AlbumPublic) => AlbumPublic) => void; base: string
  /** Creates the guest silently. Used where asking for a name would only get in the way. */
  begin: () => Promise<void>
  /** Asks a viewer without a name for one, then resolves. False when the step was closed. */
  introduce: () => Promise<boolean>
  rename: () => void
  favourites: Set<string>; favouriteIds: React.RefObject<Set<string>>; toggleFavourite: (id: string) => boolean
  /** The album link is already promised to this device's email. */
  subscribed: boolean; markSubscribed: () => void
}
const C = createContext<Ctx | null>(null)
export const useAlbum = () => useContext(C)!
export const subscribedKey = (token: string) => `subscribed:${token}`

export function AlbumProvider({ initial, children }: { initial: AlbumPublic; children: ReactNode }) {
  const [album, setAlbum] = useState(initial), { turnstile } = useConfig()
  const base = `/g/${album.token}`, ref = useRef(album); ref.current = album
  const [step, setStep] = useState<IdentityMode | null>(null), resolver = useRef<((ok: boolean) => void) | null>(null)

  const begin = useCallback(async () => {
    if (ref.current.viewer.started) return
    await api('POST', `${base}/session`, { name: null, turnstile: turnstile ? await turnstileToken(turnstile) : null })
    setAlbum((a) => ({ ...a, viewer: { ...a.viewer, started: true, role: a.viewer.role ?? 'GUEST' } }))
  }, [base, turnstile])
  // Anyone without a name is asked, the couple too: with ready-made names off the server refuses a nameless upload.
  const introduce = useCallback(async () => {
    if (ref.current.viewer.started && ref.current.viewer.name) return true
    setStep('introduce')
    return new Promise<boolean>((r) => { resolver.current = r })
  }, [])
  const rename = useCallback(() => setStep('rename'), [])
  const finish = useCallback((ok: boolean) => { setStep(null); resolver.current?.(ok); resolver.current = null }, [])

  const subKey = subscribedKey(album.token), [subscribed, setSubscribed] = useState(false)
  useEffect(() => setSubscribed(flag.get(subKey)), [subKey])
  const markSubscribed = useCallback(() => { flag.set(subKey); setSubscribed(true) }, [subKey])

  const favKey = `fav:${album.token}`
  const [favourites, setFav] = useState<Set<string>>(() => { if (typeof window === 'undefined') return new Set(); try { return new Set(JSON.parse(localStorage.getItem(favKey) ?? '[]') as string[]) } catch { return new Set() } })
  // Section requests can start before React renders the new heart.
  const favouriteIds = useRef(favourites)
  const toggleFavourite = useCallback((id: string) => {
    const next = new Set(favouriteIds.current), on = !next.delete(id)
    if (on) next.add(id)
    favouriteIds.current = next; setFav(next)
    try { localStorage.setItem(favKey, JSON.stringify([...next])) } catch { /* storage blocked */ }
    return on
  }, [favKey])

  const value = useMemo(() => ({ album, setAlbum, base, begin, introduce, rename, favourites, favouriteIds, toggleFavourite, subscribed, markSubscribed }), [album, base, begin, introduce, rename, favourites, toggleFavourite, subscribed, markSubscribed])
  return (
    <C value={value}>
      {children}
      <IdentitySheet mode={step} onDone={finish} />
    </C>
  )
}
