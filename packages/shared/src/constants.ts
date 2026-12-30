/** Kept free of zod so browser bundles stay small. */
export const LOCALES = ['uk', 'pl', 'en'] as const
export type Locale = (typeof LOCALES)[number]
export const REACTIONS = ['heart', 'laugh', 'wow', 'tears', 'clap'] as const
export const LEAD_CURRENCIES = ['UAH', 'PLN', 'EUR', 'USD'] as const
export const FONT_PAIRS = ['journal', 'classic', 'modern', 'soft'] as const
export type FontPair = (typeof FONT_PAIRS)[number]
/** Animals behind the ready-made guest names. The phrases live in the dictionary as `guest.nick.<id><1|2|3>`. */
export const ANIMALS = ['otter', 'hedgehog', 'owl', 'fox', 'bear', 'rabbit', 'cat', 'panda', 'penguin', 'squirrel'] as const
export type Animal = (typeof ANIMALS)[number]
export const NICKNAMES_PER_ANIMAL = 3

export const FACE_CONSENT_VERSION = '2'
const EU = new Set('AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE IS LI NO'.split(' '))
export const facesAllowed = (country: string, enabled: boolean, eu: boolean) => enabled && (eu || !EU.has(country))
