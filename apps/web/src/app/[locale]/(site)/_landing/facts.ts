import 'server-only'
import { limits } from '@app/config'
import { CARD_DESIGNS, CARD_SIZES } from '@app/shared/dist/contracts'
import type { Locale } from '@app/shared/dist/constants'
import { getTranslations } from 'next-intl/server'
import { bytes, money, num, tag } from '@/lib/format'
import { loadOrNothing, runtimeConfig } from '@/lib/server'
import type { Me, PlanRow } from '@/studio/types'

export type T = Awaited<ReturnType<typeof getTranslations<'landing'>>>
type Pass = NonNullable<Me['pass']>

/** Everything the landing states as a number, read from the API and `@app/config`, never typed into the copy.
 * The API parts are null while the API is away, and the sections that need them leave those lines out. */
export interface Facts {
  locale: Locale
  start: string
  demo: string | null
  facesEnabled: boolean
  facesEu: boolean
  plans: PlanRow[]
  /** The free plan, when the API listed one with a fixed number of albums. */
  free: { albums: number; size: string } | null
  pass: (Omit<Pass, 'bytes' | 'price'> & { size: string; price: string; cents: number }) | null
  domainPlan: string | null
  card: { designs: number; sizes: string }
  video: { length: string; size: string }
  wishes: { length: string; count: number }
  guests: { guestBytes: string; guestFiles: string }
  importFiles: string
  reportsToHide: number
  archive: { months: number; days: number }
}

/** The archive letter goes out this many days before the originals leave the album (`archiveOriginals` in api/src/jobs/cron.ts). */
const ARCHIVE_NOTICE_DAYS = 30

/** "1 min" or "45 s", the way the guest upload screen writes a video length. */
const length = (seconds: number, l: string) => new Intl.NumberFormat(tag(l), { style: 'unit', unit: seconds % 60 ? 'second' : 'minute', unitDisplay: 'short' }).format(seconds % 60 ? seconds : seconds / 60)

export async function facts(locale: Locale): Promise<Facts> {
  const [plansRes, passRes] = await Promise.all([loadOrNothing<PlanRow[]>('/plans'), loadOrNothing<{ offer: Me['pass'] }>('/plans/event')])
  const plans = Array.isArray(plansRes.data) ? plansRes.data : [], offer = passRes.data?.offer ?? null
  const trial = plans.find((p) => p.id === 'trial'), { demo, facesEnabled, facesEu } = runtimeConfig()
  const t = await getTranslations({ locale, namespace: 'landing' })
  const sizes = CARD_SIZES.map((s) => (s === 'sheet' ? t('how.sheet') : s))
  return {
    locale, start: `/${locale}/register`, demo, facesEnabled, facesEu, plans,
    free: trial && trial.albums !== null ? { albums: trial.albums, size: bytes(trial.bytes, locale) } : null,
    pass: offer ? { currency: offer.currency, months: offer.months, cents: offer.price, size: bytes(offer.bytes, locale), price: money(offer.price / 100, offer.currency, locale) } : null,
    domainPlan: plans.find((p) => p.customDomain)?.name ?? null,
    card: { designs: CARD_DESIGNS.length, sizes: new Intl.ListFormat(tag(locale), { type: 'disjunction' }).format(sizes) },
    video: { length: length(limits.videoSeconds, locale), size: bytes(limits.videoBytes, locale) },
    wishes: { length: length(limits.wishSeconds, locale), count: limits.wishesPerGuest },
    guests: { guestBytes: bytes(limits.guestBytes, locale), guestFiles: num(limits.guestFiles, locale) },
    importFiles: num(limits.importFiles, locale),
    reportsToHide: limits.reportsToHide,
    archive: { months: limits.archiveMonths, days: ARCHIVE_NOTICE_DAYS },
  }
}
