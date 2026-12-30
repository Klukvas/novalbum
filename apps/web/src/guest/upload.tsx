'use client'
import { Camera, Check, Images, Mic, Plus, X } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { api } from '@/lib/api'
import { SHOWN, shown, summarize } from '@/lib/upload-failures'
import { ACCEPT, Uploader, type Entry } from '@/lib/uploader'
import { bytes, tag } from '@/lib/format'
import { Alert, useErrorText, useToast } from '@/ui/controls'
import { Sheet } from '@/ui/sheet'
import type { Change } from './use-sections'
import { useAlbum } from './context'

/** One button, two sources, one progress screen. */
export function useGuestUpload(change: Change, onArrived: () => void, onWish?: () => void) {
  const { base, album, introduce } = useAlbum(), t = useTranslations('guest'), toast = useToast(), locale = useLocale()
  const [up] = useState(() => new Uploader(base, { parallel: 3, persist: true })), [pick, setPick] = useState(false), [open, setOpen] = useState(false)
  const cam = useRef<HTMLInputElement>(null), gal = useRef<HTMLInputElement>(null)
  const text = useErrorText(), snap = useSyncExternalStore(up.subscribe, up.snapshot, up.snapshot)

  // The uploader publishes in batches. Even a failed batch has a final snapshot.
  const upload = useCallback((start: () => void | Promise<number>) => void change(async () => {
    const resumed = await start()
    if (resumed === 0) return
    if (resumed) { toast(t('resumed')); setOpen(true) }
    await new Promise<void>((resolve) => {
      const unsubscribe = up.subscribe(() => { if (!up.snapshot().active) { unsubscribe(); resolve() } })
    })
  }).catch((e) => toast(text(e))), [change, up, toast, t, text])
  useEffect(() => { if (album.viewer.started) upload(() => up.restore()) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!snap.active) return; const warn = (e: BeforeUnloadEvent) => e.preventDefault(); addEventListener('beforeunload', warn); return () => removeEventListener('beforeunload', warn) }, [snap.active])
  // Files are checked after they arrive, so a damaged one is reported here and not silently lost.
  useEffect(() => {
    const ids = snap.entries.filter((e) => e.state === 'done').map((e) => e.photoId!).slice(-200)
    if (!ids.length) return
    let n = 0
    const timer = setInterval(async () => {
      const r = await api<{ id: string; status: string; error: string | null }[]>('POST', `${base}/uploads/status`, { ids }).catch(() => [])
      for (const p of r) if (p.status === 'FAILED') up.markBroken(p.id, p.error ?? 'processing_failed')
      onArrived()
      if ((r.length && r.every((p) => p.status === 'READY' || p.status === 'FAILED')) || ++n > 30) clearInterval(timer)
    }, 2500)
    return () => clearInterval(timer)
  }, [snap.done, base, up, onArrived]) // eslint-disable-line react-hooks/exhaustive-deps

  // Files on their way are not in the album's own number yet.
  const left = Math.max(0, album.viewer.filesLeft - snap.entries.filter((e) => e.state !== 'done' && e.state !== 'duplicate' && e.state !== 'failed').length)
  const length = new Intl.NumberFormat(tag(locale), { style: 'unit', unit: album.videoSeconds % 60 ? 'second' : 'minute', unitDisplay: 'short' }).format(album.videoSeconds % 60 ? album.videoSeconds : album.videoSeconds / 60)
  const chosen = useCallback(async (list: FileList | null) => { let files = [...(list ?? [])]; setPick(false); if (!files.length || !(await introduce())) return; if (files.length > left) { if (!left) { toast(text('guest_limit')); return } files = files.slice(0, left); toast(t('pickCut', { n: left })) } if (!up.snapshot().active) up.clear(); upload(() => up.add(files)); setOpen(true) }, [introduce, up, left, t, text, toast, upload])
  const ui = (
    <>
      <input ref={cam} type="file" accept="image/*,video/*" capture="environment" hidden onChange={(e) => { void chosen(e.target.files); e.target.value = '' }} />
      <input ref={gal} type="file" accept={ACCEPT} multiple hidden data-testid="gallery" onChange={(e) => { void chosen(e.target.files); e.target.value = '' }} />
      <Sheet open={pick} onClose={() => setPick(false)} label={t('pickTitle')}>
        <h2 className="d-m">{t('pickTitle')}</h2>
        <div className="row" style={{ gap: 8, margin: '18px 0 14px' }}><button type="button" className="btn quiet grow" disabled={!left} onClick={() => cam.current!.click()}><Camera size={20} strokeWidth={1.5} />{t('camera')}</button><button type="button" className="btn grow" disabled={!left} onClick={() => gal.current!.click()}><Images size={20} strokeWidth={1.5} />{t('gallery')}</button></div>
        <p className="mute t-s">{t('pickText', { length })} {left > 0 && t('pickLeft', { n: left })}</p>{!left && <Alert>{t('pickNone')}</Alert>}
        {onWish && <button type="button" className="btn quiet full" style={{ marginTop: 20 }} onClick={() => { setPick(false); onWish() }}><Mic size={20} strokeWidth={1.5} />{t('wish')}</button>}
      </Sheet>
      {open && snap.total > 0 && <Progress up={up} upload={upload} onClose={() => { setOpen(false); if (!snap.active) up.clear() }} onMore={() => setPick(true)} />}
    </>
  )
  return { ask: () => setPick(true), show: () => setOpen(true), busy: snap.active, share: snap.bytes ? snap.sentBytes / snap.bytes : 0, ui }
}

function Progress({ up, upload, onClose, onMore }: { up: Uploader; upload: (start: () => void) => void; onClose: () => void; onMore: () => void }) {
  const s = useSyncExternalStore(up.subscribe, up.snapshot, up.snapshot), t = useTranslations('guest'), tc = useTranslations('common'), { album } = useAlbum(), ref = useRef<HTMLDialogElement>(null), text = useErrorText()
  const [all, setAll] = useState(false), more = useRef<HTMLDivElement>(null), head = useRef<HTMLHeadingElement>(null)
  // A retry takes its button away with the row, so focus goes to the heading, which stays and reads the new state.
  const retry = (ids: string[]) => { upload(() => ids.forEach((id) => up.retry(id))); head.current?.focus({ preventScroll: true }) }
  useEffect(() => { const d = ref.current!; if (!d.open) d.showModal() }, [])
  // "Show more" goes away once pressed, so focus moves to the first row it revealed instead of falling to the page.
  useEffect(() => { if (all) more.current?.focus() }, [all])
  const ok = s.done + s.duplicate, share = s.bytes ? s.sentBytes / s.bytes : 0, minutes = s.speed > 0 ? Math.round((s.bytes - s.sentBytes) / s.speed / 60) : null, { failed, retryable } = summarize(s.entries)
  return (
    <dialog ref={ref} className="up" aria-label={t('pickTitle')} onCancel={(e) => { e.preventDefault(); onClose() }}>
      <button type="button" className="icon" style={{ marginLeft: -12 }} aria-label={tc('close')} onClick={onClose}><X strokeWidth={1.5} /></button>
      {!s.active && ok > 0 && !failed.length && <svg className="up-done" viewBox="0 0 64 64" aria-hidden><circle cx="32" cy="32" r="30" pathLength={1} /><path d="M20 33l8.5 8.5L45 24" pathLength={1} /></svg>}
      <h1 ref={head} tabIndex={-1} className="d-l num" style={{ margin: '14px 0 10px' }} aria-live="polite">{s.active ? t.rich('uploading', { done: ok, total: s.total, i: (c) => <i>{c}</i> }) : !ok ? t('uploadNone') : failed.length ? t('uploadSomeTitle') : t('uploadedTitle')}</h1>
      <p className="mute t-l" style={{ marginBottom: 22 }}>{s.active ? (s.offline ? t('uploadOffline') : `${t('uploadingText')}${minutes !== null ? t('minutes', { n: minutes }) : ''}`) : <>{s.done > 0 && `${t('uploadedText', { n: s.done })}. `}{s.duplicate > 0 && `${t('uploadedDup', { n: s.duplicate })} `}{s.done > 0 && album.premoderate && album.viewer.role !== 'COUPLE' && t('uploadedPending')}</>}</p>
      {failed.length > 0 && <div className="stack-s" style={{ marginBottom: 20 }}>
        <div className="row between wrap" style={{ gap: 8 }}><p className="t-b num">{t('uploadNotAdded', { n: failed.length })}</p>{retryable.length > 1 && <button type="button" className="btn quiet" onClick={() => retry(retryable.map((e) => e.id))}>{t('uploadRetryAll')}</button>}</div>
        {shown(failed, all).map((e, i) => <div key={e.id} className="up-fail" ref={i === SHOWN ? more : undefined} tabIndex={i === SHOWN ? -1 : undefined}><div className="grow"><p className="ell">{e.name}</p><Alert>{text(e.error!)}</Alert></div>{retryable.includes(e) && <button type="button" className="link" onClick={() => retry([e.id])}>{tc('retry')}</button>}<button type="button" className="icon" aria-label={tc('close')} onClick={() => up.dismiss(e.id)}><X size={18} strokeWidth={1.5} /></button></div>)}
        {!all && failed.length > SHOWN && <button type="button" className="link" style={{ justifySelf: 'start' }} onClick={() => setAll(true)}>{t('uploadShowAll', { n: failed.length - SHOWN })}</button>}
      </div>}
      <div className="up-grid">{s.entries.filter((e) => e.state !== 'failed').slice(0, 120).map((e) => <Cell key={e.id} e={e} state={e.state} sent={e.sent} />)}</div>
      <div className="up-foot">
        {s.active && <><div className="bar" role="progressbar" aria-valuenow={Math.round(share * 100)} aria-valuemin={0} aria-valuemax={100} aria-label={t('uploadingText')}><i style={{ transform: `scaleX(${share})` }} /></div><p className="mute">{t('keepOpen')}</p></>}
        <div className="row" style={{ gap: 8 }}><button type="button" className="btn quiet grow" onClick={onMore}><Plus size={20} strokeWidth={1.5} />{t('addMore')}</button><button type="button" className="btn grow" onClick={onClose}>{t('toAlbum')}</button></div>
      </div>
    </dialog>
  )
}
function Cell({ e, state, sent }: { e: Entry; state: Entry['state']; sent: number }) {
  const url = useMemo(() => URL.createObjectURL(e.file), [e.file]), locale = useLocale(), [bad, setBad] = useState(false)
  useEffect(() => () => URL.revokeObjectURL(url), [url])
  return (
    <div className={`up-cell${state === 'done' || state === 'duplicate' ? '' : ' wait'}`}>
      {/* Only Safari can show HEIC, elsewhere the size stands in for the picture. */}
      {bad ? <span className="mute t-xs" style={{ position: 'absolute', inset: 10, overflow: 'hidden' }}>{e.name}<br />{bytes(e.size, locale)}</span> : e.mime.startsWith('video/') ? <video src={`${url}#t=0.1`} muted playsInline preload="metadata" onError={() => setBad(true)} /> : <img src={url} alt="" decoding="async" onError={() => setBad(true)} />}
      {(state === 'done' || state === 'duplicate') && <span className="ok"><Check size={15} strokeWidth={2} aria-hidden /></span>}
      {state === 'sending' && <div className="bar"><i style={{ transform: `scaleX(${e.size ? sent / e.size : 0})` }} /></div>}
    </div>
  )
}
