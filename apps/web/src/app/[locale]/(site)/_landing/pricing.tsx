import Link from 'next/link'
import { NextIntlClientProvider } from 'next-intl'
import { getMessages } from 'next-intl/server'
import { PlanText } from '@/studio/billing'
import type { Facts, T } from './facts'

/** Plans straight from `/plans`, drawn by the studio's own `PlanText`, so the landing and billing never disagree.
 * While the API is away the section keeps its heading and the guest limits from config, and shows no empty grid. */
export async function Pricing({ t, f }: { t: T; f: Facts }) {
  const all = await getMessages({ locale: f.locale }),
    has = f.plans.length > 0
  return (
    <section id="prices" className="ld-sec" aria-labelledby="ld-prices">
      <div className="ld-head">
        <h2 id="ld-prices" data-m="head">{t('prices')}</h2>
        <p className="t-l mute measure num">
          {t('plans.guests', f.guests)}
          {has && <> {t('plans.usd')}</>}
        </p>
      </div>
      {has && (
        <>
          <NextIntlClientProvider locale={f.locale} messages={{ studio: all.studio, common: all.common }}>
            <div className="plans" data-m="seq">
              {f.plans.map((p) => (
                <div className={`plan${p.id === 'pro' ? ' best' : ''}`} key={p.id}>
                  {p.id === 'pro' && <span className="tip">{all.studio.planTip}</span>}
                  <PlanText p={p} heading="h3" />
                  <Link className={`btn${p.id === 'pro' ? '' : ' quiet'}`} href={f.start}>
                    {t('plans.start')}
                  </Link>
                </div>
              ))}
            </div>
          </NextIntlClientProvider>
          <p className="mute measure" style={{ paddingTop: 20 }}>
            {t('plans.upgrade')} {all.studio.quotaNote}
          </p>
        </>
      )}
      {f.pass && (
        <div className="once">
          <div className="stack-s">
            <h3 className="t-b t-l">{t('plans.once')}</h3>
            <p className="mute measure num">{t('plans.onceText', { size: f.pass.size, months: f.pass.months })}</p>
          </div>
          <div className="row wrap" style={{ gap: '12px 28px' }}>
            <span className="price">{f.pass.price}</span>
            <Link className="btn quiet" href={`${f.start}?for=event`}>
              {t('start')}
            </Link>
          </div>
        </div>
      )}
    </section>
  )
}
