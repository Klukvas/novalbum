import type { Locale } from '@app/shared/dist/constants'

const TAG: Record<string, string> = { uk: 'uk-UA', pl: 'pl-PL', en: 'en-GB' }
export const tag = (l: string) => TAG[l] ?? 'en-GB'
export const AND: Record<Locale, string> = { uk: 'і', pl: 'i', en: '&' }
export const title = (a: { nameA: string; nameB: string | null }, l: string) => (a.nameB ? `${a.nameA} ${AND[l as Locale] ?? '&'} ${a.nameB}` : a.nameA)
export const dayText = (v: string, l: string) => new Date(v).toLocaleDateString(tag(l), { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' })
/** Capture time is camera wall time kept as UTC, so it is shown as UTC. */
export const clock = (t: number | string, l: string) => new Date(t).toLocaleTimeString(tag(l), { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })
export const localClock = (t: string, l: string) => { const d = new Date(t), today = new Date().toDateString() === d.toDateString(); return today ? d.toLocaleTimeString(tag(l), { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString(tag(l), { day: 'numeric', month: 'short' }) }
export const num = (n: number, l: string) => new Intl.NumberFormat(tag(l)).format(n)
const UNIT: Record<string, string[]> = { uk: ['КБ', 'МБ', 'ГБ', 'ТБ'], pl: ['KB', 'MB', 'GB', 'TB'], en: ['KB', 'MB', 'GB', 'TB'] }
export function bytes(n: number, l: string) {
  let v = n / 1000, i = 0
  while (v >= 999.5 && i < 3) { v /= 1000; i++ }
  return `${new Intl.NumberFormat(tag(l), { maximumFractionDigits: v < 10 && i > 0 ? 1 : 0 }).format(v)} ${(UNIT[l] ?? UNIT.en!)[i]}`
}
export const money = (n: number, currency: string, l: string) => new Intl.NumberFormat(tag(l), { style: 'currency', currency, currencyDisplay: 'narrowSymbol', maximumFractionDigits: 0 }).format(n)
export const duration = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
