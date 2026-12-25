import type { Facts, T } from './facts'
import { FacesGrid } from './faces-grid'

/** Off by default, consent with every selfie, nothing kept (faces.controller.ts, faces.service.ts). While
 * `FACES_EU_ENABLED` is off, the API refuses search for accounts in the EU/EEA, and the page says so. */
export const EuNote = ({ t, f }: { t: T; f: Facts }) => !f.facesEu && <p className="ld-note">{t('faces.eu')}</p>

export function Faces({ t, f }: { t: T; f: Facts }) {
  return <section id="faces" className="ld-sec ld-split" aria-labelledby="ld-faces">
    <div className="ld-head"><h2 id="ld-faces">{t('faces.title')}</h2><p className="t-l mute measure">{t('faces.text')}</p><EuNote t={t} f={f} /></div>
    <div className="ld-faces-side">
      <ul className="ld-facts">
        <li>{t('faces.off')}</li>
        <li>{t('faces.consent')}</li>
        <li>{t('faces.erase')}</li>
        <li>{t('faces.age')}</li>
      </ul>
      <FacesGrid t={t} />
    </div>
  </section>
}
