import type { ReactNode } from 'react'
import type { Locale } from '@app/shared/dist/constants'

/** Native names: a reader looks for their own language, not for its name in the current one. */
export const LANGUAGE_NAMES: Record<Locale, string> = { uk: 'Українська', pl: 'Polski', en: 'English' }

/** Drawn at 20x14 for every locale. A flag never stands alone: the language name next to it carries the meaning,
 * so it is hidden from screen readers. Inline SVG because flag emoji are banned and Windows does not draw them. */
const SHAPES: Record<Locale, ReactNode> = {
  uk: (
    <>
      <rect width="20" height="7" fill="#0057B7" />
      <rect y="7" width="20" height="7" fill="#FFD700" />
    </>
  ),
  pl: (
    <>
      <rect width="20" height="7" fill="#FFFFFF" />
      <rect y="7" width="20" height="7" fill="#DC143C" />
    </>
  ),
  // Union flag, simplified for 20x14: at this size the counterchanged red diagonals read as plain ones.
  en: (
    <>
      <rect width="20" height="14" fill="#012169" />
      <path d="M0 0L20 14M20 0L0 14" stroke="#FFFFFF" strokeWidth="2.8" />
      <path d="M0 0L20 14M20 0L0 14" stroke="#C8102E" strokeWidth="1" />
      <path d="M10 0V14M0 7H20" stroke="#FFFFFF" strokeWidth="4.2" />
      <path d="M10 0V14M0 7H20" stroke="#C8102E" strokeWidth="2.4" />
    </>
  ),
}

export function Flag({ locale }: { locale: Locale }) {
  return (
    <svg
      className="flag"
      width="20"
      height="14"
      viewBox="0 0 20 14"
      aria-hidden
      focusable="false"
      style={{ flex: 'none', border: '1px solid var(--line)', borderRadius: 2, boxSizing: 'content-box' }}
    >
      {SHAPES[locale]}
    </svg>
  )
}
