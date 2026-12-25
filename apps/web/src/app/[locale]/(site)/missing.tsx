// Its own stylesheet: the page is also served from [locale]/not-found.tsx and global-not-found.tsx, outside (site)/layout.
import './site.css'
import Link from 'next/link'
import { getTranslations } from 'next-intl/server'
import type { Locale } from '@app/shared/dist/constants'
import { SiteFoot, SiteHead } from './frame'

/** The public site's 404: inside the site frame, in the visitor's language, with a way home and to the blog. */
export async function SiteMissing({ locale }: { locale: Locale }) {
  const t = await getTranslations({ locale, namespace: 'landing' })
  return (
    <div className="page post">
      <SiteHead locale={locale} />
      <main>
        <header className="post-h">
          <h1>{t('missingTitle')}</h1>
          <p className="t-l mute measure">{t('missingText')}</p>
        </header>
        <div className="row wrap" style={{ gap: 12 }}>
          <Link className="btn" href={`/${locale}`}>
            {t('missingHome')}
          </Link>
          <Link className="btn quiet" href={`/${locale}/blog`}>
            {t('blog')}
          </Link>
        </div>
      </main>
      <SiteFoot locale={locale} />
    </div>
  )
}
