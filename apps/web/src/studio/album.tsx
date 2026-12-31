'use client'
import Link from 'next/link'
import { Check, Circle, QrCode, Upload } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { FILTER_MAX_WIDTH, guestLabels } from '@/guest/filter'
import { api } from '@/lib/api'
import { sortGuests } from '@/lib/guest-order'
import { intoView } from '@/lib/into-view'
import { imageUrl, useConfig } from '@/lib/config'
import { dayText, localClock, num } from '@/lib/format'
import { ACCEPT } from '@/lib/uploader'
import { Avatar } from '@/ui/avatar'
import { Confirm, Field, Select, useErrorText, useToast } from '@/ui/controls'
import { Sheet } from '@/ui/sheet'
import { Title } from './albums'
import { Grid } from './grid'
import { MoveCard, MoveSheet, moving } from './move'
import { EventPass } from './pass'
import { AlbumSettings } from './settings'
import { CardSheet } from './card'
import { Interrupted, keepRoots } from './resume'
import { isHost } from './kind'
import { InviteSheet, QrActions } from './share'
import { QrLookSheet, qrV } from './qr-look'
import { useStudio } from './shell'
import type { AlbumFull, PhotoRow } from './types'
import type { Animal } from '@app/shared'

type Tab = 'photographer' | 'guests' | 'pending' | 'selection' | 'comments' | 'reports' | 'hidden' | 'settings'
const LABEL = { photographer: 'tabPhotographer', guests: 'tabGuests', pending: 'tabPending', selection: 'tabSelection', comments: 'tabComments', reports: 'tabReports', hidden: 'tabHidden', settings: 'tabSettings' } as const

/** Folders dropped from the desktop arrive as a tree. */
async function dropped(dt: DataTransfer): Promise<File[]> {
  const out: File[] = [], roots = [...dt.items].map((i) => i.webkitGetAsEntry?.()).filter((e): e is FileSystemEntry => !!e)
  if (!roots.length) return [...dt.files]
  const walk = async (e: FileSystemEntry): Promise<void> => {
    if (e.isFile) { out.push(await new Promise<File>((ok, no) => (e as FileSystemFileEntry).file(ok, no))); return }
    const reader = (e as FileSystemDirectoryEntry).createReader()
    for (;;) { const some = await new Promise<FileSystemEntry[]>((ok, no) => reader.readEntries(ok, no)); if (!some.length) break; for (const x of some) await walk(x) }
  }
  for (const e of roots) await walk(e)
  return out.filter((f) => !f.name.startsWith('.') && !/^(Thumbs\.db|desktop\.ini)$/i.test(f.name))
}

export function AlbumPage({ initial, tab: wanted, paid = false }: { initial: AlbumFull; tab?: string; paid?: boolean }) {
  const [a, setA] = useState(initial), { uploader, me } = useStudio(), host = isHost(me), t = useTranslations('studio'), l = useLocale(), toast = useToast(), text = useErrorText(), path = `/studio/albums/${a.id}`
  // The couple's picks feed a photographer's retouching and Lightroom; a host sees the tab only once there are picks.
  const tabs = (Object.keys(LABEL) as Tab[]).filter((x) => (x !== 'pending' || a.premoderate || a.counts.pending > 0) && (x !== 'selection' || !host || a.counts.selected > 0)), [tab, setTab] = useState<Tab>(tabs.includes(wanted as Tab) ? (wanted as Tab) : 'photographer')
  const [invite, setInvite] = useState(false), [qr, setQr] = useState(false), [move, setMove] = useState(false), [card, setCard] = useState(false), [look, setLook] = useState(false), [over, setOver] = useState(false), input = useRef<HTMLInputElement>(null), [tick, setTick] = useState(0)
  const reload = useCallback(async () => { setA(await api<AlbumFull>('GET', path)); setTick((n) => n + 1) }, [path])
  useEffect(() => setA(initial), [initial])
  // While files arrive the grid catches up every few seconds, without a request per file.
  const up = uploader(a.id), [busy, setBusy] = useState(false)
  useEffect(() => { const on = () => setBusy(up.snapshot().active); on(); return up.subscribe(on) }, [up])
  const going = busy || a.counts.processing > 0 || moving(a), fast = moving(a)
  useEffect(() => { if (!going) return; const i = setInterval(() => void reload().catch(() => {}), fast ? 1500 : 4000); return () => clearInterval(i) }, [going, fast, reload])
  const add = (files: File[]) => { if (files.length) { up.add(files); if (tab !== 'photographer') go('photographer') } }
  const go = (x: Tab) => { setTab(x); history.replaceState(null, '', `?tab=${x}`) }
  const count = { photographer: a.counts.photographer, guests: a.counts.guests, pending: a.counts.pending, selection: a.counts.selected, comments: a.counts.comments, reports: a.counts.reports, hidden: 0, settings: 0 }
  const announce = (stage: 'PEEK' | 'FULL') => void api<{ sent: number }>('POST', `${path}/announce`, { stage }).then((r) => { toast(t('announced', { n: r.sent })); void reload() }, (e) => toast(text(e)))
  // The cover is not asked when the album is made: once there are photos, one quiet line says how to choose it.
  const cover = () => { go('photographer'); toast(t('coverHow')) }
  const next = [[a.checklist.peek, 'nextPeek', () => input.current!.click()], [a.checklist.couple, host ? 'partnerShare' : 'nextCouple', () => setInvite(true)], ...(a.counts.photographer > 0 ? [[!!a.coverId, 'nextCover', cover]] : []), ...(a.facesAvailable ? [[a.checklist.faces, 'nextFaces', () => go('settings')]] : [])] as [boolean, 'nextPeek', () => void][]
  return (
    <div onDragEnter={(e) => { if (e.dataTransfer.types.includes('Files')) setOver(true) }} onDragOver={(e) => e.preventDefault()} onDragLeave={(e) => { if (!e.relatedTarget) setOver(false) }} onDrop={(e) => { e.preventDefault(); setOver(false); keepRoots(a.id, e.dataTransfer); void dropped(e.dataTransfer).then(add) }}>
      <div className="st-title"><div className="stack-s"><h1 className="d-l"><Title a={a} l={l} /></h1><p className="mute num">{dayText(a.eventDate, l)}{a.counts.processing > 0 && `, ${t('processing', { n: a.counts.processing })}`}</p></div><div className="st-actions"><a className="btn quiet" href={a.link} target="_blank" rel="noopener">{t('asGuest')}</a><button type="button" className="btn quiet st-qr" onClick={() => setQr(true)}><QrCode size={20} strokeWidth={1.5} />{t('qrOpen')}</button><button type="button" className="btn" onClick={() => input.current!.click()}><Upload size={20} strokeWidth={1.5} />{t('upload')}</button></div></div>
      <input ref={input} type="file" multiple hidden accept={ACCEPT} data-testid="files" onChange={(e) => { add([...(e.target.files ?? [])]); e.target.value = '' }} />
      <div className="tabs" role="tablist" style={{ marginBottom: 20 }}>{tabs.map((x) => <button type="button" role="tab" className="tab" key={x} aria-selected={tab === x} ref={tab === x ? intoView : undefined} onClick={() => go(x)}>{t(LABEL[x])}{count[x] > 0 && <span className="num" style={{ fontWeight: 400 }}>{num(count[x], l)}</span>}</button>)}</div>
      <div className="two"><div style={{ minWidth: 0 }}><Interrupted id={a.id} up={up} busy={busy} onFiles={add} onPick={() => input.current!.click()} /><MoveCard key={a.import?.id} a={a} onChange={reload} onAgain={() => setMove(true)} />
        {(tab === 'photographer' || tab === 'guests' || tab === 'pending' || tab === 'hidden') && <Photos key={tab} a={a} filter={tab} tick={tick} onChange={reload} onAdd={() => input.current!.click()} onCard={() => setCard(true)} onMove={moving(a) ? undefined : () => setMove(true)} />}
        {tab === 'selection' && <Selection a={a} onChange={reload} onInvite={() => setInvite(true)} />}{tab === 'comments' && <Comments a={a} onChange={reload} />}{tab === 'reports' && <Reports a={a} onChange={reload} />}
        {tab === 'settings' && <AlbumSettings a={a} onChange={reload} />}</div>
        <aside className="aside">
          <div className="stack-s"><div className="qrbox"><img src={`/api/studio/albums/${a.id}/qr.svg${qrV(a)}`} alt={a.link} /></div><QrActions album={a} onInvite={() => setInvite(true)} onLook={() => setLook(true)} /><a className="link" href={a.live} target="_blank" rel="noopener">{t('live')}</a>{!moving(a) && !(tab === 'photographer' && a.counts.photographer === 0) && <button type="button" className="link" onClick={() => setMove(true)}>{t('move')}</button>}</div>
          <EventPass a={a} paid={paid} onChange={reload} />
          {next.some(([d]) => !d) && <div><h2 className="t-b" style={{ marginBottom: 4 }}>{t('nextTitle')}</h2><div className="links">{next.map(([d, k, act]) => d ? <p key={k} className="row mute" style={{ minHeight: 44, gap: 8 }}><Check size={18} strokeWidth={1.5} aria-label={t('done')} />{t(k)}</p> : <button type="button" key={k} className="link" style={{ gap: 8 }} onClick={act}><Circle size={18} strokeWidth={1.5} aria-hidden />{t(k)}</button>)}</div></div>}
          {a.counts.photographer > 0 && a.stage !== 'FULL' && <div className="stack-s"><h2 className="t-b">{t('announceTitle')}</h2><p className="mute t-s">{t(host ? 'announceTextHost' : 'announceText')}</p>{a.stage === 'BEFORE' && <Confirm className="btn quiet full" ask={t(host ? 'announceAskHost' : 'announceAsk')} onConfirm={() => announce('PEEK')}>{t('announcePeek')}</Confirm>}<Confirm className="btn quiet full" ask={t(host ? 'announceAskHost' : 'announceAsk')} onConfirm={() => announce('FULL')}>{t('announceFull')}</Confirm></div>}
          <div><h2 className="t-b" style={{ marginBottom: 8 }}>{t('allTime')}</h2>{([['stViews', a.stats.views], ['stVisitors', a.stats.visitors], ['stUploads', a.stats.uploads], ['stWishes', a.counts.wishes], ['stSearches', a.stats.searches], ...(host ? [] : [['stLeads', a.stats.leads], ['stWon', a.stats.won]] as const)] as const).map(([k, v]) => <p className="kv" key={k}><span className="mute">{t(k)}</span><span className="num">{num(v, l)}</span></p>)}{!host && <Link className="link" href={`/${l}/studio/report`}>{t('reportAll')}</Link>}</div>
        </aside></div>
      {over && <div className="drop"><p className="d-l">{t('dropHere')}</p></div>}
      {/* Below 1100 px the aside comes after the photos, so the QR opens from the header. Before the invite sheet: closing this one first returns focus to its button. */}
      <Sheet open={qr} onClose={() => setQr(false)} label={t('qrOpen')}><div className="stack qr-sheet"><h2 className="d-m">{t('qrOpen')}</h2><div className="qrbox" style={{ width: 'min(260px,70vw)', padding: 0 }}><img src={`/api/studio/albums/${a.id}/qr.svg${qrV(a)}`} alt={a.link} /></div><QrActions album={a} onInvite={() => { setQr(false); setInvite(true) }} onLook={() => { setQr(false); setLook(true) }} /><a className="link" href={a.live} target="_blank" rel="noopener">{t('live')}</a></div></Sheet>
      <QrLookSheet album={a} open={look} onClose={() => setLook(false)} onSaved={() => void reload()} />
      <MoveSheet a={a} open={move} onClose={() => setMove(false)} onChange={reload} />
      <InviteSheet album={a} open={invite} onClose={() => setInvite(false)} onChange={() => void reload()} onReset={() => { toast(t('inviteResetDone')); void reload() }} />
      <CardSheet album={a} open={card} onClose={() => setCard(false)} />
    </div>
  )
}
const Empty = ({ title, text, children }: { title: string; text?: string; children?: ReactNode }) => <div className="empty"><h2 className="d-l" style={{ fontSize: 'clamp(34px,4vw,48px)' }}>{title}</h2>{text && <p className="t-l mute">{text}</p>}{children}</div>
const Loading = () => <div className="stack" aria-hidden><div className="sk" style={{ height: 168 }} /><div className="sk" style={{ height: 168 }} /></div>
type Fail = { error: string | null; busy: boolean; retry: () => void }
/** Until the first rows arrive: grey blocks, or the error with a retry that stays in place (and keeps focus) while it runs. */
function Wait({ fail: { error, busy, retry } }: { fail: Fail }) {
  const tc = useTranslations('common')
  return error ? <div className="empty" aria-busy={busy}><p className="t-l mute" role="alert">{error}</p><button type="button" className="btn quiet" aria-busy={busy} onClick={retry}>{tc('retry')}</button></div> : <Loading />
}
/** Rows of one tab. A failure before any rows are shown is kept for the tab to show; later ones only toast over the rows already there. Only a retry clears it. */
function useRows<T>(path: string, tick = 0) {
  const [rows, set] = useState<T | null>(null), [error, setError] = useState<string | null>(null), [busy, setBusy] = useState(false), has = useRef(false), toast = useToast(), text = useErrorText()
  const load = useCallback(() => api<T>('GET', path).then((v) => { has.current = true; set(v); return true }, (e) => { if (has.current) toast(text(e)); else setError(text(e)); return false }), [path, toast, text])
  useEffect(() => { void load() }, [load, tick])
  const retry = () => { if (busy) return; setBusy(true); void load().then((ok) => { if (ok) setError(null) }).finally(() => setBusy(false)) }
  return [rows, load, { error, busy, retry }] as const
}

/** Guests who own at least one of these rows, in the couple's filter order. Built on the client: the rows are already loaded. */
function guestsOf(rows: PhotoRow[], locale: string) {
  const by = new Map<string, { id: string; name: string | null; count: number }>()
  for (const r of rows) if (r.guestId) { const g = by.get(r.guestId); by.set(r.guestId, { id: r.guestId, name: r.author, count: (g?.count ?? 0) + 1 }) }
  return sortGuests([...by.values()], locale)
}
function GuestFilter({ rows, value, onChange }: { rows: PhotoRow[]; value: string; onChange: (guestId: string) => void }) {
  const t = useTranslations('studio'), l = useLocale(), guests = useMemo(() => guestsOf(rows, l), [rows, l])
  // One guest leaves nothing to choose; a chosen guest keeps the control so it can be cleared.
  if (guests.length < 2 && !value) return null
  const labels = guestLabels(guests, t('guestNameless'), (n) => t('guestNamelessN', { n }))
  return <div style={{ maxWidth: FILTER_MAX_WIDTH, marginBottom: 16 }}><Select label={t('guestFilter')} value={value} onChange={(e) => onChange(e.target.value)}><option value="">{t('guestFilterAll')}</option>{guests.map((g) => <option key={g.id} value={g.id}>{`${labels.get(g.id)} (${num(g.count, l)})`}</option>)}</Select></div>
}

function Photos({ a, filter, tick, onChange, onAdd, onCard, onMove }: { a: AlbumFull; filter: 'photographer' | 'guests' | 'pending' | 'hidden'; tick: number; onChange: () => Promise<void>; onAdd: () => void; onCard: () => void; onMove?: () => void }) {
  const t = useTranslations('studio'), tc = useTranslations('common'), toast = useToast(), text = useErrorText(), path = `/studio/albums/${a.id}`, [rows, load, fail] = useRows<PhotoRow[]>(`${path}/photos?filter=${filter}`, tick), [picked, setPicked] = useState<Set<string>>(new Set()), [reason, setReason] = useState(''), [guest, setGuest] = useState('')
  const byGuest = filter !== 'photographer'
  // After moderation the chosen guest may have no photos left in this view; fall back to everyone.
  const chosen = byGuest && guest && rows?.some((r) => r.guestId === guest) ? guest : ''
  const shown = useMemo(() => (rows && chosen ? rows.filter((r) => r.guestId === chosen) : rows), [rows, chosen])
  const choose = (id: string) => { setGuest(id); setPicked(new Set()) }
  const act = async (action: 'APPROVE' | 'HIDE' | 'DELETE') => { try { const ids = [...picked]; for (let i = 0; i < ids.length; i += 500) await api('POST', `${path}/moderate`, { target: 'PHOTO', ids: ids.slice(i, i + 500), action, reason: reason || null }); setPicked(new Set()); setReason(''); await onChange(); await load() } catch (e) { toast(text(e)) } }
  if (!rows || !shown) return <Wait fail={fail} />
  if (!rows.length) return filter === 'photographer' ? <Empty title={t('emptyPhotos')} text={t('emptyPhotosText')}><button type="button" className="btn" onClick={onAdd}>{t('upload')}</button>{onMove && <button type="button" className="link" onClick={onMove}>{t('move')}</button>}</Empty> : filter === 'guests' ? <Empty title={t('emptyGuests')} text={t('emptyGuestsText')}><button type="button" className="btn" onClick={onCard}>{t('cardOpen')}</button></Empty> : <Empty title={t(filter === 'pending' ? 'emptyPending' : 'emptyHidden')} />
  return <>{byGuest && <GuestFilter rows={rows} value={chosen} onChange={choose} />}<Grid items={shown.map((p) => ({ ...p, tag: p.visibility === 'HIDDEN' && filter !== 'hidden' ? t('tabHidden') : p.visibility === 'PENDING' && filter !== 'pending' ? t('tabPending') : p.author }))} picked={picked} setPicked={setPicked} />
    {picked.size > 0 && <div className="dock" role="toolbar"><span className="num t-b">{t('selected', { n: picked.size })}</span><button type="button" className="link" onClick={() => setPicked(picked.size === shown.length ? new Set() : new Set(shown.map((r) => r.id)))}>{t(picked.size === shown.length ? 'clear' : 'selectAll')}</button><input className="input" style={{ width: 'min(260px,100%)' }} aria-label={t('reason')} placeholder={t('reason')} title={t('reasonHint')} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} /><span className="grow" />
      {picked.size === 1 && !rows.find((r) => picked.has(r.id))?.video && <button type="button" className="btn quiet" onClick={() => void api('PUT', path, { coverId: [...picked][0] }).then(() => { toast(t('coverSet')); setPicked(new Set()); void onChange() }, (e) => toast(text(e)))}>{t('setCover')}</button>}
      {filter !== 'photographer' && <button type="button" className="btn" onClick={() => void act('APPROVE')}>{tc(filter === 'pending' ? 'approve' : 'show')}</button>}{filter !== 'hidden' && <button type="button" className="btn quiet" onClick={() => void act('HIDE')}>{tc('hide')}</button>}<Confirm ask={tc('sure')} onConfirm={() => void act('DELETE')}>{tc('delete')}</Confirm></div>}</>
}
function Selection({ a, onChange, onInvite }: { a: AlbumFull; onChange: () => Promise<void>; onInvite: () => void }) {
  const host = isHost(useStudio().me), t = useTranslations('studio'), tg = useTranslations('guest'), l = useLocale(), toast = useToast(), text = useErrorText(), path = `/studio/albums/${a.id}/selection`, [d, load, fail] = useRows<{ sentAt: string | null; limit: number; items: { id: string; k: string; r: number; h: string | null; name: string; note: string | null }[] }>(path), [picked, setPicked] = useState<Set<string>>(new Set()), { media } = useConfig()
  if (!d) return <Wait fail={fail} />
  if (!d.items.length) return <Empty title={t('emptySelection')} text={t('emptySelectionText', { limit: d.limit })}>{!a.counts.couple && <button type="button" className="btn" onClick={onInvite}>{t(host ? 'partnerShare' : 'inviteCouple')}</button>}</Empty>
  const notes = d.items.filter((i) => i.note)
  return <div className="stack-l"><div className="row between wrap"><div><h2 className="d-l num">{tg.rich('pickCount', { n: d.items.length, limit: d.limit, i: (c) => <i>{c}</i> })}</h2><p className="mute num" style={{ marginTop: 8 }}>{d.sentAt ? t('selectionSent', { date: dayText(d.sentAt, l) }) : t('selectionDraft')}</p>{!host && <p style={{ marginTop: 8 }}><Link className="link" href={`/${l}/studio/settings#lightroom`}>{t('lrFromSelection')}</Link></p>}</div><div className="st-actions">{!host && <a className="btn" href={`/api${path}/export?format=txt`}>{t('exportLr')}</a>}<a className={host ? 'btn' : 'btn quiet'} href={`/api${path}/export?format=csv`}>{t('exportCsv')}</a>{d.sentAt && <button type="button" className="btn quiet" onClick={() => void api('PUT', `${path}/reopen`).then(async () => { await load(); await onChange() }, (e) => toast(text(e)))}>{t('reopen')}</button>}</div></div>
    {notes.length > 0 && <div>{notes.map((n) => <div className="row-li" key={n.id}><div className="pic"><img src={imageUrl(media, n.k, 't')} alt={n.name} style={{ width: '100%', height: '100%', objectFit: 'cover' }} /></div><div><p>{n.note}</p><p className="mute t-s">{n.name}</p></div></div>)}</div>}
    <Grid items={d.items.map((i) => ({ ...i, tag: i.name }))} picked={picked} setPicked={setPicked} /></div>
}
function Comments({ a, onChange }: { a: AlbumFull; onChange: () => Promise<void> }) {
  const t = useTranslations('studio'), tc = useTranslations('common'), tg = useTranslations('guest'), l = useLocale(), path = `/studio/albums/${a.id}`, [rows, load, fail] = useRows<{ id: string; body: string; at: string; visibility: string; author: string | null; animal: Animal | null; role: string; photo: { id: string; k: string } }[]>(`${path}/comments`), { media } = useConfig(), toast = useToast(), text = useErrorText()
  const act = (id: string, action: string) => void api('POST', `${path}/moderate`, { target: 'COMMENT', ids: [id], action, reason: null }).then(async () => { await load(); await onChange() }, (e) => toast(text(e)))
  if (!rows) return <Wait fail={fail} />
  if (!rows.length) return <Empty title={t('emptyComments')} />
  return <div>{rows.map((c) => <div className="row-li" key={c.id}><a className="pic" href={`${a.link}?p=${c.photo.id}`} target="_blank" rel="noopener"><img src={imageUrl(media, c.photo.k, 't')} alt={tg('altPhotographer')} loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /></a><div style={{ minWidth: 0, opacity: c.visibility === 'VISIBLE' ? 1 : 0.6 }}><p className="row wrap" style={{ gap: 8 }}><Avatar name={c.author} animal={c.animal} nicknames={a.nicknames} size="sm" /><b className="t-b">{c.author ?? (c.role === 'COUPLE' ? tg('coupleRole') : tc('guest'))}</b><span className="mute num t-s">{localClock(c.at, l)}{c.visibility !== 'VISIBLE' && `, ${tg('hidden').toLowerCase()}`}</span></p><p style={{ overflowWrap: 'anywhere' }}>{c.body}</p></div><div className="st-actions" style={{ gap: 20 }}><button type="button" className="link" onClick={() => act(c.id, c.visibility === 'VISIBLE' ? 'HIDE' : 'APPROVE')}>{tc(c.visibility === 'VISIBLE' ? 'hide' : 'show')}</button><Confirm className="link" ask={tc('sure')} onConfirm={() => act(c.id, 'DELETE')}>{tc('delete')}</Confirm></div></div>)}</div>
}
function Reports({ a, onChange }: { a: AlbumFull; onChange: () => Promise<void> }) {
  const t = useTranslations('studio'), tc = useTranslations('common'), tg = useTranslations('guest'), path = `/studio/albums/${a.id}`, [rows, load, fail] = useRows<{ target: string; targetId: string; reasons: { reason: 'ME' | 'OFFENSIVE' | 'ILLEGAL' | 'OTHER'; note: string | null }[]; k: string | null; body: string | null; hidden: boolean }[]>(`${path}/reports`), { media } = useConfig(), toast = useToast(), text = useErrorText()
  const act = (r: { target: string; targetId: string }, action: string, reason: string) => void api('POST', `${path}/moderate`, { target: r.target, ids: [r.targetId], action, reason: reason || null }).then(async () => { await load(); await onChange() }, (e) => toast(text(e)))
  if (!rows) return <Wait fail={fail} />
  if (!rows.length) return <Empty title={t('emptyReports')} />
  return <div><p className="mute" style={{ paddingBottom: 16 }}>{t('quarantine')}</p>{rows.map((r) => <form className="row-li" key={r.targetId} onSubmit={(e) => e.preventDefault()}><div className="pic">{r.k && <img src={imageUrl(media, r.k, 't')} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />}</div><div className="stack-s" style={{ minWidth: 0 }}><p className="t-b">{t('reports1', { n: r.reasons.length })}{r.hidden && <span className="mute" style={{ fontWeight: 400 }}>. {t('autoHidden')}</span>}</p>{r.body && <p>{r.body}</p>}<ul>{r.reasons.map((x, i) => <li key={i} className="mute">{tg(`report${x.reason}`)}{x.note && `: ${x.note}`}</li>)}</ul><Field label={t('reason')} name="reason" maxLength={500} hint={t('reasonHint')} /></div>
    <div className="st-actions" style={{ display: 'grid' }}>{(['APPROVE', 'HIDE', 'DELETE'] as const).map((x) => { const run = () => { const f = document.getElementById(`r-${r.targetId}-${x}`)!.closest('form')!; act(r, x, String(new FormData(f).get('reason') ?? '')) }; return <span id={`r-${r.targetId}-${x}`} key={x} style={{ display: 'grid' }}>{x === 'DELETE' ? <Confirm ask={tc('sure')} onConfirm={run}>{tc('delete')}</Confirm> : <button type="button" className="btn quiet" onClick={run}>{x === 'APPROVE' ? t('keep') : tc('hide')}</button>}</span> })}</div></form>)}</div>
}
