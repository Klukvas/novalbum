/** One guest in a "shared by" filter. */
export interface GuestCount {
  id: string
  name: string | null
  count: number
}

/**
 * The one order of guests in every "shared by" filter, the couple's and the photographer's: most photos first, named
 * before unnamed, then by name, then by id so equal rows never swap. The API sorts the couple's list by the same rule.
 * Returns a new array.
 */
export function sortGuests<T extends GuestCount>(guests: readonly T[], locale?: string): T[] {
  const collator = new Intl.Collator(locale)
  const unnamed = (g: GuestCount) => (g.name === null ? 1 : 0)
  return [...guests].sort(
    (x, y) => y.count - x.count || unnamed(x) - unnamed(y) || collator.compare(x.name ?? '', y.name ?? '') || x.id.localeCompare(y.id),
  )
}
