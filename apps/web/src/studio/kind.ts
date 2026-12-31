import type { AccountKind } from '@app/shared'

/** Who the studio talks to. Only an account that chose "My event" is a host; older accounts (no kind) keep the photographer's view. */
export const isHost = (me: { kind?: AccountKind | null }) => me.kind === 'EVENT'

const LINKS = [['', 'albums'], ['/leads', 'leads'], ['/report', 'report'], ['/brand', 'brand'], ['/profile', 'profile'], ['/billing', 'billing'], ['/settings', 'settings']] as const
/** Enquiries, the report, brand and the public profile serve a photographer's business; a host does not see them in the menu, though the addresses still open. */
const PHOTOGRAPHER_ONLY = new Set<string>(['leads', 'report', 'brand', 'profile'])
/** A host whose enquiry button is still on, or who has unanswered enquiries (say, after switching from photographer), keeps «Enquiries» and its e-mail, so no enquiry goes unseen. */
export const keepsLeads = (me: { kind?: AccountKind | null; newLeads: number; brand: { leadMode: 'FORM' | 'LINK' | 'OFF' } }) => !isHost(me) || me.brand.leadMode !== 'OFF' || me.newLeads > 0
export const studioLinks = (host: boolean, leads = !host) => LINKS.filter(([, k]) => !host || !PHOTOGRAPHER_ONLY.has(k) || (k === 'leads' && leads))

/** The logo hint is closed per browser and account: it is a nudge, not a setting, so it needs no column, and two accounts on one browser keep their own. */
export const logoHintKey = (id: string) => `logo-hint-${id}`
export const showLogoHint = (me: { kind?: AccountKind | null; brand: { logo: string | null } }, closed: boolean) => !isHost(me) && !me.brand.logo && !closed

/** What the sign-up form sends. `own` is kept for the release before this one, which reads it to switch off the enquiry button. */
export function registerBody(v: Record<string, string>, o: { kind: AccountKind | null; locale: string; ref?: string; termsVersion?: string }) {
  const { kind: _, ...rest } = v
  return { ...rest, locale: o.locale, ref: o.ref, termsVersion: o.termsVersion, kind: o.kind ?? undefined, own: o.kind === 'EVENT' }
}
