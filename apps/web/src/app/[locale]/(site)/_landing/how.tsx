import type { Facts, T } from './facts'

/** Four steps from an empty album to a guest finding themselves. Card designs, sizes and the video length come from code. */
export function How({ t, f }: { t: T; f: Facts }) {
  const steps = [
    { key: 'card', title: t('how.cardTitle'), text: t('how.cardText', f.card) },
    { key: 'scan', title: t('how.scanTitle'), text: t('how.scanText') },
    { key: 'add', title: t('how.addTitle'), text: t('how.addText', { length: f.video.length }) },
    { key: 'find', title: t('how.findTitle'), text: t('how.findText') },
  ]
  return <section id="how" className="ld-sec" aria-labelledby="ld-how">
    <h2 id="ld-how">{t('nav.how')}</h2>
    <ol className="ld-steps">{steps.map((s) => <li key={s.key} className="reveal"><h3 className="t-b t-l">{s.title}</h3><p className="mute">{s.text}</p></li>)}</ol>
  </section>
}
