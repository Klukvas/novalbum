import { Pic, SCREEN } from '@/lib/pic'
import { Carousel } from './carousel'
import type { Facts, T } from './facts'

/** The captured guest screens (`public/demo/screens/{locale}`, see its README), in the order a guest meets them. */
export const SLIDES = [
  { name: 'album', caption: 'inside.album', alt: 'inside.albumAlt' },
  { name: 'feed', caption: 'inside.feed', alt: 'inside.feedAlt' },
  { name: 'upload', caption: 'inside.upload', alt: 'inside.uploadAlt' },
  { name: 'consent', caption: 'inside.consent', alt: 'inside.consentAlt' },
  { name: 'lightbox', caption: 'inside.lightbox', alt: 'inside.lightboxAlt' },
] as const

/** A track that scrolls and snaps on its own, so every slide is there without JavaScript. The list takes focus,
 * so the keyboard reaches it; the island adds buttons and arrow keys. Every screen loads lazily: the section is well
 * below the first screen. */
function Track({ t, f, slides }: { t: T; f: Facts; slides: readonly (typeof SLIDES)[number][] }) {
  return <ul className="ld-shots" data-m="slide" tabIndex={0} aria-label={t('inside.list')}>{slides.map((s) => <li key={s.name}><figure>
    <div className="site-phone"><Pic n={`screens/${f.locale}/${s.name}`} kind={SCREEN} sizes="(min-width:1100px) 280px, 220px" alt={t(s.alt)} /></div>
    <figcaption className="mute t-s">{t(s.caption)}</figcaption>
  </figure></li>)}</ul>
}

export function Inside({ t, f }: { t: T; f: Facts }) {
  const slides = f.facesEnabled ? SLIDES : SLIDES.filter((s) => s.name !== 'consent' && s.name !== 'album')
  const labels = { prev: t('inside.prev'), next: t('inside.next'), positions: slides.map((_, i) => t('inside.position', { n: i + 1, total: slides.length })),
    range: t('inside.range', { from: '{from}', to: '{to}', total: slides.length }) }
  return <section id="inside" className="ld-sec" aria-labelledby="ld-inside">
    <div className="ld-head"><h2 id="ld-inside" data-m="head">{t('inside.title')}</h2><p className="t-l mute measure">{t('inside.text')}</p></div>
    <Carousel labels={labels}><Track t={t} f={f} slides={slides} /></Carousel>
  </section>
}
