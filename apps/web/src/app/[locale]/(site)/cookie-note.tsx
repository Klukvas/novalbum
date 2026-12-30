'use client'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { flag } from '@/lib/prefs'
import type { SiteLink } from './menu'

const never = () => () => {}

/** Information, not a consent form: the site keeps only what it needs to work, so there is nothing to agree to.
 * Rendered only in the browser, because reading a cookie on the server would make every public page dynamic.
 * The spacer stays where the island sits, at the end of the footer, so the bar never covers the last links.
 * `store` comes with the text: a new text has its own key, so the bar shows it once even to whoever closed the old one. */
export function CookieNote({ store, label, text, ok, privacy }: { store: string; label: string; text: string; ok: string; privacy?: SiteLink }) {
  const unseen = useSyncExternalStore(never, () => !flag.get(store), () => false), [closed, setClosed] = useState(false), [space, setSpace] = useState(0), bar = useRef<HTMLDivElement>(null)
  const shown = unseen && !closed
  useEffect(() => {
    const el = bar.current
    if (!shown || !el) return
    // Focus and in-page jumps scroll the viewport, not .page, so the padding that keeps them clear of the bar goes on <html>.
    const root = document.documentElement
    const watch = new ResizeObserver(() => { setSpace(el.offsetHeight); root.style.scrollPaddingBottom = `${el.offsetHeight}px` })
    watch.observe(el)
    return () => { watch.disconnect(); root.style.removeProperty('scroll-padding-bottom') }
  }, [shown])
  if (!shown) return null
  return <>
    <div className="site-note-space" style={{ height: space }} aria-hidden />
    <div ref={bar} className="site-note" role="region" aria-label={label}>
      <p>{text}{privacy && <> <a className="link" href={privacy.href}>{privacy.text}</a></>}</p>
      <button type="button" className="btn quiet" onClick={() => { flag.set(store); setClosed(true) }}>{ok}</button>
    </div>
  </>
}
