'use client'
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import type { AlbumPublic } from '@app/shared'
import { api } from '@/lib/api'
import { turnstileToken } from '@/lib/turnstile'
import { useConfig } from '@/lib/config'
import { Field, useAction } from '@/ui/controls'
import { Sheet } from '@/ui/sheet'

interface Ctx {
  album: AlbumPublic; setAlbum: (fn: (a: AlbumPublic) => AlbumPublic) => void; base: string
  /** Creates the guest silently. Used where asking for a name would only get in the way. */
  begin: () => Promise<void>
  /** Asks for a name once, then resolves. False when the sheet was closed. */
  introduce: () => Promise<boolean>
  rename: () => void
  favourites: Set<string>; toggleFavourite: (id: string) => boolean
}
const C = createContext<Ctx | null>(null)
export const useAlbum = () => useContext(C)!

export function AlbumProvider({ initial, children }: { initial: AlbumPublic; children: ReactNode }) {
  const [album, setAlbum] = useState(initial), { turnstile } = useConfig(), t = useTranslations('guest'), tc = useTranslations('common')
  const base = `/g/${album.token}`, ref = useRef(album); ref.current = album
  const [sheet, setSheet] = useState(false), [name, setName] = useState(''), resolver = useRef<((ok: boolean) => void) | null>(null), action = useAction()
  const askedKey = `asked:${album.token}`

  const start = useCallback(async (value: string | null) => {
    if (ref.current.viewer.started) { if (value) await api('PUT', `${base}/name`, { name: value }) }
    else await api('POST', `${base}/session`, { name: value, turnstile: turnstile ? await turnstileToken(turnstile) : null })
    setAlbum((a) => ({ ...a, viewer: { ...a.viewer, started: true, role: a.viewer.role ?? 'GUEST', name: value ?? a.viewer.name } }))
  }, [base, turnstile])
  const begin = useCallback(async () => { if (!ref.current.viewer.started) await start(null) }, [start])
  const introduce = useCallback(async () => {
    let asked = false
    try { asked = localStorage.getItem(askedKey) === '1' } catch { /* storage blocked */ }
    if (ref.current.viewer.started && (ref.current.viewer.name || asked || ref.current.viewer.role === 'COUPLE')) return true
    setSheet(true)
    return new Promise<boolean>((r) => { resolver.current = r })
  }, [askedKey])
  const finish = (ok: boolean) => { setSheet(false); resolver.current?.(ok); resolver.current = null }
  const submit = (value: string | null) => action.run(async () => { await start(value); try { localStorage.setItem(askedKey, '1') } catch { /* storage blocked */ } finish(true) })

  const favKey = `fav:${album.token}`
  const [favourites, setFav] = useState<Set<string>>(() => { if (typeof window === 'undefined') return new Set(); try { return new Set(JSON.parse(localStorage.getItem(favKey) ?? '[]') as string[]) } catch { return new Set() } })
  const toggleFavourite = useCallback((id: string) => {
    const next = new Set(favourites), on = !next.delete(id)
    if (on) next.add(id)
    setFav(next)
    try { localStorage.setItem(favKey, JSON.stringify([...next])) } catch { /* storage blocked */ }
    return on
  }, [favourites, favKey])

  const value = useMemo(() => ({ album, setAlbum, base, begin, introduce, rename: () => { setName(ref.current.viewer.name ?? ''); setSheet(true) }, favourites, toggleFavourite }), [album, base, begin, introduce, favourites, toggleFavourite])
  return (
    <C value={value}>
      {children}
      <Sheet open={sheet} onClose={() => finish(false)} label={t('nameTitle')}>
        <form className="stack" onSubmit={(e) => { e.preventDefault(); void submit(name.trim() || null) }}>
          <h2 className="d-m">{t('nameTitle')}</h2>
          <Field label={tc('name')} value={name} onChange={(e) => setName(e.target.value)} maxLength={40} autoComplete="given-name" enterKeyHint="done" autoFocus error={action.error} hint={t('nameText')} />
          <div className="row" style={{ gap: 8 }}><button type="button" className="btn quiet" disabled={action.busy} onClick={() => void submit(null)}>{t('stayGuest')}</button><button className="btn grow" aria-busy={action.busy} disabled={!name.trim()}>{tc('done')}</button></div>
        </form>
      </Sheet>
    </C>
  )
}
