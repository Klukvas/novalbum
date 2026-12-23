/**
 * Plan seed. Edit the numbers here and run `pnpm db:seed`: the seed upserts by id,
 * so existing subscribers move to the new limits without a migration.
 */
export const GB = 1_000_000_000
export const TB = 1000 * GB

export interface PlanSeed {
  id: string
  name: string
  /** Price in cents of `currency` per month. */
  priceMonth: number
  /** Price in cents per year. Only offered when `yearlyBilling` is on. */
  priceYear: number
  currency: 'USD'
  bytes: number
  /** null means unlimited. */
  albums: number | null
  customDomain: boolean
  fullBranding: boolean
  sort: number
}

export const yearlyBilling = process.env.YEARLY_BILLING === 'true'

export const plans: PlanSeed[] = [
  { id: 'trial', name: 'Trial', priceMonth: 0, priceYear: 0, currency: 'USD', bytes: 10 * GB, albums: 1, customDomain: false, fullBranding: false, sort: 0 },
  { id: 'start', name: 'Start', priceMonth: 1000, priceYear: 10000, currency: 'USD', bytes: 200 * GB, albums: null, customDomain: false, fullBranding: false, sort: 1 },
  { id: 'pro', name: 'Pro', priceMonth: 5000, priceYear: 50000, currency: 'USD', bytes: 1 * TB, albums: null, customDomain: false, fullBranding: false, sort: 2 },
  { id: 'studio', name: 'Studio', priceMonth: 10000, priceYear: 100000, currency: 'USD', bytes: 3 * TB, albums: null, customDomain: true, fullBranding: true, sort: 3 },
]

/** One-time payment for one album, for people who shoot rarely and couples without a photographer. */
export const eventPass = { price: 2900, currency: 'USD', bytes: 50 * GB, months: 12 } as const

export const limits = {
  /** Guests may exceed a full quota by this share, so a party never stops mid-evening. */
  guestOverflow: 0.1,
  guestAlbumBytes: 20 * GB,
  guestBytes: 2 * GB,
  guestFiles: 300,
  photoBytes: 100_000_000,
  videoBytes: 300_000_000,
  /** The photographer's own videos. */
  ownVideoBytes: 5 * GB,
  videoSeconds: 60,
  graceDays: 14,
  quarantineDays: 30,
  deletionDays: 30,
  exportDays: 7,
  exportPartBytes: 2 * GB,
  archiveMonths: Number(process.env.ARCHIVE_MONTHS || 12),
  reportsToHide: 3,
  staleUploadDays: 3,
  passNoticeDays: 14,
  wishSeconds: 60,
  wishesPerGuest: 3,
  wishBytes: 8_000_000,
  importFiles: 20_000,
} as const
