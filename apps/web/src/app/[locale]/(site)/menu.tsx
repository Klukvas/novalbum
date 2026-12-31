'use client'
import { Menu } from 'lucide-react'
import { useEffect, useRef, useState, useSyncExternalStore, type MouseEvent } from 'react'
import { Sheet } from '@/ui/sheet'

export type SiteLink = { href: string; text: string }
const never = () => () => {}

/** Below 1100 px the site navigation lives in a sheet, like the studio's. Before hydration, or without JavaScript,
 * the same control is a link to the footer, which repeats the way around the site. */
export function SiteMenu({ label, links, signIn, start }: { label: string; links: SiteLink[]; signIn: SiteLink; start: SiteLink }) {
  const hydrated = useSyncExternalStore(never, () => true, () => false), [open, setOpen] = useState(false), pending = useRef<string | null>(null)
  // The dialog returns focus to the trigger at the top of the page as it closes; following the link afterwards
  // keeps that focus return from scrolling the reader back up.
  useEffect(() => {
    if (open || !pending.current) return
    const href = pending.current
    pending.current = null
    location.assign(href)
  }, [open])
  const go = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return
    // Sign-in and sign-up are taken by the window over the page (auth-window.tsx): the menu only steps aside.
    if (e.defaultPrevented) { setOpen(false); return }
    e.preventDefault()
    pending.current = e.currentTarget.href
    setOpen(false)
  }
  const icon = <Menu strokeWidth={1.5} aria-hidden />
  if (!hydrated) return <a className="icon site-burger" href="#site-menu" aria-label={label}>{icon}</a>
  return <>
    <button type="button" className="icon site-burger" aria-label={label} aria-haspopup="dialog" onClick={() => setOpen(true)}>{icon}</button>
    <Sheet open={open} onClose={() => setOpen(false)} label={label}>
      <nav className="menu">{links.map((l) => <a key={l.href} href={l.href} onClick={go}>{l.text}</a>)}</nav>
      <div className="site-menu-acts"><a className="btn quiet" href={signIn.href} onClick={go}>{signIn.text}</a><a className="btn" href={start.href} onClick={go}>{start.text}</a></div>
    </Sheet>
  </>
}
