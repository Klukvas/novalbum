'use client'
import Link from 'next/link'
import { Menu, X } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { usePathname, useRouter } from 'next/navigation'
import { createContext, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type MouseEvent, type ReactNode } from 'react'
import { LOCALES } from '@app/shared/dist/constants'
import { api } from '@/lib/api'
import { bytes, dayText } from '@/lib/format'
import { setCookie } from '@/lib/prefs'
import { Uploader } from '@/lib/uploader'
import { Alert, Select, useErrorText, useToast } from '@/ui/controls'
import { Sheet } from '@/ui/sheet'
import { watchRun } from '@/lib/runs'
import type { Me } from './types'

const C = createContext<{ me: Me; uploader: (album: string) => Uploader; refresh: () => void } | null>(null)
export const useStudio = () => useContext(C)!
const LANG = { uk: 'Українська', pl: 'Polski', en: 'English' }

export function StudioShell({ me, children }: { me: Me; children: ReactNode }) {
  const l = useLocale(), t = useTranslations('studio'), tc = useTranslations('common'), path = usePathname(), r = useRouter(), toast = useToast(), text = useErrorText(), [menu, setMenu] = useState(false)
  // The pressed menu item is marked at once, before the next page arrives, and the current page is busy (studio.css dims it). A new path, browser Back or Forward, another menu click and 10 s end the mark, so a navigation that never ends does not keep it.
  const [going, setGoing] = useState<string | null>(null), [seen, setSeen] = useState(path), stop = useRef(0)
  if (seen !== path) { setSeen(path); setGoing(null) }
  useEffect(() => { const end = () => setGoing(null); addEventListener('popstate', end); return () => { removeEventListener('popstate', end); clearTimeout(stop.current) } }, [])
  // Uploads belong to the workspace, not to a page: moving between screens does not interrupt them.
  const ups = useRef(new Map<string, Uploader>()), [active, setActive] = useState<string | null>(null)
  const value = useMemo(() => ({ me, refresh: () => r.refresh(), uploader: (id: string) => { let u = ups.current.get(id); if (!u) { u = new Uploader(`/studio/albums/${id}`, { parallel: 6, persist: false }); u.onSettled = () => r.refresh(); u.subscribe(() => { if (u!.snapshot().total) setActive(id) }); watchRun(id, u); ups.current.set(id, u) } return u } }), [me, r])
  const base = `/${l}/studio`, links = [['', 'albums'], ['/leads', 'leads'], ['/report', 'report'], ['/brand', 'brand'], ['/profile', 'profile'], ['/billing', 'billing'], ['/settings', 'settings']] as const
  const at = (h: string) => (h ? path.startsWith(base + h) : path === base || path.startsWith(`${base}/albums`) || path.startsWith(`${base}/new`))
  const here = (h: string) => (going === null ? at(h) : going === h)
  const press = (h: string, e: MouseEvent) => { setMenu(false); if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; setGoing(h); clearTimeout(stop.current); stop.current = window.setTimeout(() => setGoing(null), 10_000) }
  const nav = links.map(([h, k]) => <Link key={h} href={base + h} aria-current={here(h) ? 'page' : undefined} onClick={(e) => press(h, e)}>{t(k)}{k === 'leads' && me.newLeads > 0 && <span className="num" style={{ color: 'var(--accent)' }}>{me.newLeads}</span>}</Link>)
  const out = async () => { await api('POST', '/auth/logout').catch(() => {}); location.href = `/${l}` }
  const share = Math.min(1, me.usedBytes / me.plan.bytes), day = (d: string) => dayText(d, l)
  return (
    <C value={value}>
      <a className="skip" href="#main">{tc('skip')}</a>
      <header className="page st-head"><Link href={base} className="brand ell">{me.brand.studioName}</Link><nav className="st-nav">{nav}</nav>
        <Link href={`${base}/billing`} className="quota"><span className="row between num" style={{ gap: 8 }}><span className="ell">{t('used', { used: bytes(me.usedBytes, l), total: bytes(me.plan.bytes, l) })}</span><span className="mute">{me.plan.id === 'trial' ? tc('trial') : me.plan.name}</span></span><span className="bar"><i style={{ transform: `scaleX(${share})`, background: share >= 0.8 ? 'var(--danger)' : undefined }} /></span></Link>
        <button type="button" className="icon st-burger" aria-label={t('menu')} onClick={() => setMenu(true)}><Menu strokeWidth={1.5} /></button></header>
      {me.deleteAfter && <div className="st-note"><Alert>{t('deleting', { date: day(me.deleteAfter) })}{me.plan.subscribed && ' ' + t('deleteSubscription')}</Alert><button type="button" className="link" onClick={() => void api('POST', '/auth/me/restore').then(() => { toast(t('restored')); r.refresh() }, (e) => toast(text(e)))}>{t('restore')}</button></div>}
      {me.plan.readOnly ? <div className="st-note"><Alert>{t('readOnly')}</Alert><Link className="link" href={`${base}/billing`}>{t('billing')}</Link></div> : me.plan.graceUntil && <div className="st-note"><Alert>{t('grace', { date: day(me.plan.graceUntil) })}</Alert><Link className="link" href={`${base}/billing`}>{t('billing')}</Link></div>}
      {!me.verified && <div className="st-note mute"><span>{t('verify', { email: me.email })}</span><button type="button" className="link" onClick={() => void api('POST', '/auth/verify/resend').then(() => toast(t('verifySent')), (e) => toast(text(e)))}>{t('verifySend')}</button></div>}
      <main id="main" className="st-main" aria-busy={going !== null && base + going !== path ? true : undefined}>{children}</main>
      {active && <UploadBar key={active} up={value.uploader(active)} onClose={() => setActive(null)} />}
      <Sheet open={menu} onClose={() => setMenu(false)} label={t('menu')}><nav className="menu">{nav}<button type="button" onClick={() => void out()}>{t('signOut')}</button></nav><Language /></Sheet>
    </C>
  )
}
export function Language() {
  const l = useLocale(), tc = useTranslations('common'), path = usePathname(), r = useRouter()
  return <Select label={tc('language')} value={l} onChange={(e) => { setCookie('locale', e.target.value); void api('PUT', '/auth/me', { locale: e.target.value }).catch(() => {}); r.replace(path.replace(/^\/\w\w/, `/${e.target.value}`)) }}>{LOCALES.map((x) => <option key={x} value={x}>{LANG[x]}</option>)}</Select>
}
function UploadBar({ up, onClose }: { up: Uploader; onClose: () => void }) {
  const s = useSyncExternalStore(up.subscribe, up.snapshot, up.snapshot), t = useTranslations('studio'), tg = useTranslations('common'), l = useLocale(), text = useErrorText(), share = s.bytes ? s.sentBytes / s.bytes : 0, [list, setList] = useState(false)
  useEffect(() => { if (!s.active) return; const warn = (e: BeforeUnloadEvent) => e.preventDefault(); addEventListener('beforeunload', warn); return () => removeEventListener('beforeunload', warn) }, [s.active])
  const failed = list ? s.entries.filter((e) => e.state === 'failed') : []
  return (
    <div className="upbar" role="status" data-testid="upbar">
      <div className="row wrap" style={{ gap: '4px 20px' }}><span className="t-b num">{s.active ? t('upProgress', { done: s.done + s.duplicate, total: s.total }) : t('upFinished', { n: s.done })}</span>{s.active && s.speed > 0 && <span className="mute num t-s">{bytes(s.sentBytes, l)} / {bytes(s.bytes, l)}</span>}{s.duplicate > 0 && <span className="mute t-s">{t('upDuplicates', { n: s.duplicate })}</span>}
        <span className="grow" />{s.failed > 0 && <><button type="button" className="link" style={{ color: 'var(--danger)' }} aria-expanded={list} onClick={() => setList(!list)}>{t('upFailed', { n: s.failed })}</button><button type="button" className="link" onClick={() => up.retry()}>{t('upRetry')}</button></>}{!s.active && <button type="button" className="icon" aria-label={tg('close')} onClick={() => { up.clear(); onClose() }}><X size={20} strokeWidth={1.5} /></button>}</div>
      {list && <ul style={{ maxHeight: 220, overflowY: 'auto' }}>{failed.slice(0, 200).map((e) => <li key={e.id} className="t-s" style={{ padding: '4px 0' }}><b className="t-b">{e.name}</b> <span className="mute">{text(e.error!)}</span></li>)}</ul>}
      {s.active && <><div className="bar"><i style={{ transform: `scaleX(${share})` }} /></div><p className="mute t-s">{t('upKeep')}</p></>}
    </div>
  )
}
