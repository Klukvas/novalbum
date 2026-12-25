'use client'
import { useLocale, useTranslations } from 'next-intl'
import { useEffect, useState } from 'react'
import type { GuestFilterItem } from '@app/shared'
import { api } from '@/lib/api'
import { sortGuests } from '@/lib/guest-order'
import { Select } from '@/ui/controls'
import { useAlbum } from './context'

/** Same width as `.filter` in guest.css, so the couple and the photographer see one control. */
export const FILTER_MAX_WIDTH = 420

/**
 * Labels for the filter options. Nameless guests would all read "Guest without a name", so from the second one on they
 * get a number. The numbers follow the guest id, not the photo count, so a guest keeps their number as photos arrive.
 */
export function guestLabels(guests: { id: string; name: string | null }[], nameless: string, numbered: (n: number) => string): Map<string, string> {
  const unnamed = guests.filter((g) => !g.name).map((g) => g.id).sort()
  const numbers = new Map(unnamed.map((id, i) => [id, i]))
  return new Map(guests.map((g) => {
    const n = numbers.get(g.id)
    return [g.id, g.name ?? (n ? numbered(n + 1) : nameless)]
  }))
}

/**
 * The couple's "shared by" filter above the guests' photos. A native select copes with a wedding of 200 guests at 360 px
 * and reads well to screen readers. With one guest there is nothing to choose, so it stays away.
 */
export function GuestFilter({ value, onChange }: { value: string; onChange: (guestId: string) => void }) {
  const { album, base } = useAlbum(), t = useTranslations('guest'), locale = useLocale(), [guests, setGuests] = useState<GuestFilterItem[]>([])
  // A failed list only hides the filter: the photos below still load on their own.
  useEffect(() => { api<GuestFilterItem[]>('GET', `${base}/guests`).then(setGuests, () => setGuests([])) }, [base, album.version])
  if (guests.length < 2 && !value) return null
  const count = new Intl.NumberFormat(locale), labels = guestLabels(guests, t('filterNameless'), (n) => t('filterNamelessN', { n }))
  return (
    <div className="page filter">
      <Select label={t('filterLabel')} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{t('filterAll')}</option>
        {sortGuests(guests, locale).map((g) => <option key={g.id} value={g.id}>{`${labels.get(g.id)} (${count.format(g.count)})`}</option>)}
      </Select>
    </div>
  )
}
