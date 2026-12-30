import type { Facts, T } from './facts'

/** Each line has its source: robots noindex (a/[token]/page.tsx), EXIF scrub for guest files (jobs/images.ts),
 * album PIN and premoderation (studio/albums.controller.ts), automatic hiding (guest.controller.ts, limits.reportsToHide). */
export function Trust({ t, f }: { t: T; f: Facts }) {
  return <section id="trust" className="ld-sec ld-split" aria-labelledby="ld-trust">
    <div className="ld-head"><h2 id="ld-trust" data-m="head">{t('trust.title')}</h2></div>
    {/* Short prose, not another list: the sections around it already are lists. */}
    <div className="ld-prose">
      <p className="t-l">{t('trust.link')} {t('trust.exif')}</p>
      <p className="t-l mute num">{t('trust.pin')} {t('trust.approve')} {t('trust.reports', { n: f.reportsToHide })}</p>
    </div>
  </section>
}
