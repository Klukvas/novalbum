import { getTranslations } from 'next-intl/server'
import type { AlbumPublic } from '@app/shared'
import { Join } from '@/guest/gate'
import { detectLocale } from '@/i18n'
import { load } from '@/lib/server'
import { Message } from '@/ui/message'
import { Names } from '@/ui/names'

export async function generateMetadata({ params }: { params: Promise<{ token: string }> }) {
  const { data: a } = await load<AlbumPublic>(`/g/${encodeURIComponent((await params).token)}`), t = await getTranslations({ locale: await detectLocale(a?.locale), namespace: 'guest' })
  return { title: t('joinTitle'), robots: { index: false } }
}
export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params, { data: a } = await load<AlbumPublic>(`/g/${encodeURIComponent(token)}`), locale = await detectLocale(a?.locale), t = await getTranslations({ locale, namespace: 'guest' }), tc = await getTranslations({ locale, namespace: 'common' })
  if (!a) return <Message title={tc('notFoundTitle')} text={tc('notFoundText')} />
  return <main className="page stack" style={{ paddingBlock: 'clamp(40px,12vh,120px) 72px' }}><Names a={a.nameA} b={a.nameB} locale={locale} /><h2 className="d-m" style={{ marginTop: 20 }}>{t('joinTitle')}</h2><p className="t-l mute measure">{t('joinText')}</p><Join token={token} /></main>
}
