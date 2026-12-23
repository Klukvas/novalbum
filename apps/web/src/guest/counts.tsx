'use client'
import { useLocale, useTranslations } from 'next-intl'
import { num } from '@/lib/format'
import { useAlbum } from './context'

/** Photo counts under the names. A zero is left out: "0 from guests" says nothing useful. */
export function Counts() {
  const { photographer: p, guests: g } = useAlbum().album.counts, t = useTranslations('guest'), l = useLocale()
  const text = p && g ? t('counts', { p: num(p, l), g: num(g, l) }) : p ? t('countsPhotographer', { p: num(p, l) }) : g ? t('countsGuests', { g: num(g, l) }) : null
  return text && <><br />{text}</>
}
