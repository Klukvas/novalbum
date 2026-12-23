/** Kept free of zod so browser bundles stay small. */
export const LOCALES = ['uk', 'pl', 'en'] as const
export type Locale = (typeof LOCALES)[number]
export const REACTIONS = ['heart', 'laugh', 'wow', 'tears', 'clap'] as const
export const LEAD_CURRENCIES = ['UAH', 'PLN', 'EUR', 'USD'] as const
export const FONT_PAIRS = ['journal', 'classic', 'modern', 'soft'] as const
export type FontPair = (typeof FONT_PAIRS)[number]
