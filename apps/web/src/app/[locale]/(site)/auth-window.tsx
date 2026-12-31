'use client'
import { useEffect, useRef, useState, type ComponentType } from 'react'

export type AuthMode = 'login' | 'register'
export interface AuthAsk { mode: AuthMode; own: boolean }
export interface AuthBodyProps { ask: AuthAsk | null; email: string; onClose: (email: string) => void }
export const WINDOW_ID = 'auth-window'

/** Only a plain click opens the window: a new tab, a modified or middle click and a click already taken go their own way. */
export const plainClick = (e: { button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; defaultPrevented: boolean }) => !e.defaultPrevented && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey

/** The form a link asks for, or null when its page should open: another site or language, an invitation (?ref=, whose studio
 * name only the page asks the server for), a link that opens elsewhere or downloads. */
export function authLink(href: string, here: string, locale: string, target = '', download = false): AuthAsk | null {
  if (download || (target && target !== '_self')) return null
  let u: URL
  try { u = new URL(href, here) } catch { return null }
  if (u.origin !== new URL(here).origin || u.searchParams.has('ref')) return null
  const m = /^\/([a-z]{2})\/(login|register)\/?$/.exec(u.pathname)
  if (!m || m[1] !== locale) return null
  const mode = m[2] as AuthMode
  return { mode, own: mode === 'register' && u.searchParams.get('for') === 'event' }
}

type Body = ComponentType<AuthBodyProps>
let loading: Promise<Body> | null = null
// The forms load on intent (pointer over, focus, touch) or on the click itself, so the page's first load does not carry them.
const load = () => (loading ??= import('./auth-sheet').then((m) => m.AuthSheet, (e) => { loading = null; throw e }))
const frame = () => new Promise((r) => requestAnimationFrame(r))
/** The site menu closes itself when one of its links is taken; the window waits for it, so focus goes back to the page and not into a closing sheet. */
const others = async () => { for (let i = 0; i < 30 && document.querySelector(`dialog[open]:not(#${WINDOW_ID})`); i++) await frame() }

/** Sign-in and sign-up over the public page. The links stay real links: without JavaScript, or when the forms fail to load, they open the pages. */
export function AuthWindow({ locale }: { locale: string }) {
  const [Body, setBody] = useState<Body | null>(null), [ask, setAsk] = useState<AuthAsk | null>(null), email = useRef(''), back = useRef<HTMLElement | null>(null)
  useEffect(() => {
    const link = (e: Event) => (e.target instanceof Element ? e.target.closest<HTMLAnchorElement>('a[href]') : null)
    const want = (a: HTMLAnchorElement) => authLink(a.getAttribute('href')!, location.href, locale, a.target, a.hasAttribute('download'))
    const intent = (e: Event) => { const a = link(e); if (a && want(a)) load().catch(() => {}) }
    // Capture, before the router's own handler: it leaves a link alone once its default is prevented.
    const click = (e: MouseEvent) => {
      const a = link(e), w = a && plainClick(e) ? want(a) : null
      if (!a || !w) return
      e.preventDefault()
      const open = a.closest(`#${WINDOW_ID}`)
      // From sign-in to sign-up and back inside the window: the typed e-mail comes along.
      if (open) { email.current = open.querySelector<HTMLInputElement>('input[name=email]')?.value ?? email.current; setAsk(w); return }
      back.current = a
      const href = a.href
      load().then(async (B) => { await others(); setBody(() => B); setAsk(w) }, () => location.assign(href))
    }
    addEventListener('click', click, true)
    const kinds = ['pointerover', 'focusin', 'touchstart'] as const
    for (const k of kinds) addEventListener(k, intent, { capture: true, passive: true })
    return () => { removeEventListener('click', click, true); for (const k of kinds) removeEventListener(k, intent, { capture: true }) }
  }, [locale])
  const close = (typed: string) => {
    email.current = typed
    setAsk(null)
    // The dialog gives focus back by itself; a link inside the closed site menu is gone, and then the menu's button keeps it.
    const to = back.current
    void frame().then(() => { if (to?.isConnected && document.activeElement !== to) to.focus({ preventScroll: true }) })
  }
  return Body ? <Body ask={ask} email={email.current} onClose={close} /> : null
}
