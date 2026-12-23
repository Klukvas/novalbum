import { fitNames } from '@app/shared/dist/names'
import { AND } from '@/lib/format'
import type { Locale } from '@app/shared/dist/constants'

/** The hero of every album. Sizes are precomputed per breakpoint so long names shrink instead of wrapping. */
export function Names({ a, b, locale, as: Tag = 'h1', small }: { a: string; b: string | null; locale: Locale; as?: 'h1' | 'h2'; small?: boolean }) {
  if (small) return <Tag className="d-m">{a}{b && <> <i>{AND[locale]}</i> {b}</>}</Tag>
  const size = { '--fs': fitNames(a, b, 320, 66), '--fm': fitNames(a, b, 700, 116), '--fl': fitNames(a, b, 470, 116) } as React.CSSProperties
  return <Tag className="names" style={size}>{a}{b && <><br /><i>{AND[locale]}</i> {b}</>}</Tag>
}
