import './site.css'
import type { ReactNode } from 'react'

/** Public pages share one stylesheet; the studio and guest albums never load it. */
export default function SiteLayout({ children }: { children: ReactNode }) {
  return children
}
