import Link from 'next/link'
import type { Facts, T } from './facts'
import { FreeNote } from './hero'

export function End({ t, f }: { t: T; f: Facts }) {
  return <section className="ld-sec ld-end" aria-labelledby="ld-end">
    <h2 id="ld-end" data-m="head">{t('end.title')}</h2>
    <div className="stack-s">
      <div className="row wrap" style={{ gap: 12 }}><Link className="btn" href={f.start}>{t('start')}</Link>{f.demo && <a className="btn quiet" href={`/a/${f.demo}`}>{t('demo')}</a>}</div>
      <FreeNote t={t} f={f} />
    </div>
  </section>
}
