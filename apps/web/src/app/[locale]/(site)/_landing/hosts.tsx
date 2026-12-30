import Link from 'next/link'
import { Pic } from '@/lib/pic'
import type { Facts, T } from './facts'

/** Hosts without a photographer. The pass line shows only while `/plans/event` offers one (the product is set up),
 * and it is bought from the album's page in the studio (`studio/pass.tsx`). */
export function Hosts({ t, f }: { t: T; f: Facts }) {
  const l = f.locale
  return <section id="events" className="ld-sec ld-split" aria-labelledby="ld-hosts">
    <div className="ld-head">
      <h2 id="ld-hosts" data-m="head">{t('hosts.title')}</h2><p className="t-l mute measure">{t('hosts.text')}</p>
      <div><Link className="btn" href={`${f.start}?for=event`}>{t('hosts.start')}</Link></div>
      <nav className="ld-links" aria-label={t('hosts.more')}><Link className="link" href={`/${l}/for/events`}>{t('forEvents')}</Link><Link className="link" href={`/${l}/for/corporate`}>{t('forCorporate')}</Link><Link className="link" href={`/${l}/for/weddings`}>{t('forWeddings')}</Link></nav>
    </div>
    <div className="stack-l">
      <ul className="ld-facts num" data-m="rule">
        {f.free && <li>{t('hosts.free', f.free)}</li>}
        {f.pass && <li>{t('hosts.pass', { price: f.pass.price, size: f.pass.size, months: f.pass.months })}</li>}
        <li>{t('hosts.live')}</li>
        <li>{t('hosts.wishes', f.wishes)}</li>
      </ul>
      <div className="ld-pic" data-m="pic"><Pic n="party" sizes="(min-width:900px) 50vw, 100vw" /></div>
    </div>
  </section>
}
