'use client'
import { Download, Menu, Mic, Plus, ScanFace, Send, Share, X } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import dynamic from 'next/dynamic'
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import type { AlbumPublic, GalleryItem, PhotoDetail } from '@app/shared'
import { api } from '@/lib/api'
import { intoView } from '@/lib/into-view'
import { flag } from '@/lib/prefs'
import { Confirm, useAction, useErrorText, useToast } from '@/ui/controls'
import { Sheet } from '@/ui/sheet'
import { AlbumProvider, useAlbum } from './context'
import { Feed } from './feed'
import { GuestShare, MAX_SEND, SendPhotos } from './share'
import { GuestFilter } from './filter'
import { DownloadSheet, FaceSheet, LeadSheet, MenuSheet, NotifySheet, type Scope } from './sheets'
import { useGuestUpload } from './upload'

const loadLightbox = () => import('./lightbox').then((m) => m.Lightbox)
const Lightbox = dynamic(loadLightbox, { ssr: false })
const loadWishSheet = () => import('./wishes').then((m) => m.WishSheet)
const Wishes = dynamic(() => import('./wishes').then((m) => m.Wishes), { ssr: false }), WishSheet = dynamic(loadWishSheet, { ssr: false })
type Tab = 'photographer' | 'guests' | 'mine' | 'favourites' | 'selection' | 'pending' | 'wishes'
type Section = Tab | 'uploads'
const EMPTY: GalleryItem[] = []

export function Album(p: { album: AlbumPublic; first: { section: 'photographer' | 'guests'; items: GalleryItem[]; full: boolean }; hero: ReactNode; brand: ReactNode; tab?: string; photo?: string }) {
  return <AlbumProvider initial={p.album}><Inner {...p} /></AlbumProvider>
}

function Inner({ first, hero, brand, tab: wanted, photo }: { first: { section: 'photographer' | 'guests'; items: GalleryItem[]; full: boolean }; hero: ReactNode; brand: ReactNode; tab?: string; photo?: string }) {
  const { album, setAlbum, base, favourites, introduce, subscribed } = useAlbum(), t = useTranslations('guest'), tc = useTranslations('common'), locale = useLocale(), toast = useToast(), text = useErrorText()
  const couple = album.viewer.role === 'COUPLE'
  const hosts = album.studio.leadMode === 'OFF', voices = couple && (album.wishes.on || album.wishes.count > 0), bare = hosts && !album.counts.photographer
  const tabs = useMemo(() => ([...(bare ? [] : ['photographer']), 'guests', 'mine', 'favourites', ...(voices ? ['wishes'] : []), ...(couple ? ['selection'] : []), ...(couple && album.premoderate ? ['pending'] : [])] as Tab[]), [couple, voices, bare, album.premoderate])
  const [tab, setTab] = useState<Tab>(tabs.includes(wanted as Tab) ? (wanted as Tab) : first.section)
  const [data, setData] = useState<Partial<Record<Section, GalleryItem[]>>>({ [first.section]: first.items }), [held, setHeld] = useState<Partial<Record<Section, GalleryItem[]>>>({})
  const [open, setOpen] = useState<{ section: Section; id: string } | null>(null), pushed = useRef(false)
  const [picked, setPicked] = useState<Set<string> | null>(null)
  const [sheet, setSheet] = useState<'menu' | 'lead' | 'notify' | 'share' | 'wish' | 'wishError' | null>(null), [send, setSend] = useState<GalleryItem[] | null>(null), [face, setFace] = useState<'find' | 'hide' | null>(null), [zip, setZip] = useState<{ scope?: Scope; ids?: string[] } | null>(null)
  const [searched, setSearched] = useState(false)
  // A tab whose first load failed: its error replaces the skeleton, so an offline album never looks empty.
  const [failed, setFailed] = useState<Partial<Record<Section, string>>>({})
  // The couple's "shared by" choice. A ref too, so a refresh started in the same tick already asks for it.
  const [by, setBy] = useState(''), byRef = useRef(by)
  const bar = useRef<HTMLDivElement>(null), dataRef = useRef(data); dataRef.current = data
  const full = useRef(new Set<Section>(first.full ? [first.section] : []))

  const fetchSection = useCallback(async (s: Section): Promise<GalleryItem[]> => {
    if (s === 'wishes') return [] // has its own list
    if (s === 'favourites') { const ids = [...favourites]; return ids.length ? (await api<{ items: GalleryItem[] }>('POST', `${base}/items`, { ids })).items : [] }
    if ((s === 'mine' || s === 'uploads') && !album.viewer.started) return []
    const guest = s === 'guests' && couple && byRef.current ? `&guest=${encodeURIComponent(byRef.current)}` : ''
    return (await api<{ items: GalleryItem[] }>('GET', `${base}/items?section=${s}${guest}`)).items
  }, [base, favourites, album.viewer.started, couple])
  const refresh = useCallback(async (s: Section, quiet = false) => {
    try {
      const next = await fetchSection(s), now = dataRef.current[s]
      full.current.add(s); setFailed((f) => (f[s] ? { ...f, [s]: undefined } : f))
      if (quiet && now && window.scrollY > innerHeight) {
        // Reading position matters more than freshness, except that hidden photos leave at once.
        const have = new Set(now.map((i) => i.id)), keep = new Set(next.map((i) => i.id))
        if (now.some((i) => !keep.has(i.id))) setData((d) => ({ ...d, [s]: now.filter((i) => keep.has(i.id)) }))
        if (next.some((i) => !have.has(i.id))) { setHeld((h) => ({ ...h, [s]: next })); return }
      }
      setHeld((h) => ({ ...h, [s]: undefined })); setData((d) => ({ ...d, [s]: next }))
    } catch (e) { if (quiet) return; if (dataRef.current[s]) toast(text(e)); else setFailed((f) => ({ ...f, [s]: text(e) })) }
  }, [fetchSection, toast, text])

  useEffect(() => { if (!full.current.has(tab)) void refresh(tab, !!data[tab]); if (tab === 'mine') void refresh('uploads') }, [tab]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (tab === 'favourites' || dataRef.current.favourites) void refresh('favourites') }, [favourites]) // eslint-disable-line react-hooks/exhaustive-deps

  // --- new photos arrive without a reload
  const reload = useCallback(async () => {
    const a = await api<AlbumPublic>('GET', base)
    if (a.pinRequired) { location.reload(); return }
    setAlbum((x) => ({ ...a, viewer: { ...a.viewer, name: a.viewer.name ?? x.viewer.name } }))
    for (const s of Object.keys(dataRef.current) as Section[]) if (s !== 'favourites') void refresh(s, true)
  }, [base, setAlbum, refresh])
  const version = useRef(album.version); version.current = album.version
  useEffect(() => {
    const check = () => { if (!document.hidden) api<{ version: string }>('GET', `${base}/version`).then((v) => { if (v.version !== version.current) void reload() }, () => {}) }
    const i = setInterval(check, 15_000); document.addEventListener('visibilitychange', check)
    return () => { clearInterval(i); document.removeEventListener('visibilitychange', check) }
  }, [base, reload])

  useEffect(() => {
    setSearched(flag.get(`searched:${album.token}`))
    void api('POST', `${base}/view`).catch(() => {})
    // A failed warm-up is no loss: the tap loads the chunk again and tells the guest if it cannot.
    const warm = setTimeout(() => void loadLightbox().catch(() => {}), 1500)
    if (photo) api<PhotoDetail>('GET', `${base}/photos/${photo}`).then(async (d) => {
      await refresh(d.section, true)
      if (!(await lightboxReady())) return
      setTab(d.section); setOpen({ section: d.section, id: d.id })
    }, () => {})
    return () => clearTimeout(warm)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // --- lightbox in the address bar, so Back closes it and the link can be shared
  const url = (p: string | null, tb: Tab = tab) => { const q = new URLSearchParams(); if (tb !== first.section) q.set('tab', tb); if (p) q.set('p', p); return `/a/${album.token}${q.size ? `?${q}` : ''}` }
  // A failed chunk load would replace the album with the crash screen, so the photo opens only once the lightbox is here.
  const lightboxReady = () => loadLightbox().then(() => true, () => { toast(text('offline')); return false })
  const tabRef = useRef(tab), opening = useRef(false); tabRef.current = tab
  const openPhoto = async (section: Section, i: number) => {
    const id = dataRef.current[section]?.[i]?.id, from = tabRef.current
    if (!id || opening.current) return
    opening.current = true
    try {
      // The guest may have switched tabs or the photo may have gone while the chunk loaded.
      if (!(await lightboxReady()) || tabRef.current !== from || !dataRef.current[section]?.some((x) => x.id === id)) return
      pushed.current = true; history.pushState(null, '', url(id, from)); setOpen({ section, id })
    } finally { opening.current = false }
  }
  const show = (section: Section) => (i: number) => void openPhoto(section, i)
  const close = useCallback(() => { setOpen(null); if (pushed.current) { pushed.current = false; history.back() } else history.replaceState(null, '', url(null)) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const on = () => { pushed.current = false; if (!new URLSearchParams(location.search).get('p')) setOpen(null) }; addEventListener('popstate', on); return () => removeEventListener('popstate', on) }, [])
  const go = (tb: Tab) => {
    setPicked(null); setTab(tb); history.replaceState(null, '', url(null, tb))
    const y = bar.current!.getBoundingClientRect().top; if (y <= 0) window.scrollTo({ top: window.scrollY + y, behavior: 'instant' })
    if (tb !== tab && !matchMedia('(prefers-reduced-motion:reduce)').matches) document.getElementById('feed')?.animate([{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], { duration: 280, easing: 'cubic-bezier(.22,1,.36,1)' })
  }
  const keys = (e: KeyboardEvent) => { const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (!d) return; e.preventDefault(); const n = tabs[(tabs.indexOf(tab) + d + tabs.length) % tabs.length]!; go(n); document.getElementById(`t-${n}`)?.focus() }

  const forget = () => void api('DELETE', `${base}/faces`).then(() => { flag.clear(`searched:${album.token}`); setSearched(false); setData((d) => ({ ...d, mine: [] })); toast(t('forgotten')) }, (e) => toast(text(e)))
  // Leaves only this guest's results. The section moves on by itself when the photo was open.
  const reject = (id: string) => void api('DELETE', `${base}/faces/matches/${id}`).then(() => { const l = dataRef.current.mine ?? [], i = l.findIndex((x) => x.id === id), next = l[i + 1] ?? l[i - 1]; setData((d) => ({ ...d, mine: l.filter((x) => x.id !== id) })); if (next) setOpen({ section: 'mine', id: next.id }); else close(); toast(t('notMeDone')) }, (e) => toast(text(e)))
  const removed = (ids: string[]) => setData((d) => Object.fromEntries(Object.entries(d).map(([k, v]) => [k, v?.filter((i) => !ids.includes(i.id))])))
  // The name comes first: a voice without one is a riddle for the couple.
  const canWish = album.wishes.on && !couple, [wishReady, setWishReady] = useState(false)
  const pendingWish = useRef<symbol | null>(null)
  useEffect(() => {
    const cancel = () => { pendingWish.current = null }
    const escape = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') cancel() }
    addEventListener('popstate', cancel); addEventListener('keydown', escape)
    return () => { cancel(); removeEventListener('popstate', cancel); removeEventListener('keydown', escape) }
  }, [base, tab, canWish])
  useEffect(() => { if (sheet || open || face || zip || send) pendingWish.current = null }, [sheet, open, face, zip, send])
  useEffect(() => { if (picked) pendingWish.current = null }, [picked])
  useEffect(() => { if (!canWish && (sheet === 'wish' || sheet === 'wishError')) setSheet(null) }, [canWish, sheet])
  const wish = async () => {
    if (!canWish || pendingWish.current) return
    const request = pendingWish.current = Symbol()
    try {
      if (!(await introduce()) || pendingWish.current !== request) return
      await loadWishSheet()
      if (pendingWish.current !== request) return
      setWishReady(true); setSheet('wish')
    } catch { if (pendingWish.current === request) setSheet('wishError') }
    finally { if (pendingWish.current === request) pendingWish.current = null }
  }
  const up = useGuestUpload(useCallback(() => { void reload().catch(() => {}) }, [reload]), canWish ? () => void wish() : undefined)
  const askUpload = () => { pendingWish.current = null; if (up.busy) up.show(); else up.ask() }
  const bulk = async (action: 'APPROVE' | 'HIDE' | 'DELETE') => { const ids = [...picked!]; try { await api('POST', `${base}/moderate`, { target: 'PHOTO', ids, action }); toast(t(action === 'HIDE' ? 'hidden' : action === 'DELETE' ? 'deleted' : 'published')); if (action !== 'APPROVE' || tab === 'pending') removed(ids); if (action === 'APPROVE') void reload(); setPicked(null) } catch (e) { toast(text(e)) } }

  // The add button is spelled out until the guest starts to look around, then it steps aside.
  const [resting, setResting] = useState(true)
  useEffect(() => { const on = () => setResting(scrollY < 160); on(); addEventListener('scroll', on, { passive: true }); return () => removeEventListener('scroll', on) }, [])

  const [files, setFiles] = useState(false)
  useEffect(() => setFiles(!!navigator.canShare?.({ files: [new File([''], 'a.jpg', { type: 'image/jpeg' })] })), [])
  const mayCopy = album.download !== 'OFF' && album.downloadScope === 'ALL', chosen = picked && items0(data[tab], picked), canSend = files && !!chosen?.length && chosen.length <= MAX_SEND && chosen.every((i) => !i.v) && (mayCopy || (album.download !== 'OFF' && tab === 'guests'))
  // Spelled out, the add button would reach the record button of the wishes band at 360 px, so there it stays compact.
  const items = data[tab], band = tab === 'guests' && canWish && !!items?.length, canDownload = album.download !== 'OFF' && album.counts.guests + (album.downloadScope === 'ALL' ? album.counts.photographer : 0) > 0, n = held[tab] ? held[tab]!.length - (items?.length ?? 0) : 0
  const alt = t(tab === 'photographer' ? 'altPhotographer' : tab === 'guests' ? 'altGuest' : 'altPhotographer')
  const feed = (section: Section, plain = false) => <Feed items={data[section] ?? EMPTY} plain={plain} alt={section === 'uploads' ? t('altGuest') : alt} onOpen={show(section)} picked={section === tab ? picked : null} onPick={(id) => setPicked((s) => { const x = new Set(s); if (!x.delete(id)) x.add(id); return x })} marks={section !== 'uploads'} />
  const pickGuest = (id: string) => { byRef.current = id; setBy(id); setPicked(null); setData((d) => ({ ...d, guests: undefined })); setHeld((h) => ({ ...h, guests: undefined })); void refresh('guests') }
  const addButton = album.guestUploads && <button type="button" className="btn" onClick={askUpload}><Plus size={20} strokeWidth={1.5} />{t('add')}</button>
  const notify = !subscribed && album.stage !== 'FULL' && <div className="row between notice" style={{ gap: 20 }}><div><p className="t-b">{t('notifyTitle')}</p><p className="mute t-s">{t('notifyText')}</p></div><button type="button" className="btn quiet" style={{ flex: 'none' }} onClick={() => setSheet('notify')}>{t('notifyButton')}</button></div>
  const list = open ? data[open.section] ?? EMPTY : EMPTY, at = open ? list.findIndex((i) => i.id === open.id) : -1
  const fail = failed[tab] ?? (tab === 'mine' ? failed.uploads : undefined)
  const retry = () => { setFailed((f) => ({ ...f, [tab]: undefined, uploads: undefined })); void refresh(tab); if (tab === 'mine') void refresh('uploads') }
  // The empty state below already has its own add button, so the floating one would cover it.
  const emptyAdds = !!items && !items.length && (tab === 'photographer' || tab === 'guests' || (tab === 'mine' && !album.faces && data.uploads?.length === 0))
  const lead = () => { if (album.studio.leadMode === 'LINK' && album.studio.leadUrl) window.open(album.studio.leadUrl, '_blank', 'noopener'); else setSheet('lead') }

  return (
    <>
      <a className="skip" href="#feed">{tc('skip')}</a>
      <header className="page top" style={{ alignItems: 'center' }}>{brand}<span className="row" style={{ gap: 0, marginRight: -10, flex: 'none' }}><button type="button" className="icon" aria-label={t('shareAlbum')} onClick={() => setSheet('share')}><Share strokeWidth={1.5} size={22} /></button><button type="button" className="icon" aria-label={t('menu')} onClick={() => setSheet('menu')}><Menu strokeWidth={1.5} /></button></span></header>
      <main>
        {hero}
        {album.faces && <div className="page faces">{tab !== 'mine' && album.counts.photographer + album.counts.guests > 0 && <button type="button" className="btn quiet" onClick={() => { go('mine'); if (!searched) setFace('find') }}><ScanFace size={20} strokeWidth={1.5} />{t(searched ? 'tabMine' : 'findButton')}</button>}<p className="t-s mute">{t('facesNotice')} <button type="button" className="link" onClick={() => setFace('hide')}>{t('facesNoticeMore')}</button></p></div>}
        <div className="sticky page" ref={bar}>
          <div className="tabs" role="tablist" onKeyDown={keys}>{tabs.map((x) => <button type="button" role="tab" className="tab" key={x} id={`t-${x}`} aria-selected={tab === x} ref={tab === x ? intoView : undefined} aria-controls="feed" tabIndex={tab === x ? 0 : -1} onClick={() => go(x)}>{t(({ photographer: 'tabPhotographer', guests: 'tabGuests', mine: 'tabMine', favourites: 'tabFavourites', selection: 'tabSelection', pending: 'tabPending', wishes: 'tabWishes' } as const)[x])}</button>)}</div>
        </div>
        <div id="feed" role="tabpanel" aria-labelledby={`t-${tab}`} style={{ paddingTop: 20, minHeight: '70svh' }}>
          {tab === 'guests' && couple && <GuestFilter value={by} onChange={pickGuest} />}
          {(!items || (tab === 'mine' && !data.uploads)) && tab !== 'wishes' && (fail ? <div className="page"><div className="empty"><p className="t-l mute" role="alert">{fail}</p><button type="button" className="btn quiet" onClick={retry}>{tc('retry')}</button></div></div> : <Skeleton />)}
          {band && <div className="page band"><div><p className="t-b">{t('wishBand')}</p><p className="mute t-s">{t('wishText')}</p></div><button type="button" className="btn quiet" onClick={() => void wish()}><Mic size={20} strokeWidth={1.5} />{t('wishRecord')}</button></div>}
          {tab === 'wishes' ? <Wishes /> : tab === 'mine' ? mine() : items && (items.length ? <>
            {tab === 'selection' && album.selection && <div className="page stack" style={{ padding: '12px var(--margin) 28px' }}><h2 className="d-l num">{t.rich('pickCount', { n: album.selection.count, limit: album.selection.limit, i: (c) => <i>{c}</i> })}</h2>{album.selection.sentAt ? <p className="mute">{t('pickSent')}</p> : <SendSelection />}</div>}
            {feed(tab, tab === 'favourites' || tab === 'selection' || tab === 'pending')}
          </> : <div className="page"><div className="empty">
            {tab === 'photographer' && <><h2 className="d-l">{t('emptyPhotographer')}</h2><p className="t-l mute">{t(album.guestUploads ? 'emptyPhotographerText' : 'emptyPhotographerReadOnly')}</p>{addButton}{notify}</>}
            {tab === 'guests' && <><h2 className="d-l">{t('emptyGuests')}</h2><p className="t-l mute">{t(album.guestUploads ? 'emptyGuestsText' : 'viewOnly')}</p>{addButton}</>}
            {tab === 'favourites' && <><h2 className="d-l">{t('emptyFav')}</h2><p className="t-l mute">{t('emptyFavText')}</p><button type="button" className="btn quiet" onClick={() => go(first.section)}>{t('toPhotos')}</button></>}
            {tab === 'selection' && <><h2 className="d-l">{t('emptySelection')}</h2><p className="t-l mute">{t('emptySelectionText', { limit: album.selection?.limit ?? 0 })}</p><button type="button" className="btn quiet" onClick={() => go('photographer')}>{t('toPhotos')}</button></>}
            {tab === 'pending' && <><h2 className="d-l">{t('emptyPending')}</h2><p className="t-l mute">{t('emptyPendingText')}</p></>}
          </div></div>)}
          {items && !!items.length && (tab === 'photographer' || tab === 'guests') && <div className="page" style={{ paddingTop: 72 }}>{notify && <div style={{ paddingBottom: 24 }}>{notify}</div>}
            {!hosts && <section className="lead" style={{ borderTop: '1px solid var(--line)' }}><h2 className="d-m">{t('leadBy', { studio: album.studio.name })}</h2>{album.studio.about && <p className="mute measure">{album.studio.about}</p>}<button type="button" className="btn" onClick={lead}>{t('leadButton')}</button>{album.studio.profile && <a className="link" href={`/s/${album.studio.profile}`} target="_blank" rel="noopener">{t('studioPage')}</a>}{album.studio.link && <a className="link" href={album.studio.link} target="_blank" rel="noopener noreferrer">{new URL(album.studio.link).host.replace('www.', '') + (new URL(album.studio.link).pathname === '/' ? '' : new URL(album.studio.link).pathname)}</a>}</section>}{hosts && <div style={{ height: 56 }} />}</div>}
        </div>
      </main>
      {n > 0 && <button type="button" className="btn pill" onClick={() => { setData((d) => ({ ...d, [tab]: held[tab] })); setHeld((h) => ({ ...h, [tab]: undefined })); bar.current!.scrollIntoView({ behavior: 'smooth' }) }}>{t('newPhotos', { n })}</button>}
      {picked ? (
        <div className="dock" role="toolbar" aria-label={t('select')}>
          <button type="button" className="icon" aria-label={tc('cancel')} onClick={() => setPicked(null)}><X strokeWidth={1.5} /></button><span className="grow num" aria-live="polite">{t('selected', { n: picked.size })}</span>
          {couple && tab === 'pending' && <button type="button" className="btn" disabled={!picked.size} onClick={() => void bulk('APPROVE')}>{tc('approve')}</button>}
          {couple && <button type="button" className="btn quiet" disabled={!picked.size} onClick={() => void bulk('HIDE')}>{tc('hide')}</button>}
          {canSend && tab !== 'pending' && <button type="button" className="btn quiet" onClick={() => setSend(chosen)}><Send size={20} strokeWidth={1.5} />{tc('send')}</button>}
          {canDownload && tab !== 'pending' && <button type="button" className="btn" disabled={!picked.size} onClick={() => setZip({ scope: 'SELECTED', ids: [...picked] })}><Download size={20} strokeWidth={1.5} />{tc('download')}</button>}
        </div>
      ) : album.guestUploads && tab !== 'pending' && tab !== 'selection' && tab !== 'wishes' && (up.busy || (!fail && !emptyAdds)) && <button type="button" className={`fab num${resting && !up.busy && (tab === 'photographer' || (tab === 'guests' && !band)) ? ' wide' : ''}`} aria-label={up.busy ? `${t('add')}, ${Math.floor(up.share * 100)}%` : t('add')} onClick={askUpload}>{up.busy ? <><svg className="ring" viewBox="0 0 52 52" aria-hidden><circle cx="26" cy="26" r="23" /><circle cx="26" cy="26" r="23" pathLength={100} style={{ strokeDashoffset: 100 - up.share * 100 }} /></svg><small className="t-xs">{Math.floor(up.share * 100)}%</small></> : <><Plus strokeWidth={1.5} size={28} aria-hidden /><span aria-hidden><b>{t('add')}</b></span></>}</button>}
      {up.ui}
      {open && at >= 0 && <Lightbox items={list} index={at} onIndex={(i) => { const id = list[i]!.id; history.replaceState(null, '', url(id)); setOpen({ section: open.section, id }) }} onClose={close} onLead={hosts ? undefined : () => { close(); lead() }} onReject={open.section === 'mine' ? reject : undefined}
        onRemoved={(id) => { const next = list[at + 1] ?? list[at - 1]; removed([id]); if (next) setOpen({ section: open.section, id: next.id }); else close() }} />}
      <MenuSheet open={sheet === 'menu'} onClose={() => setSheet(null)} items={[
        { label: t('shareAlbum'), act: () => setSheet('share') },
        ...(items?.length && (canDownload || couple) ? [{ label: t('select'), act: () => setPicked(new Set()) }] : []),
        ...(canDownload ? [{ label: t('downloadTitle'), act: () => setZip({}) }] : []),
        ...(album.stage !== 'FULL' && !subscribed ? [{ label: t('notifyTitle'), act: () => setSheet('notify') }] : []),
        ...(album.faces ? [{ label: t('hideMe'), act: () => setFace('hide') }] : []),
        ...(canWish ? [{ label: t('wish'), act: () => void wish() }] : []),
        ...(hosts ? [] : [{ label: t('leadButton'), act: lead }]),
      ]} />
      <GuestShare open={sheet === 'share'} onClose={() => setSheet(null)} story={mayCopy ? album.cover : null} />
      <SendPhotos items={send} onClose={() => { setSend(null); setPicked(null) }} />
      <LeadSheet open={sheet === 'lead'} onClose={() => setSheet(null)} />
      <Sheet open={sheet === 'wishError' && canWish} onClose={() => setSheet(null)} label={t('wish')}>
        <div className="stack"><p role="alert">{text('offline')}</p><button type="button" className="btn" onClick={() => { setSheet(null); void wish() }}>{tc('retry')}</button></div>
      </Sheet>
      {wishReady && <WishSheet open={canWish && sheet === 'wish'} onClose={() => setSheet(null)} />}
      <NotifySheet open={sheet === 'notify'} onClose={() => setSheet(null)} />
      <FaceSheet mode={face} onClose={() => setFace(null)} onDone={() => { if (face === 'find') { flag.set(`searched:${album.token}`); setSearched(true); void refresh('mine') } else void reload() }} />
      <DownloadSheet open={!!zip} onClose={() => setZip(null)} preset={zip?.scope} ids={zip?.ids} mine={data.mine?.length ?? 0} />
    </>
  )

  function mine() {
    if (!data.mine || !data.uploads) return null
    const found = data.mine.length, own = data.uploads.length
    return (
      <>
        {album.faces && (found ? <>
          <div className="page stack-s" style={{ paddingBlock: '20px 28px' }}><h2><span className="big num" style={{ display: 'block' }}>{new Intl.NumberFormat(locale).format(found)}</span><span className="t-l" style={{ display: 'block', marginTop: 16 }}>{t('foundOf', { n: found })}</span></h2><p className="mute">{t('selfieGone')}</p>
            <div className="stack-s" style={{ marginTop: 12, justifyItems: 'start', paddingRight: 88 }}>{canDownload && <button type="button" className="btn" onClick={() => setZip({ scope: 'MINE' })}>{t('downloadMine', { n: found })}</button>}{files && mayCopy && <button type="button" className="btn quiet" onClick={() => { setPicked(new Set()); toast(t('sendHint', { n: MAX_SEND })) }}><Send size={20} strokeWidth={1.5} />{t('sendMine')}</button>}<button type="button" className="link" onClick={() => setFace('find')}>{t('findAgain')}</button><button type="button" className="link" onClick={forget}>{t('forget')}</button></div></div>
          {feed('mine')}
        </> : <div className="page"><div className="empty" style={{ paddingBottom: own ? 40 : undefined }}>{searched ? <><h2 className="d-l">{t('findNone')}</h2><p className="t-l mute">{t('findNoneText')}</p>{!subscribed && <button type="button" className="btn" onClick={() => setSheet('notify')}>{t('notifyButton')}</button>}<button type="button" className="link" onClick={() => setFace('find')}>{t('findAgain')}</button></> : <><h2 className="d-l">{t('findTitle')}</h2><p className="t-l mute">{t('findText')}</p><button type="button" className="btn" onClick={() => setFace('find')}>{t('findButton')}</button></>}</div></div>)}
        {own > 0 && <><h2 className="d-m page" style={{ padding: '40px var(--margin) 16px' }}>{t('myUploads')}</h2>{feed('uploads', true)}</>}
        {!album.faces && !own && <div className="page"><div className="empty"><h2 className="d-l">{t('mineEmpty')}</h2><p className="t-l mute">{t('mineEmptyText')}</p>{addButton}</div></div>}
        <div style={{ height: 120 }} />
      </>
    )
  }
}
const items0 = (l: GalleryItem[] | undefined, ids: Set<string>) => l?.filter((i) => ids.has(i.id)) ?? []
const Skeleton = () => <div className="page" aria-hidden style={{ display: 'grid', gap: 6 }}><div className="sk" style={{ height: '52vw', maxHeight: 520 }} /><div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}><div className="sk" style={{ height: '40vw', maxHeight: 360 }} /><div className="sk" style={{ height: '40vw', maxHeight: 360 }} /></div></div>

function SendSelection() {
  const a = useAction(), t = useTranslations('guest'), toast = useToast(), { base, setAlbum } = useAlbum()
  return <div className="stack-s"><div><Confirm className="btn" ask={t('pickSendAsk')} onConfirm={() => void a.run(async () => { await api('POST', `${base}/selection/send`); setAlbum((x) => ({ ...x, selection: x.selection && { ...x.selection, sentAt: new Date().toISOString() } })); toast(t('pickSent')) })}>{t('pickSend')}</Confirm></div>{a.error && <p className="msg" role="alert">{a.error}</p>}</div>
}
