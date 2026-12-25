import Link from 'next/link'
import type { ReactNode } from 'react'
import type { Facts, T } from './facts'
import { HeroTable } from './table/table'

/** The journal pair's italic at --display-m-weight, the face of the title's `<i>` (site.css `.ld-hero h1 i`). */
const HERO_ITALIC = '/fonts/Spectral-300i-core.woff2'

export const italic = { i: (c: ReactNode) => <i>{c}</i> }

/** "Free: 1 album with 10 GB, no card". Absent while the API is away, rather than a sentence with a hole in it. */
export const FreeNote = ({ t, f }: { t: T; f: Facts }) => f.free && <p className="mute t-s num">{t('hero.free', f.free)}</p>

/** Text and the button come first on phones, so the way in is above the fold at 360×780; the table follows. From 900 px
 * the text is a column beside the table. The table is a photo, and only the first one loads with the page (high priority,
 * small enough for the LCP budget, docs/QA.md); the others follow once it has loaded. The EU/EEA face-search caveat lives in the face-search section and its FAQ answer. */
export function Hero({ t, f }: { t: T; f: Facts }) {
  // The shell preloads only the roman display face. The title's italic words would first be set in a fallback italic,
  // which breaks the Ukrainian title onto one more line and drops everything below by a line once Spectral arrives.
  // React hoists this <link> into the head; `preload()` here would only reach the flight data, read after the JS.
  return (
    <section className="ld-hero" aria-labelledby="ld-title">
      <link rel="preload" as="font" type="font/woff2" href={HERO_ITALIC} crossOrigin="anonymous" />
      <div className="ld-hero-in">
        <div className="ld-hero-text stack">
          <h1 id="ld-title">{t.rich('hero.title', italic)}</h1>
          <p className="t-l">{t('hero.lead')}</p>
          <div className="stack-s">
            <div className="row wrap" style={{ gap: 12 }}>
              <Link className="btn" href={f.start}>
                {t('start')}
              </Link>
              {f.demo && (
                <a className="btn quiet" href={`/a/${f.demo}`}>
                  {t('demo')}
                </a>
              )}
            </div>
            <FreeNote t={t} f={f} />
          </div>
          <nav className="ld-who" aria-label={t('hero.audience')}>
            <a className="link" href="#photographers">
              {t('hero.pros')}
            </a>
            <a className="link" href="#events">
              {t('hero.hosts')}
            </a>
          </nav>
        </div>
        <HeroTable t={t} f={f} />
      </div>
    </section>
  )
}
