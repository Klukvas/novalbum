'use client'
import { ArrowLeft, ArrowRight, BookmarkCheck, BookmarkPlus, Download, EllipsisVertical, Heart, Play, Share, SmilePlus, X } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as PE, type ReactNode } from 'react'
import { REACTIONS } from '@app/shared/dist/constants'
import type { CommentView, GalleryItem, PhotoDetail } from '@app/shared'
import { api } from '@/lib/api'
import { imageUrl, srcSet, useConfig } from '@/lib/config'
import { localClock } from '@/lib/format'
import { Avatar } from '@/ui/avatar'
import { Alert, Area, Check, Confirm, useAction, useErrorText, useToast } from '@/ui/controls'
import { Sheet } from '@/ui/sheet'
import { placeholder } from '@/ui/tile'
import { useAlbum } from './context'
import { SectionChange } from './use-sections'
import { GuestShare } from './share'

const EMOJI: Record<string, string> = { laugh: '😂', wow: '😮', tears: '😢', clap: '👏' }
const GAP = 24
const calm = () => matchMedia('(prefers-reduced-motion:reduce)').matches

/** `bare`: only the pictures, for a page without guests. */
export function Lightbox({ items, index, onIndex, onClose, onRemoved = () => {}, onReject, onLead, bare }: { bare?: boolean; items: GalleryItem[]; index: number; onIndex: (i: number) => void; onClose: () => void; onRemoved?: (id: string) => void; onReject?: (id: string) => void; onLead?: () => void }) {
  const t = useTranslations('guest'), tc = useTranslations('common'), dialog = useRef<HTMLDialogElement>(null), stage = useRef<HTMLDivElement>(null), track = useRef<HTMLDivElement>(null), bg = useRef<HTMLDivElement>(null)
  const item = items[index]!, [tall, setTall] = useState(false), [zoomed, setZoomed] = useState(false), seen = useRef(new Set<string>()), [lead, setLead] = useState(false)
  const z = useRef({ s: 1, x: 0, y: 0 }), closing = useRef(false)

  const frame = useCallback(() => track.current?.querySelector<HTMLElement>(`[data-slide="${items[index]?.id}"] .frame`) ?? null, [items, index])
  const apply = (animate = false) => { const f = frame(); if (!f) return; f.style.transition = animate && !calm() ? 'transform var(--t-move) var(--spring)' : 'none'; f.style.transform = z.current.s === 1 ? '' : `translate(${z.current.x}px,${z.current.y}px) scale(${z.current.s})`; setZoomed(z.current.s > 1) }
  const reset = () => { z.current = { s: 1, x: 0, y: 0 }; apply(true) }
  const clamp = () => {
    const f = frame(), st = stage.current!; if (!f) return
    const { s } = z.current, w = f.offsetWidth * s, h = f.offsetHeight * s, L = f.offsetLeft, T = f.offsetTop
    const fit = (v: number, size: number, off: number, box: number) => (size <= box ? (box - size) / 2 - off : Math.min(-off, Math.max(box - size - off, v)))
    z.current.x = fit(z.current.x, w, L, st.clientWidth); z.current.y = fit(z.current.y, h, T, st.clientHeight)
  }
  const zoomAt = (cx: number, cy: number, s: number, animate: boolean) => {
    const f = frame(); if (!f) return
    const r = stage.current!.getBoundingClientRect(), px = cx - r.left - f.offsetLeft, py = cy - r.top - f.offsetTop, k = s / z.current.s
    z.current = { s, x: px - (px - z.current.x) * k, y: py - (py - z.current.y) * k }
    if (s <= 1) z.current = { s: 1, x: 0, y: 0 }; else clamp()
    apply(animate)
  }

  /** Shared element: the frame flies between the feed tile and its place here. */
  const fly = useCallback((dir: 'in' | 'out') => {
    const f = frame(), tile = document.querySelector<HTMLElement>(`.tile[data-id="${items[index]?.id}"]`)
    if (!f || calm()) return Promise.resolve()
    const b = f.getBoundingClientRect(), a = tile?.getBoundingClientRect(), opt = { duration: 320, easing: 'cubic-bezier(.22,1,.36,1)', fill: 'both' as const }
    const seenTile = a && a.bottom > 0 && a.top < innerHeight
    const away = seenTile ? `translate(${a.left - b.left}px,${a.top - b.top}px) scale(${a.width / b.width},${a.height / b.height})` : 'scale(.94)'
    const here = f.style.transform || 'none', frames = [{ transform: away, opacity: seenTile ? 1 : 0 }, { transform: here, opacity: 1 }]
    const fades = [...dialog.current!.querySelectorAll<HTMLElement>('.side,.lb-close,.lb-arrow')]
    for (const el of [bg.current!, ...fades]) el.animate([{ opacity: dir === 'in' ? 0 : getComputedStyle(el).opacity }, { opacity: dir === 'in' ? 1 : 0 }], { duration: 240, fill: dir === 'in' ? 'none' : 'both' })
    stage.current!.style.overflow = 'visible'
    const an = f.animate(dir === 'in' ? frames : frames.reverse(), { ...opt, fill: dir === 'in' ? 'none' : 'both' })
    return an.finished.then(() => { if (stage.current) stage.current.style.overflow = '' }, () => {})
  }, [frame, items, index])

  const close = useCallback(async () => { if (closing.current) return; closing.current = true; z.current.s = 1; await fly('out'); onClose() }, [fly, onClose])
  // The page is inert while the dialog is open, so focus goes back to the tile only after it is gone.
  const last = useRef(item.id); useEffect(() => { last.current = item.id }, [item.id])
  useEffect(() => () => { setTimeout(() => document.querySelector<HTMLElement>(`.tile[data-id="${last.current}"]`)?.focus({ preventScroll: true })) }, [])
  useLayoutEffect(() => { const d = dialog.current!; d.showModal(); const o = document.documentElement.style.overflow; document.documentElement.style.overflow = 'hidden'; void fly('in'); return () => { document.documentElement.style.overflow = o } }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => { z.current = { s: 1, x: 0, y: 0 }; setZoomed(false); if (track.current) { track.current.style.transition = 'none'; track.current.style.transform = '' } seen.current.add(item.id); if (seen.current.size >= 8) setLead(true) }, [item.id])
  // The feed follows, so closing returns to the photo that was open.
  useEffect(() => { document.querySelector(`.tile[data-id="${item.id}"]`) || window.dispatchEvent(new CustomEvent('feed:reveal', { detail: item.id })) }, [item.id])

  const go = useCallback((d: 1 | -1) => {
    const to = index + d, tr = track.current!
    if (to < 0 || to >= items.length) { tr.style.transition = 'transform var(--t-move) var(--spring)'; tr.style.transform = ''; return }
    if (calm()) { onIndex(to); return }
    const w = stage.current!.clientWidth + GAP
    tr.style.transition = 'transform 260ms var(--spring)'; tr.style.transform = `translateX(${-d * w}px)`
    let fired = false
    const done = () => { if (!fired) { fired = true; onIndex(to) } }
    tr.addEventListener('transitionend', done, { once: true }); setTimeout(done, 300)
  }, [index, items.length, onIndex])
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if ((e.target as HTMLElement).closest('input,textarea,video') || document.querySelector('.sheet[open]')) return; if (e.key === 'ArrowRight') go(1); if (e.key === 'ArrowLeft') go(-1) }
    addEventListener('keydown', key); return () => removeEventListener('keydown', key)
  }, [go])

  // --- gestures
  const pts = useRef(new Map<number, { x: number; y: number }>()), g = useRef<{ axis: 'x' | 'y' | null; sx: number; sy: number; t: number; dist: number; base: { s: number; x: number; y: number }; moved: boolean } | null>(null), tap = useRef({ t: 0, x: 0, y: 0 })
  const down = (e: PE) => {
    if ((e.target as HTMLElement).closest('button,video,a') || (e.pointerType === 'mouse' && e.button !== 0)) return
    try { stage.current!.setPointerCapture(e.pointerId) } catch { /* pointer already gone */ }
    pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const p = [...pts.current.values()]
    g.current = { axis: null, sx: e.clientX, sy: e.clientY, t: e.timeStamp, dist: p.length === 2 ? Math.hypot(p[0]!.x - p[1]!.x, p[0]!.y - p[1]!.y) : 0, base: { ...z.current }, moved: p.length > 1 }
  }
  const move = (e: PE) => {
    const s = g.current; if (!s || !pts.current.has(e.pointerId)) return
    pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const p = [...pts.current.values()], tr = track.current!
    if (p.length === 2 && s.dist && !item.v) { const d = Math.hypot(p[0]!.x - p[1]!.x, p[0]!.y - p[1]!.y); zoomAt((p[0]!.x + p[1]!.x) / 2, (p[0]!.y + p[1]!.y) / 2, Math.min(6, Math.max(0.8, (s.base.s * d) / s.dist)), false); return }
    const dx = e.clientX - s.sx, dy = e.clientY - s.sy
    if (!s.moved && Math.hypot(dx, dy) < 8) return
    s.moved = true
    if (z.current.s > 1) { z.current.x = s.base.x + dx; z.current.y = s.base.y + dy; clamp(); apply(); return }
    s.axis ??= Math.abs(dx) > Math.abs(dy) ? 'x' : 'y'
    tr.style.transition = 'none'
    if (s.axis === 'x') { const edge = (dx > 0 && index === 0) || (dx < 0 && index === items.length - 1); tr.style.transform = `translateX(${edge ? dx / 3 : dx}px)` }
    else if (dy > 0) { const k = Math.min(1, dy / 500); tr.style.transform = `translateY(${dy}px) scale(${1 - k * 0.15})`; bg.current!.style.opacity = String(1 - k * 0.8) }
  }
  const up = (e: PE) => {
    const s = g.current; pts.current.delete(e.pointerId)
    if (!s) return
    if (pts.current.size) { const [p] = [...pts.current.values()]; g.current = { ...s, sx: p!.x, sy: p!.y, dist: 0, base: { ...z.current } }; return }
    g.current = null
    const dx = e.clientX - s.sx, dy = e.clientY - s.sy, dt = Math.max(1, e.timeStamp - s.t), tr = track.current!
    if (z.current.s < 1.02 && z.current.s !== 1) { reset(); return }
    if (!s.moved) {
      if (e.timeStamp - tap.current.t < 300 && Math.hypot(e.clientX - tap.current.x, e.clientY - tap.current.y) < 30 && !item.v) { tap.current.t = 0; zoomAt(e.clientX, e.clientY, z.current.s > 1 ? 1 : 2.5, true) } else tap.current = { t: e.timeStamp, x: e.clientX, y: e.clientY }
      return
    }
    if (z.current.s > 1) return
    if (s.axis === 'x' && (Math.abs(dx) > stage.current!.clientWidth * 0.28 || (Math.abs(dx) / dt > 0.35 && Math.abs(dx) > 24))) { go(dx < 0 ? 1 : -1); return }
    if (s.axis === 'y' && dy > 0 && (dy > 140 || dy / dt > 0.6)) { void close(); return }
    if (s.axis === 'y' && dy < -40) setTall(true)
    tr.style.transition = 'transform var(--t-move) var(--spring)'; tr.style.transform = ''; bg.current!.style.opacity = ''
  }
  const wheel = (e: React.WheelEvent) => { if (e.ctrlKey && !item.v) zoomAt(e.clientX, e.clientY, Math.min(6, Math.max(1, z.current.s * Math.exp(-e.deltaY / 200))), false) }

  return (
    <dialog ref={dialog} className={`lb${bare ? ' bare' : ''}`} aria-label={t('position', { i: index + 1, n: items.length })} onCancel={(e) => { e.preventDefault(); if (e.target === dialog.current) void close() }}>
      <div className="lb-bg" ref={bg} />
      <div className="lb-in">
        <div className="stage" ref={stage} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onWheel={wheel}>
          <div className="track" ref={track}>
            {[-1, 0, 1].map((d) => { const it = items[index + d]; return it && <Slide key={it.id} item={it} offset={d} zoomed={d === 0 && zoomed} label={it.v ? t('altVideo') : t('position', { i: index + d + 1, n: items.length })} /> })}
          </div>
          <button type="button" className="icon lb-close" aria-label={tc('close')} onClick={() => void close()}><X strokeWidth={1.5} /></button>
          {index > 0 && <button type="button" className="icon lb-arrow p" aria-label={t('prev')} onClick={() => go(-1)}><ArrowLeft strokeWidth={1.5} /></button>}
          {index < items.length - 1 && <button type="button" className="icon lb-arrow n" aria-label={t('nextPhoto')} onClick={() => go(1)}><ArrowRight strokeWidth={1.5} /></button>}
        </div>
        {bare ? <p className="side lb-n num t-s mute" aria-live="polite">{t('position', { i: index + 1, n: items.length })}</p> : <Panel key={item.id} item={item} index={index} total={items.length} tall={tall} setTall={setTall} lead={lead} onLead={onLead} onRemoved={onRemoved} onReject={onReject} />}
      </div>
    </dialog>
  )
}

function Slide({ item, offset, zoomed, label }: { item: GalleryItem; offset: number; zoomed: boolean; label: string }) {
  const { media } = useConfig(), t = useTranslations('guest'), [sharp, setSharp] = useState(false), [play, setPlay] = useState(false)
  // Neighbours load the grid size, the open photo then upgrades to the large one.
  useEffect(() => { if (offset !== 0 || item.v) return; const im = new Image(); im.sizes = '100vw'; im.srcset = srcSet(media, item.k, item.r, ['g', 'l']); im.src = imageUrl(media, item.k, 'g', 'jpg'); let live = true; im.decode().then(() => live && setSharp(true), () => {}); return () => { live = false } }, [offset, item, media])
  useEffect(() => { if (offset !== 0) setPlay(false) }, [offset])
  return (
    <div className={`slide${item.r > 1 ? ' wide' : ''}`} data-slide={item.id} style={{ transform: `translateX(calc(${offset * 100}% + ${offset * GAP}px))` }} aria-hidden={offset !== 0}>
      <div className="frame" style={{ width: `min(100cqw, calc(100cqh * ${item.r}))`, aspectRatio: String(item.r), ['--ar' as never]: item.r, backgroundImage: placeholder(item.h) }}>
        {play ? <video controls autoPlay playsInline poster={imageUrl(media, item.k, 'g', 'jpg')}>{item.s && <source src={`${media}/${item.k}/v.m3u8`} type="application/vnd.apple.mpegurl" />}<source src={`${media}/${item.k}/v.mp4`} type="video/mp4" /></video> : <>
          <img src={imageUrl(media, item.k, 'g', 'jpg')} srcSet={srcSet(media, item.k, item.r, ['g'])} alt={offset === 0 ? label : ''} draggable={false} />
          {sharp && <img src={imageUrl(media, item.k, 'l', 'jpg')} srcSet={zoomed ? imageUrl(media, item.k, 'l') : srcSet(media, item.k, item.r, ['g', 'l'])} sizes={`min(100vw, ${Math.round(item.r * 100)}vh)`} alt="" draggable={false} />}
        </>}
        {!!item.v && !play && offset === 0 && <button type="button" className="btn" style={{ position: 'absolute', left: '50%', top: '50%', translate: '-50% -50%', width: 72, height: 72, padding: 0 }} aria-label={t('play')} onClick={() => setPlay(true)}><Play fill="currentColor" strokeWidth={0} size={28} /></button>}
      </div>
    </div>
  )
}

function Panel({ item, index, total, tall, setTall, lead, onLead, onRemoved, onReject }: { item: GalleryItem; index: number; total: number; tall: boolean; setTall: (v: boolean) => void; lead: boolean; onLead?: () => void; onRemoved: (id: string) => void; onReject?: (id: string) => void }) {
  const change = useContext(SectionChange)!
  const { album, setAlbum, base, begin, introduce, favourites, toggleFavourite } = useAlbum(), t = useTranslations('guest'), tc = useTranslations('common'), locale = useLocale(), toast = useToast(), text = useErrorText()
  const [d, setD] = useState<PhotoDetail | null>(null), [smile, setSmile] = useState(false), [body, setBody] = useState(''), [reply, setReply] = useState<CommentView | null>(null), [menu, setMenu] = useState(false), [hit, setHit] = useState(false), [report, setReport] = useState<{ target: 'PHOTO' | 'COMMENT'; id: string } | null>(null)
  const say = useAction(), box = useRef<HTMLTextAreaElement>(null), couple = album.viewer.role === 'COUPLE', fav = favourites.has(item.id), path = `${base}/photos/${item.id}`
  const load = useCallback(() => api<PhotoDetail>('GET', path).then(setD, () => {}), [path])
  // Quick swiping does not fire a request per photo. New comments arrive every ten seconds.
  useEffect(() => { const first = setTimeout(load, 140), poll = setInterval(() => { if (!document.hidden) void load() }, 10_000); return () => { clearTimeout(first); clearInterval(poll) } }, [load])

  const react = async (kind: string | null) => {
    const before = d
    if (d) { const r = { ...d.reactions }; if (d.myReaction) r[d.myReaction] = Math.max(0, (r[d.myReaction] ?? 1) - 1); if (kind) r[kind] = (r[kind] ?? 0) + 1; setD({ ...d, reactions: r, myReaction: kind }) }
    try { await begin(); await api('PUT', `${path}/reaction`, { kind }) } catch (e) { setD(before); toast(text(e)) }
  }
  const heart = () => { setHit(false); requestAnimationFrame(() => setHit(true)); navigator.vibrate?.(8); void change(() => toggleFavourite(item.id)).then((on) => { if (on && d?.myReaction !== 'heart') void react('heart'); if (!on && d?.myReaction === 'heart') void react(null) }) }
  const [sharing, setSharing] = useState(false), canSave = d ? d.canDownload : album.download !== 'OFF' && album.downloadScope === 'ALL'
  const send = () => say.run(async () => { if (!body.trim() || !(await introduce())) return; await api('POST', `${path}/comments`, { body: body.trim(), parentId: reply?.id }); setBody(''); setReply(null); await load() })
  const remove = async (c: CommentView) => { try { await api('DELETE', `${base}/comments/${c.id}`); await load() } catch (e) { toast(text(e)) } }
  const pick = async (selected: boolean, note = d?.note ?? null) => {
    try { const r = await change(() => api<{ count: number }>('PUT', `${base}/selection/${item.id}`, { selected, note }), { reveal: 'selection' }); setD((x) => x && { ...x, selected, note: selected ? note : null }); setAlbum((a) => ({ ...a, selection: a.selection && { ...a.selection, count: r.count } })) } catch (e) { toast(text(e)) }
  }
  const moderate = async (action: 'HIDE' | 'DELETE' | 'APPROVE') => { try { await change(() => api('POST', `${base}/moderate`, { target: 'PHOTO', ids: [item.id], action }), { remove: [item.id], only: action === 'APPROVE' ? 'pending' : undefined, metadata: true }); setMenu(false); toast(t(action === 'HIDE' ? 'hidden' : action === 'DELETE' ? 'deleted' : 'published')); if (action !== 'APPROVE') onRemoved(item.id) } catch (e) { toast(text(e)) } }
  const removeOwn = async () => { try { await change(() => api('DELETE', path), { remove: [item.id], metadata: true }); setMenu(false); toast(t('deleted')); onRemoved(item.id) } catch (e) { toast(text(e)) } }
  const roots = d?.comments.filter((c) => !c.parentId) ?? [], hearts = d?.reactions.heart ?? 0
  const line = (c: CommentView, root: CommentView) => (
    <div key={c.id}>
      <Byline name={c.author} label={c.author ?? (c.role === 'COUPLE' ? t('coupleRole') : tc('guest'))} animal={c.animal} mine={c.mine}><span className="mute num t-s">{localClock(c.at, locale)}</span></Byline>
      <p>{c.body}</p>
      <div className="row t-s mute" style={{ gap: 16 }}><button type="button" className="link" onClick={() => { setReply(root); setTall(true); box.current?.focus() }}>{t('reply')}</button>
        {c.mine || couple ? <Confirm className="link" ask={tc('sure')} onConfirm={() => void remove(c)}>{tc('delete')}</Confirm> : <button type="button" className="link" onClick={() => setReport({ target: 'COMMENT', id: c.id })}>{t('report')}</button>}</div>
    </div>
  )
  return (
    <aside className={`side${tall ? ' tall' : ''}`}>
      <div>
        <div className="acts">
          <div className="mute num t-s"><span className="sr" aria-live="polite">{t('position', { i: index + 1, n: total })}</span><span aria-hidden>{t('position', { i: index + 1, n: total })}</span></div>
          <div>
            <button type="button" className={`icon num heart${hit && fav ? ' hit' : ''}`} aria-pressed={fav} aria-label={`${t(fav ? 'unfav' : 'fav')}${hearts > 0 ? `, ${hearts}` : ''}`} onClick={heart}><Heart strokeWidth={1.5} size={22} style={fav ? { fill: 'var(--accent)', stroke: 'var(--accent)' } : undefined} />{hearts > 0 && hearts}</button>
            <button type="button" className="icon" aria-expanded={smile} aria-label={t('react')} onClick={() => setSmile(!smile)}><SmilePlus strokeWidth={1.5} size={22} /></button>
            <button type="button" className="icon" aria-label={t('share')} onClick={() => setSharing(true)}><Share strokeWidth={1.5} size={22} /></button>
            {canSave && <a className="icon" href={`/api${path}/download`} aria-label={tc('download')}><Download strokeWidth={1.5} size={22} /></a>}
            <button type="button" className="icon" aria-label={t('more')} onClick={() => setMenu(true)}><EllipsisVertical strokeWidth={1.5} size={22} /></button>
          </div>
        </div>
        {(smile || (d && REACTIONS.some((k) => k !== 'heart' && d.reactions[k]))) && (
          <div className="emoji" role="group" aria-label={t('react')}>{REACTIONS.filter((k) => k !== 'heart' && (smile || d?.reactions[k])).map((k) => <button type="button" key={k} aria-label={t(`r_${k}`)} aria-pressed={d?.myReaction === k} onClick={() => void react(d?.myReaction === k ? null : k)}>{EMOJI[k]}{!!d?.reactions[k] && <span className="num t-s" style={{ marginLeft: 5 }}>{d.reactions[k]}</span>}</button>)}</div>
        )}
        {couple && album.selection && d && (
          <div className="stack-s" style={{ padding: '10px 0', borderBottom: '1px solid var(--line)' }}>
            <div className="row between"><button type="button" className={`btn${d.selected ? '' : ' quiet'}`} disabled={!!album.selection.sentAt} aria-pressed={d.selected} onClick={() => void pick(!d.selected)}>{d.selected ? <BookmarkCheck size={20} strokeWidth={1.5} /> : <BookmarkPlus size={20} strokeWidth={1.5} />}{t(d.selected ? 'pickRemove' : 'pickAdd')}</button><span className="num mute">{t.rich('pickCount', { n: album.selection.count, limit: album.selection.limit, i: (c) => <>{c}</> })}</span></div>
            {d.selected && !album.selection.sentAt && <input className="input" aria-label={t('pickNote')} placeholder={t('pickNote')} defaultValue={d.note ?? ''} maxLength={500} onBlur={(e) => { if (e.target.value !== (d.note ?? '')) void pick(true, e.target.value || null) }} />}
          </div>
        )}
      </div>
      <div className="talk" aria-label={t('comments')} role="region" tabIndex={0}>
        {d?.author && <Byline name={d.author} label={d.author} animal={d.authorAnimal} mine={d.mine} quiet />}
        {!d && <p className="sk" aria-hidden>&nbsp;</p>}
        {album.comments && d && !roots.length && <p className="mute">{t('noComments')}</p>}
        {roots.map((c) => <div key={c.id} className="stack-s">{line(c, c)}{d!.comments.filter((r) => r.parentId === c.id).map((r) => <div className="reply" key={r.id}>{line(r, c)}</div>)}</div>)}
        {lead && onLead && <button type="button" className="link" onClick={onLead}>{t('leadBy', { studio: album.studio.name })}. {t('leadButton')}</button>}
      </div>
      {album.comments && (
        <form className="stack-s" onSubmit={(e) => { e.preventDefault(); void send() }}>
          {reply && <p className="row between t-s mute">{t('replyTo', { name: reply.author ?? tc('guest') })}<button type="button" className="icon" aria-label={tc('cancel')} onClick={() => setReply(null)}><X size={18} strokeWidth={1.5} /></button></p>}
          {say.error && <Alert>{say.error}</Alert>}
          <div className="say"><textarea ref={box} className="input" rows={1} aria-label={t('commentPlaceholder')} placeholder={t('commentPlaceholder')} value={body} maxLength={500} onFocus={() => setTall(true)} onChange={(e) => setBody(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && matchMedia('(pointer:fine)').matches) { e.preventDefault(); void send() } }} />{body.trim() && <button className="btn" aria-busy={say.busy}>{t('send')}</button>}</div>
        </form>
      )}
      <Sheet open={menu} onClose={() => setMenu(false)} label={t('more')}>
        <div className="menu">
          {couple && <button type="button" onClick={() => void moderate('HIDE')}>{tc('hide')}</button>}
          {couple && album.premoderate && <button type="button" onClick={() => void moderate('APPROVE')}>{tc('approve')}</button>}
          {couple ? <Confirm className="" ask={tc('sure')} onConfirm={() => void moderate('DELETE')}>{tc('delete')}</Confirm> : d?.mine && <Confirm className="" ask={tc('sure')} onConfirm={() => void removeOwn()}>{tc('delete')}</Confirm>}
          {onReject && <Confirm className="" ask={t('notMeAsk')} onConfirm={() => { setMenu(false); onReject(item.id) }}>{t('notMe')}</Confirm>}
          <button type="button" onClick={() => { setMenu(false); setReport({ target: 'PHOTO', id: item.id }) }}>{t('report')}</button>
        </div>
      </Sheet>
      <GuestShare open={sharing} onClose={() => setSharing(false)} item={item} story={canSave && !item.v ? item : null} />
      <ReportSheet what={report} onClose={() => setReport(null)} />
    </aside>
  )
}

function ReportSheet({ what, onClose }: { what: { target: 'PHOTO' | 'COMMENT'; id: string } | null; onClose: () => void }) {
  const change = useContext(SectionChange)!
  const t = useTranslations('guest'), { base, begin } = useAlbum(), toast = useToast(), a = useAction(), [reason, setReason] = useState<'ME' | 'OFFENSIVE' | 'ILLEGAL' | 'OTHER'>('ME'), [note, setNote] = useState('')
  const send = () => a.run(async () => { await begin(); const report = () => api('POST', `${base}/reports`, { target: what!.target, targetId: what!.id, reason, note }); await (what!.target === 'PHOTO' ? change(report) : report()); toast(t('reportDone')); setNote(''); onClose() })
  return (
    <Sheet open={!!what} onClose={onClose} label={t('reportTitle')}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); void send() }}>
        <h2 className="d-m">{t('reportTitle')}</h2>
        <div role="radiogroup" aria-label={t('reportTitle')}>{(['ME', 'OFFENSIVE', 'ILLEGAL', 'OTHER'] as const).map((r) => <Check key={r} type="radio" name="reason" checked={reason === r} onChange={() => setReason(r)}>{t(`report${r}`)}</Check>)}</div>
        <Area label={t('reportNote')} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
        {a.error && <Alert>{a.error}</Alert>}
        <button className="btn full" aria-busy={a.busy}>{t('reportSend')}</button>
      </form>
    </Sheet>
  )
}

/** A name with its avatar, and "You" on the viewer's own words and photos. */
function Byline({ name, label, animal, mine, quiet, children }: { name: string | null; label: string; animal: CommentView['animal']; mine: boolean; quiet?: boolean; children?: ReactNode }) {
  const { album } = useAlbum(), t = useTranslations('guest')
  return (
    <p className={`byline${quiet ? ' t-s mute' : ''}`}>
      <Avatar name={name} animal={animal} nicknames={album.nicknames} size="sm" />
      {quiet ? <span>{label}</span> : <b className="t-b">{label}</b>}
      {mine && <span className="you">{t('you')}</span>}
      {children}
    </p>
  )
}
