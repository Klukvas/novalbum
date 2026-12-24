'use client'
import Link from 'next/link'
import { Check, ChevronDown } from 'lucide-react'
import { useEffect, useRef, type KeyboardEvent } from 'react'
import { LOCALES, type Locale } from '@app/shared/dist/constants'
import { setCookie } from '@/lib/prefs'
import { Flag, LANGUAGE_NAMES } from '@/ui/flags'

/** A link to the same page in another language. The cookie makes `/` remember the choice. */
export function LangLink({ locale, path, className, current, onPick }: { locale: Locale; path: string; className?: string; current?: boolean; onPick?: () => void }) {
  return <Link className={className} href={`/${locale}${path}`} hrefLang={locale} lang={locale} aria-current={current ? 'page' : undefined} onClick={() => { setCookie('locale', locale); onPick?.() }}>
    <Flag locale={locale} /><span>{LANGUAGE_NAMES[locale]}</span>{current && <Check className="site-lang-on" size={16} strokeWidth={1.5} aria-hidden />}
  </Link>
}

/** A native disclosure: it opens and its links work before, or without, JavaScript. The island only adds
 * Escape, closing on an outside click, and the cookie. */
export function LanguageMenu({ locale, path, label }: { locale: Locale; path: string; label: string }) {
  const box = useRef<HTMLDetailsElement>(null)
  const close = (refocus: boolean) => {
    const details = box.current
    if (!details?.open) return
    details.open = false
    if (refocus) details.querySelector('summary')?.focus()
  }
  useEffect(() => {
    const outside = (e: PointerEvent) => { const details = box.current; if (details?.open && !details.contains(e.target as Node)) details.open = false }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [])
  const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && box.current?.open) { e.preventDefault(); close(true) } }
  return <details ref={box} className="site-lang" onKeyDown={onKey}>
    <summary><span className="sr">{label}: </span><Flag locale={locale} /><span className="site-lang-name" lang={locale}>{LANGUAGE_NAMES[locale]}</span><ChevronDown className="site-lang-chev" size={16} strokeWidth={1.5} aria-hidden /></summary>
    <ul className="site-lang-list">{LOCALES.map((l) => <li key={l}><LangLink locale={l} path={path} current={l === locale} onPick={() => close(false)} /></li>)}</ul>
  </details>
}
