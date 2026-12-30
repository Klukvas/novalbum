'use client'
import { createContext, useCallback, useEffect, useRef, useState } from 'react'
import type { AlbumPublic, GalleryItem } from '@app/shared'
import { api } from '@/lib/api'
import { flag } from '@/lib/prefs'
import { useErrorText, useToast } from '@/ui/controls'
import { useAlbum } from './context'

export type Tab = 'photographer' | 'guests' | 'mine' | 'favourites' | 'selection' | 'pending' | 'wishes'
export type Section = Tab | 'uploads'

type Changes = { remove?: string[]; only?: Section; metadata?: boolean; reveal?: Section; signal?: AbortSignal }
export type Change = <T>(work: () => Promise<T> | T, changes?: Changes) => Promise<T>
export const SectionChange = createContext<Change | null>(null)

// A timed-out response must never reach the list or the version tracker.
function timed<T>(request: Promise<T>) {
  let timer: number
  const timeout = new Promise<never>((_, reject) => { timer = window.setTimeout(() => reject(new Error('timeout')), 30_000) })
  return Promise.race([request, timeout]).finally(() => window.clearTimeout(timer))
}

export function useSections(first: { section: 'photographer' | 'guests'; items: GalleryItem[]; full: boolean }, tab: Tab) {
  const { album, setAlbum, base, favouriteIds } = useAlbum(), toast = useToast(), text = useErrorText()
  const couple = album.viewer.role === 'COUPLE'
  const [data, setData] = useState<Partial<Record<Section, GalleryItem[]>>>({ [first.section]: first.items }), [held, setHeld] = useState<Partial<Record<Section, GalleryItem[]>>>({})
  const [searched, setSearched] = useState(false)
  // A tab whose first load failed: its error replaces the skeleton, so an offline album never looks empty.
  const [failed, setFailed] = useState<Partial<Record<Section, string>>>({})
  // The couple's "shared by" choice. A ref too, so a refresh started in the same tick already asks for it.
  const [by, setBy] = useState(''), byRef = useRef(by)
  const dataRef = useRef(data); dataRef.current = data
  const needed = useRef(new Set<Section>())
  const loading = useRef(new Map<Section, Promise<boolean>>())

  const started = useRef(album.viewer.started), enabled = useRef(album.faces)
  const faceAction = useRef(0), deleting = useRef(false)
  const search = useRef<AbortController | null>(null)
  const cancelSearch = useCallback(() => {
    search.current?.abort()
    search.current = null
  }, [])
  useEffect(() => cancelSearch, [cancelSearch])
  const fetchSection = useCallback(async (s: Section): Promise<GalleryItem[]> => {
    if (s === 'mine' && !enabled.current) return []
    if (s === 'wishes') return [] // has its own list
    if (s === 'favourites') { const ids = [...favouriteIds.current]; return ids.length ? (await api<{ items: GalleryItem[] }>('POST', `${base}/items`, { ids })).items : [] }
    if ((s === 'mine' || s === 'uploads') && !started.current) return []
    const guest = s === 'guests' && couple && byRef.current ? `&guest=${encodeURIComponent(byRef.current)}` : ''
    return (await api<{ items: GalleryItem[] }>('GET', `${base}/items?section=${s}${guest}`)).items
  }, [base, favouriteIds, couple])
  const requests = useRef(new Map<Section, number>(first.full ? [[first.section, 0]] : [])), reloadId = useRef(0)
  const invalidate = useCallback(() => {
    needed.current.add(first.section)
    requests.current.forEach((n, s) => { requests.current.set(s, n + 1); needed.current.add(s) })
    loading.current.clear()
    setHeld({})
  }, [first.section])
  const clearMine = useCallback(() => {
    needed.current.add('mine'); loading.current.delete('mine')
    requests.current.set('mine', (requests.current.get('mine') ?? 0) + 1)
    setHeld((h) => ({ ...h, mine: undefined }))
    setData((d) => ({ ...d, mine: [] }))
    setFailed((f) => ({ ...f, mine: undefined }))
    flag.clear(`searched:${album.token}`); setSearched(false)
  }, [album.token])
  const syncViewer = useCallback((a: AlbumPublic) => {
    started.current = a.viewer.started
    if (enabled.current && !a.faces) {
      cancelSearch(); ++faceAction.current; deleting.current = false
      clearMine()
    }
    enabled.current = a.faces
  }, [cancelSearch, clearMine])
  useEffect(() => { syncViewer(album) }, [album, syncViewer])
  useEffect(() => { setSearched(flag.get(`searched:${album.token}`)) }, [album.token])

  const load = useCallback(async (s: Section, quiet: boolean) => {
    const request = (requests.current.get(s) ?? 0) + 1
    requests.current.set(s, request)
    // A tab opened during deletion still needs its first load when the write settles.
    if (s === 'mine' && deleting.current) return false
    try {
      const next = await timed(fetchSection(s)), now = dataRef.current[s]
      if (requests.current.get(s) !== request) return false
      needed.current.delete(s); setFailed((f) => (f[s] ? { ...f, [s]: undefined } : f))
      if (quiet && now?.length && window.scrollY > innerHeight) {
        // Reading position matters more than freshness, except that hidden photos leave at once.
        const have = new Set(now.map((i) => i.id)), keep = new Set(next.map((i) => i.id))
        if (now.some((i) => !keep.has(i.id))) setData((d) => ({ ...d, [s]: now.filter((i) => keep.has(i.id)) }))
        if (next.some((i) => !have.has(i.id))) { setHeld((h) => ({ ...h, [s]: next })); return true }
      }
      setHeld((h) => ({ ...h, [s]: undefined })); setData((d) => ({ ...d, [s]: next }))
      return true
    } catch (e) {
      if (requests.current.get(s) !== request) return false
      if (!quiet) { if (dataRef.current[s]) toast(text(e)); else setFailed((f) => ({ ...f, [s]: text(e) })) }
      return false
    }
  }, [fetchSection, toast, text])

  // Only an accepted response settles a section. Tab changes and polls share its current request.
  const refresh = useCallback((s: Section, quiet = false) => {
    const pending = loading.current.get(s)
    if (pending) return pending
    needed.current.add(s)
    const task = load(s, quiet).finally(() => {
      if (loading.current.get(s) === task) loading.current.delete(s)
    })
    loading.current.set(s, task)
    return task
  }, [load])
  useEffect(() => {
    if (!requests.current.has(tab) || needed.current.has(tab)) void refresh(tab, !!dataRef.current[tab])
    if (tab === 'mine') void refresh('uploads')
  }, [tab, refresh])
  const refreshLists = useCallback((reveal?: Section, cancelled = false) => {
    // Closing the selfie sheet keeps the last displayed matches.
    const sections = [...needed.current].filter((s) => !(cancelled && s === 'mine' && dataRef.current.mine))
    return Promise.all(sections.map((s) => refresh(s, s !== reveal && !!dataRef.current[s])))
  }, [refresh])

  // --- new photos arrive without a reload
  const seen = useRef(album.version), polling = useRef(false)
  const running = useRef<{ version: string; next?: string } | null>(null)
  const reload = useCallback(async () => {
    const id = ++reloadId.current
    const a = await timed(api<AlbumPublic>('GET', base))
    if (id !== reloadId.current) return
    if (a.pinRequired) { location.reload(); return }
    if (running.current) running.current.version = a.version
    syncViewer(a)
    setAlbum((x) => ({ ...a, viewer: { ...a.viewer, name: a.viewer.name ?? x.viewer.name } }))
    // Include first loads still in flight and discard buffered lists from the previous version.
    invalidate()
    seen.current = a.version
    await refreshLists()
  }, [base, setAlbum, invalidate, refreshLists, syncViewer])
  useEffect(() => {
    const check = async () => {
      if (document.hidden || polling.current) return
      polling.current = true
      let version: string
      try { version = (await timed(api<{ version: string }>('GET', `${base}/version`))).version }
      catch { return } finally { polling.current = false }
      if (version === seen.current) { void refreshLists(); return }
      // Coalesce polls while the lists load. Only a different version deserves another pass.
      if (running.current) {
        if (version !== running.current.version) running.current.next = version
        return
      }
      try {
        while (version !== seen.current) {
          const pass: { version: string; next?: string } = { version }
          running.current = pass
          await reload().catch(() => {})
          if (!pass.next || pass.next === pass.version) break
          version = pass.next
        }
      } finally { running.current = null }
    }
    const i = setInterval(check, 15_000); document.addEventListener('visibilitychange', check)
    return () => { clearInterval(i); document.removeEventListener('visibilitychange', check) }
  }, [base, refreshLists, reload])

  // A list can start before the write or while it is in flight. Fence both groups,
  // including buffered additions, without unmounting the feed while we wait.
  const change: Change = useCallback(async <T>(work: () => Promise<T> | T, { remove, only, metadata, reveal, signal }: Changes = {}) => {
    ++reloadId.current; invalidate()
    const cancelled = () => { void refreshLists(undefined, true) }
    signal?.addEventListener('abort', cancelled, { once: true })
    let success = false
    try {
      const result = await work()
      success = true
      if (remove?.length) {
        const ids = new Set(remove)
        setData((d) => {
          const next = { ...d }
          for (const s of Object.keys(d) as Section[]) if (!only || s === only) next[s] = d[s]?.filter((i) => !ids.has(i.id))
          return next
        })
      }
      return result
    } finally {
      signal?.removeEventListener('abort', cancelled)
      if (!signal?.aborted) {
        ++reloadId.current; invalidate()
        if (success && metadata) void reload().catch(() => refreshLists())
        else void refreshLists(success ? reveal : undefined)
      }
    }
  }, [invalidate, refreshLists, reload])

  // A face action can outlive its sheet. Only the current action may publish results.
  const runFace = async (mode: 'find' | 'hide' | 'forget' | 'under16', work: (signal?: AbortSignal) => Promise<void>) => {
    if (deleting.current || !enabled.current) return
    cancelSearch()
    const controller = mode === 'find' ? new AbortController() : null
    search.current = controller
    const action = ++faceAction.current
    deleting.current = mode !== 'find'
    await change(async () => {
      try { await work(controller?.signal) } catch (e) {
        if (!controller?.signal.aborted) throw e
      } finally {
        if (search.current === controller) search.current = null
        if (action === faceAction.current) deleting.current = false
      }
      if (controller?.signal.aborted || action !== faceAction.current || !enabled.current) return
      if (mode === 'find') {
        // begin() created the session after the sheet captured its render.
        started.current = true
        flag.set(`searched:${album.token}`); setSearched(true)
        if (!dataRef.current.mine?.length) setData((d) => ({ ...d, mine: undefined }))
      } else clearMine()
    }, { metadata: mode === 'hide', reveal: 'mine', signal: controller?.signal })
  }
  const showHeld = () => {
    if (!held[tab]) return
    setData((d) => ({ ...d, [tab]: held[tab] }))
    setHeld((h) => ({ ...h, [tab]: undefined }))
  }
  const pickGuest = (id: string) => void change(() => {
    byRef.current = id; setBy(id)
    setData((d) => ({ ...d, guests: undefined }))
  }, { reveal: 'guests' })
  const retry = () => { setFailed((f) => ({ ...f, [tab]: undefined, uploads: undefined })); void refresh(tab); if (tab === 'mine') void refresh('uploads') }
  return { data, dataRef, change, held, showHeld, failed, by, pickGuest, searched, runFace, cancelSearch, refresh, reload, retry }
}
