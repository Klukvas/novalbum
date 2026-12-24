import Link from 'next/link'
import type { ReactNode } from 'react'
import { Pic, SCREEN } from '@/lib/pic'
import type { Facts, T } from './facts'

export const italic = { i: (c: ReactNode) => <i>{c}</i> }
/** Shared with the page's preload, so the browser fetches exactly the file the hero shows. */
export const HERO_SIZES = '(min-width:900px) 62vw, 100vw'
export const PHONE_SIZES = '(min-width:900px) 220px, min(42vw, 220px)'

/** "Free: 1 album with 10 GB, no card". Absent while the API is away, rather than a sentence with a hole in it. */
export const FreeNote = ({ t, f }: { t: T; f: Facts }) => f.free && <p className="mute t-s num">{t('hero.free', f.free)}</p>

/** Text and the button come first on phones, so the way in is above the fold at 360×780; the picture follows. */
export function Hero({ t, f }: { t: T; f: Facts }) {
  return <section className="ld-hero" aria-labelledby="ld-title">
    <h1 id="ld-title">{t.rich('hero.title', italic)}</h1>
    <div className="ld-hero-in">
      <div className="stack">
        <p className="t-l">{t('hero.lead')}</p>
        <div className="stack-s">
          <div className="row wrap" style={{ gap: 12 }}><Link className="btn" href={f.start}>{t('start')}</Link>{f.demo && <a className="btn quiet" href={`/a/${f.demo}`}>{t('demo')}</a>}</div>
          <FreeNote t={t} f={f} />
        </div>
        <nav className="ld-who" aria-label={t('hero.audience')}><a className="link" href="#photographers">{t('hero.pros')}</a><a className="link" href="#events">{t('hero.hosts')}</a></nav>
      </div>
      <div className="ld-hero-media">
        <div className="ld-hero-stage">
          <div className="ld-hero-photo"><Pic n="table" sizes={HERO_SIZES} eager /></div>
          <div className="ld-hero-phone site-phone"><Pic n={`screens/${f.locale}/album`} kind={SCREEN} sizes={PHONE_SIZES} alt={t('hero.screen')} eager /></div>
        </div>
        {/* The screen shows the find-me button, so the EU/EEA caveat sits right under it while that search is off there.
         * It stays in normal flow below the stage: inside the overlapping phone it would run onto the photo. */}
        {!f.facesEu && <p className="ld-hero-note mute t-s">{t('hero.facesEu')}</p>}
      </div>
    </div>
  </section>
}
