'use client'
import { Download, Mic, Pause, Play, Square, Trash2 } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import type { WishView } from '@app/shared'
import { api, ApiError } from '@/lib/api'
import { dayText, title } from '@/lib/format'
import { Avatar } from '@/ui/avatar'
import { Alert, Confirm, useAction, useErrorText, useToast } from '@/ui/controls'
import { Sheet } from '@/ui/sheet'
import { useAlbum } from './context'

const MAX = 60, BARS = 48, LIMIT = 3
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
/** One voice at a time: starting a recording stops the one that is playing. */
let playing: HTMLAudioElement | null = null

export function Player({ src, seconds, peaks }: { src: string; seconds: number; peaks: number[] }) {
  const t = useTranslations('guest'), el = useRef<HTMLAudioElement>(null), [on, setOn] = useState(false), [at, setAt] = useState(0), toast = useToast(), text = useErrorText()
  useEffect(() => { const a = el.current; return () => { a?.pause(); if (playing === a) playing = null } }, [])
  useEffect(() => { if (!on) return; let f = 0; const tick = () => { setAt(el.current?.currentTime ?? 0); f = requestAnimationFrame(tick) }; f = requestAnimationFrame(tick); return () => cancelAnimationFrame(f) }, [on])
  const toggle = () => { const a = el.current!; if (!a.paused) { a.pause(); return } if (playing && playing !== a) playing.pause(); playing = a; a.play().catch(() => toast(text('server_error'))) }
  const seek = (s: number) => { const v = Math.max(0, Math.min(seconds, s)); el.current!.currentTime = v; setAt(v) }
  const point = (e: PointerEvent<HTMLDivElement>) => { if (e.type === 'pointermove' && !e.buttons) return; const b = e.currentTarget.getBoundingClientRect(); seek(((e.clientX - b.left) / b.width) * seconds) }
  const keys = (e: KeyboardEvent) => { const d = { ArrowRight: 5, ArrowUp: 5, ArrowLeft: -5, ArrowDown: -5, Home: -seconds, End: seconds }[e.key]; if (d) { e.preventDefault(); seek(at + d) } }
  return <div className="voice">
    <audio ref={el} src={src} preload="none" onPlay={() => setOn(true)} onPause={() => setOn(false)} onEnded={() => { setOn(false); setAt(0) }} />
    <button type="button" className="voice-b" aria-label={t(on ? 'wishPause' : 'wishPlay')} onClick={toggle}>{on ? <Pause size={20} strokeWidth={1.5} /> : <Play size={20} strokeWidth={1.5} style={{ marginLeft: 2 }} />}</button>
    <div className="wave" role="slider" tabIndex={0} aria-label={t('wishSeek')} aria-valuemin={0} aria-valuemax={seconds} aria-valuenow={Math.round(at)} aria-valuetext={clock(at)} onPointerDown={point} onPointerMove={point} onKeyDown={keys}><Bars peaks={peaks} share={at / seconds} /></div>
    <span className="num t-s mute" aria-hidden>{clock(on || at ? at : seconds)}</span>
  </div>
}
const Bars = ({ peaks, share }: { peaks: number[]; share: number }) => <>{peaks.map((p, i) => <i key={i} data-on={i / peaks.length < share || undefined} style={{ height: `${Math.max(6, p)}%` }} />)}</>

/** Chrome and Firefox record Opus, Safari records AAC. The server turns both into one format. */
const pickMime = () => ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'].find((m) => MediaRecorder.isTypeSupported(m))
function useRecorder(onDone: (r: Take) => void) {
  const [state, setState] = useState<'idle' | 'asking' | 'on'>('idle'), [levels, setLevels] = useState<number[]>([]), [seconds, setSeconds] = useState(0)
  const stopper = useRef<((keep: boolean) => void) | null>(null), alive = useRef(true), done = useRef(onDone); done.current = onDone
  useEffect(() => { alive.current = true; return () => { alive.current = false; stopper.current?.(false) } }, [])
  const start = async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') throw new ApiError('mic_blocked', 0)
    setState('asking')
    let stream: MediaStream
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }) } catch { setState('idle'); throw new ApiError('mic_blocked', 0) }
    if (!alive.current) { stream.getTracks().forEach((x) => x.stop()); return } // the sheet was closed while the browser was asking
    playing?.pause()
    const mime = pickMime(), rec = new MediaRecorder(stream, { ...(mime ? { mimeType: mime } : {}), audioBitsPerSecond: 64_000 }), parts: Blob[] = [], ctx = new AudioContext(), an = ctx.createAnalyser(), buf = new Uint8Array(512), heard: number[] = []
    an.fftSize = 512; ctx.createMediaStreamSource(stream).connect(an)
    const t0 = performance.now(); let keep = true, ended = 0, peak = 0
    const timer = setInterval(() => {
      an.getByteTimeDomainData(buf)
      let sum = 0; for (const v of buf) sum += (v - 128) ** 2
      peak = Math.max(peak, Math.min(100, Math.sqrt(sum / buf.length) * 3))
      const s = (performance.now() - t0) / 1000
      setSeconds(s)
      if (heard.length < s * 5) { heard.push(Math.round(peak)); peak = 0; setLevels(heard.slice(-BARS)) }
      if (s >= MAX) stop(true)
    }, 50)
    const stop = (k: boolean) => { if (rec.state === 'inactive') return; keep = k; ended = (performance.now() - t0) / 1000; rec.stop() }
    stopper.current = stop
    rec.ondataavailable = (e) => { if (e.data.size) parts.push(e.data) }
    rec.onstop = () => {
      clearInterval(timer); stream.getTracks().forEach((x) => x.stop()); void ctx.close(); stopper.current = null
      if (!alive.current) return
      setState('idle'); setLevels([]); setSeconds(0)
      if (!keep) return
      const n = Math.max(1, heard.length), peaks = Array.from({ length: BARS }, (_, i) => heard[Math.floor((i / BARS) * n)] ?? 0), top = Math.max(...peaks, 1)
      done.current({ blob: new Blob(parts, { type: rec.mimeType || mime }), seconds: Math.min(MAX, Math.max(1, ended)), peaks: peaks.map((p) => (p / top) * 100) })
    }
    // A call or a lost headset ends the track: what was said until then is kept.
    stream.getTracks()[0]!.onended = () => stop(true)
    rec.start(1000)
    setState('on')
  }
  return { state, levels, seconds, start, stop: () => stopper.current?.(true) }
}
interface Take { blob: Blob; seconds: number; peaks: number[] }
/** A ready file from another app: the length is unknown until the browser reads it. */
const readFile = (f: File) => new Promise<Take>((ok, no) => { if (f.size > 8e6) return no(new ApiError('too_large', 0)); const a = new Audio(), u = URL.createObjectURL(f), end = () => URL.revokeObjectURL(u); a.onloadedmetadata = () => { end(); ok({ blob: f, seconds: Number.isFinite(a.duration) ? Math.min(MAX, Math.max(1, a.duration)) : MAX, peaks: Array.from({ length: BARS }, () => 40) }) }; a.onerror = () => { end(); no(new ApiError('wish_broken', 0)) }; a.src = u })

export function WishSheet({ open, onClose }: { open: boolean; onClose: () => void }) { const t = useTranslations('guest'); return <Sheet open={open} onClose={onClose} label={t('wish')}><Recorder onClose={onClose} /></Sheet> }
function Recorder({ onClose }: { onClose: () => void }) {
  const { album, base } = useAlbum(), t = useTranslations('guest'), tc = useTranslations('common'), l = useLocale(), a = useAction(), file = useRef<HTMLInputElement>(null)
  const [take, setTake] = useState<(Take & { url: string }) | null>(null), [sent, setSent] = useState(false), [list, setList] = useState<WishView[]>([])
  const keep = (r: Take) => setTake({ ...r, url: URL.createObjectURL(r.blob) }), rec = useRecorder(keep), on = rec.state === 'on'
  useEffect(() => { const u = take?.url; return () => { if (u) URL.revokeObjectURL(u) } }, [take])
  const load = useCallback(() => api<WishView[]>('GET', `${base}/wishes`).then((r) => setList(r.filter((w) => w.mine)), () => {}), [base])
  useEffect(() => { void load() }, [load])
  const waiting = list.some((w) => w.status === 'PROCESSING')
  useEffect(() => { if (!waiting) return; const i = setInterval(() => void load(), 2000); return () => clearInterval(i) }, [waiting, load])
  const send = () => a.run(async () => { await api('POST', `${base}/wishes`, take!.blob); setTake(null); setSent(true); await load() })
  const remove = (id: string) => a.run(async () => { await api('DELETE', `${base}/wishes/${id}`); await load() })
  const full = list.filter((w) => w.status !== 'FAILED').length >= LIMIT, begin = () => void a.run(async () => { setSent(false); await rec.start() })
  return <div className="stack rec">
    {sent && !take && !on ? <div className="stack-s" role="status"><svg className="up-done" viewBox="0 0 64 64" aria-hidden><circle cx="32" cy="32" r="30" pathLength={1} /><path d="M20 33l8.5 8.5L45 24" pathLength={1} /></svg><h2 className="d-m">{t('wishSent')}</h2><p className="mute">{t('wishSentText', { names: title(album, l) })}</p></div>
      : <div className="stack-s"><h2 className="d-m">{t('wish')}</h2><p className="mute">{t('wishText')}</p></div>}
    {take ? <><Player key={take.url} src={take.url} seconds={take.seconds} peaks={take.peaks} />{a.error && <Alert>{a.error}</Alert>}<div className="row" style={{ gap: 8 }}><button type="button" className="btn quiet" disabled={a.busy} onClick={() => setTake(null)}>{t('wishAgain')}</button><button type="button" className="btn grow" aria-busy={a.busy} onClick={() => void send()}>{tc('send')}</button></div></>
      : sent && !on ? <div className="row" style={{ gap: 8 }}>{!full && <button type="button" className="btn quiet" onClick={begin}>{t('wishMore')}</button>}<button type="button" className="btn grow" onClick={onClose}>{tc('done')}</button></div>
      : full && !on ? <Alert>{t('wishFull')}</Alert>
      : <><div className="rec-in"><p className="rec-t num" aria-hidden>{clock(rec.seconds)}</p><div className="wave live" aria-hidden><Bars peaks={[...Array.from({ length: BARS - rec.levels.length }, () => 0), ...rec.levels]} share={on ? 1 : 0} /></div>
        <button type="button" className={`rec-b${on ? ' on' : ''}`} aria-label={t(on ? 'wishStop' : 'wishRecord')} aria-busy={rec.state === 'asking'} onClick={() => (on ? rec.stop() : begin())}>{on ? <Square size={24} strokeWidth={1.5} fill="currentColor" /> : <Mic size={30} strokeWidth={1.5} />}</button><p className="t-s mute" aria-live="polite">{t(on ? 'wishStop' : 'wishRecord')}</p></div>
        {a.error && <Alert>{a.error}</Alert>}{!on && <button type="button" className="link" style={{ justifySelf: 'center' }} onClick={() => file.current!.click()}>{t('wishFile')}</button>}</>}
    <input ref={file} type="file" accept="audio/*" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void a.run(async () => keep(await readFile(f))) }} />
    {!take && !on && list.length > 0 && <div className="rec-list"><h3 className="t-b">{t('wishMine')}</h3>{list.map((w) => <div className="row" key={w.id} style={{ gap: 4 }}><div className="grow">{w.status === 'READY' ? <Player src={`/api${base}/wishes/${w.id}/audio`} seconds={w.seconds} peaks={w.peaks} /> : w.status === 'PROCESSING' ? <p className="mute">{t('wishSaving')}</p> : <Broken />}</div><Confirm className="icon rec-x" ask={tc('sure')} onConfirm={() => void remove(w.id)}><Trash2 size={20} strokeWidth={1.5} aria-label={tc('delete')} /></Confirm></div>)}</div>}
  </div>
}
function Broken() { const text = useErrorText(); return <Alert>{text('wish_broken')}</Alert> }

/** The couple's side: every voice in one place. */
export function Wishes() {
  const { album, base, setAlbum } = useAlbum(), t = useTranslations('guest'), tc = useTranslations('common'), l = useLocale(), toast = useToast(), text = useErrorText(), [rows, setRows] = useState<WishView[] | null>(null)
  const [fail, setFail] = useState<string | null>(null), [busy, setBusy] = useState(false), [tries, setTries] = useState(0), has = useRef(false)
  // A failure before any voices are shown stays on screen with a retry; later ones only toast over the list. A new load does not clear it, only an answer does, and an older answer never overwrites a newer one.
  useEffect(() => {
    let ignore = false
    api<WishView[]>('GET', `${base}/wishes`).then((r) => { if (ignore) return; has.current = true; setFail(null); setRows(r.filter((w) => w.status === 'READY')) }, (e) => { if (ignore) return; if (has.current) toast(text(e)); else setFail(text(e)) }).finally(() => { if (!ignore) setBusy(false) })
    return () => { ignore = true }
  }, [base, album.version, tries, toast, text])
  // The block stays in place while the retry runs, so focus stays on its button.
  if (!rows) return fail ? <div className="page"><div className="empty" aria-busy={busy}><p className="t-l mute" role="alert">{fail}</p><button type="button" className="btn quiet" aria-busy={busy} onClick={() => { if (busy) return; setBusy(true); setTries((n) => n + 1) }}>{tc('retry')}</button></div></div>
    : <div className="page stack" aria-hidden>{[1, 2, 3].map((i) => <div className="sk" key={i} style={{ height: 88 }} />)}</div>
  if (!rows.length) return <div className="page"><div className="empty"><h2 className="d-l">{t('wishEmpty')}</h2><p className="t-l mute">{t('wishEmptyText')}</p></div></div>
  const remove = (id: string) => void api('DELETE', `${base}/wishes/${id}`).then(() => { setRows((r) => r!.filter((w) => w.id !== id)); setAlbum((x) => ({ ...x, wishes: { ...x.wishes, count: x.wishes.count - 1 } })); toast(t('deleted')) }, (e) => toast(text(e)))
  return <div className="page wishes"><div className="row between wrap" style={{ padding: '12px 0 28px', gap: 20 }}><div className="stack-s"><h2 className="d-l num">{t.rich('wishCount', { n: rows.length, i: (c) => <i>{c}</i> })}</h2><p className="mute">{t('wishCoupleText')}</p></div><a className="btn quiet" href={`/api${base}/wishes/all.zip`} download><Download size={20} strokeWidth={1.5} />{t('wishAll')}</a></div>
    <ul>{rows.map((w) => <li key={w.id}><div className="row between"><p className="byline"><Avatar name={w.author} animal={w.animal} nicknames={album.nicknames} /><b className="d-m">{w.author ?? tc('guest')}</b> <span className="mute t-s num">{dayText(w.at, l)}</span></p><span className="row" style={{ gap: 0, marginRight: -10 }}><a className="icon" href={`/api${base}/wishes/${w.id}/audio`} download aria-label={`${tc('download')}, ${w.author ?? tc('guest')}`}><Download size={20} strokeWidth={1.5} /></a><Confirm className="icon rec-x" ask={tc('sure')} onConfirm={() => remove(w.id)}><Trash2 size={20} strokeWidth={1.5} aria-label={tc('delete')} /></Confirm></span></div><Player src={`/api${base}/wishes/${w.id}/audio`} seconds={w.seconds} peaks={w.peaks} /></li>)}</ul></div>
}
