import Link from 'next/link'
import type { Facts, T } from './facts'

/** What a photographer gets on top of the album. No `fullBranding` line: nothing uses that flag yet. */
export function Photographers({ t, f }: { t: T; f: Facts }) {
  const l = f.locale
  return <section id="photographers" className="ld-sec ld-split" aria-labelledby="ld-pros">
    <div className="ld-head">
      <h2 id="ld-pros" data-m="head">{t('pros.title')}</h2><p className="t-l mute measure">{t('pros.text')}</p>
      <div><Link className="btn" href={f.start}>{t('start')}</Link></div>
      <p className="ld-links"><Link className="link" href={`/${l}/for/photographers`}>{t('forPhotographers')}</Link><Link className="link" href={`/${l}/for/weddings`}>{t('forWeddings')}</Link></p>
    </div>
    <ul className="ld-facts" data-m="rule">
      <li>{t('pros.brand')}</li>
      <li>{t('pros.lead')}</li>
      <li>{t('pros.selection')}</li>
      <li>{t('pros.lightroom')}</li>
      <li className="num">{t('pros.import', { files: f.importFiles })}</li>
      {f.domainPlan && <li>{t('pros.domain', { plan: f.domainPlan })}</li>}
    </ul>
  </section>
}
