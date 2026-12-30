import { ChevronDown } from 'lucide-react'
import type { Facts, T } from './facts'

/** Native disclosures: they open, close and are found by in-page search without JavaScript. */
export function Faq({ t, f }: { t: T; f: Facts }) {
  const items = [
    { key: 'app', q: t('faq.appQ'), a: t('faq.appA') },
    { key: 'who', q: t('faq.whoQ'), a: t('faq.whoA') },
    { key: 'keep', q: t('faq.keepQ'), a: t('faq.keepA', f.archive) },
    { key: 'quality', q: t('faq.qualityQ'), a: t('faq.qualityA') },
    { key: 'signal', q: t('faq.signalQ'), a: t('faq.signalA') },
    { key: 'video', q: t('faq.videoQ'), a: t('faq.videoA', f.video) },
    { key: 'cancel', q: t('faq.cancelQ'), a: f.free ? t('faq.cancelA', f.free) : t('faq.cancelAny') },
    { key: 'faces', q: t('faq.facesQ'), a: !f.facesEnabled ? t('faces.unavailable') : f.facesEu ? t('faq.facesA') : `${t('faq.facesA')} ${t('faces.eu')}` },
  ]
  return <section id="faq" className="ld-sec ld-split" aria-labelledby="ld-faq">
    <div className="ld-head"><h2 id="ld-faq" data-m="head">{t('faq.title')}</h2></div>
    <div className="ld-faq">{items.map((x) => <details key={x.key}>
      <summary><h3 className="t-l">{x.q}</h3><ChevronDown className="ld-faq-chev" size={20} strokeWidth={1.5} aria-hidden /></summary>
      <p className="mute measure num">{x.a}</p>
    </details>)}</div>
  </section>
}
