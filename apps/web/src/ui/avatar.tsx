import type { CSSProperties } from 'react'
import { avatarTone, initials, nameKey } from '@app/shared/dist/identity'
import { AnimalMark, isAnimal } from './animals'

export type AvatarSize = 'sm' | 'md' | 'lg'

const SIZES: Record<AvatarSize, { box: string; font: string }> = {
  sm: { box: 'var(--s5)', font: 'var(--text-xs)' },
  md: { box: 'var(--s6)', font: 'var(--text-s)' },
  lg: { box: 'calc(var(--s6) + var(--s2))', font: 'var(--text-m)' },
}

/**
 * Neutral steps only: DESIGN.md keeps hues for photos and flags. Built from existing tokens, so both themes follow.
 * Letter contrast (light / dark): 16 / 13.3, 12.7 / 10.8, 7.8 / 5.6, 5.7 / 7.1. Length must equal AVATAR_TONES.
 */
const TONES: readonly { background: string; color: string }[] = [
  { background: 'var(--raised)', color: 'var(--ink)' },
  { background: 'var(--line)', color: 'var(--ink)' },
  { background: 'color-mix(in srgb, var(--ink-2) 40%, var(--line))', color: 'var(--ink)' },
  { background: 'var(--ink-2)', color: 'var(--bg)' },
]

/** Silhouettes: --ink-2 on --raised, 5.2:1 light and 5.8:1 dark. */
const ANIMAL_TONE = { background: 'var(--raised)', color: 'var(--ink-2)' }

/** Head and shoulders for a guest who has no name yet, so the row never shows an empty disc. */
const NAMELESS = 'M8.4 9.4a3.6 3.6 0 1 0 7.2 0a3.6 3.6 0 1 0 -7.2 0ZM5.6 19.4C5.6 15.8 8.4 13.6 12 13.6C15.6 13.6 18.4 15.8 18.4 19.4Z'

type AvatarProps = {
  name: string | null | undefined
  animal?: string | null
  /** The album's nickname setting. Off means initials even for guests who picked an animal before it was switched off. */
  nicknames?: boolean
  size?: AvatarSize
}

/** A guest's mark next to their name. The name beside it carries the meaning, so it is hidden from screen readers. */
export function Avatar({ name, animal, nicknames = true, size = 'md' }: AvatarProps) {
  const { box, font } = SIZES[size]
  // Two wide capitals ("ШЩ") do not fit 24 px at the smallest text size, so the small mark keeps the first one.
  const all = name ? initials(name) : ''
  const letters = size === 'sm' ? (Array.from(all)[0] ?? '') : all
  const mark = nicknames && isAnimal(animal) ? animal : null
  const tone = mark || !letters ? ANIMAL_TONE : (TONES[avatarTone(nameKey(name ?? ''))] ?? ANIMAL_TONE)
  const style: CSSProperties = {
    ...tone,
    width: box,
    height: box,
    flex: 'none',
    display: 'inline-grid',
    placeItems: 'center',
    overflow: 'hidden',
    borderRadius: '50%',
    boxShadow: 'inset 0 0 0 1px var(--line)',
    font,
    fontWeight: 500,
    lineHeight: 1,
    userSelect: 'none',
  }

  return (
    <span className="avatar" aria-hidden style={style}>
      {mark ? (
        <AnimalMark animal={mark} size="100%" />
      ) : letters ? (
        letters
      ) : (
        <svg width="100%" height="100%" viewBox="0 0 24 24" fill="currentColor" aria-hidden focusable="false">
          <path d={NAMELESS} />
        </svg>
      )}
    </span>
  )
}
