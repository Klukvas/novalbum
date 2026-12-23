const EU = new Set('AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE IS LI NO'.split(' '))
/** EU and EEA: GDPR article 9 applies to face search. */
export const isEu = (country: string) => EU.has(country)
