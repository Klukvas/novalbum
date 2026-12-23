import { env } from '../core/env'

export interface CheckoutArgs { photographerId: string; email: string; planId: string; interval: 'month' | 'year'; successUrl: string }
/** State of a subscription as the provider reports it, in our terms. */
export interface ProviderSub { id: string; customerId: string | null; planId: string | null; interval: 'month' | 'year'; status: 'ACTIVE' | 'PAST_DUE' | 'READ_ONLY' | 'CANCELED'; photographerId: string | null; periodEnd: Date | null; cancelAt: Date | null; updatedAt: Date }
export interface ProviderEvent { id: string; type: string; sub: ProviderSub | null; raw: unknown }

export abstract class PaymentProvider {
  abstract readonly name: string
  abstract checkout(a: CheckoutArgs): Promise<string>
  abstract change(subId: string, planId: string, interval: 'month' | 'year'): Promise<void>
  abstract cancel(subId: string): Promise<void>
  abstract portal(customerId: string): Promise<string>
  abstract fetch(subId: string): Promise<ProviderSub | null>
  /** Verifies the signature against the raw body and throws when it does not match. */
  abstract parseWebhook(raw: Buffer, signature: string | undefined): ProviderEvent
}
export const productKey = (planId: string, interval: string) => `${planId}:${interval}`
export const planOf = (productId: string | null) => { const e = Object.entries(env.CREEM_PRODUCTS).find(([, id]) => id === productId); if (!e) return null; const [planId, interval] = e[0].split(':'); return { planId: planId!, interval: (interval === 'year' ? 'year' : 'month') as 'month' | 'year' } }
