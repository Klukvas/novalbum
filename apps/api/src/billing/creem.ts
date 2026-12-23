import { Injectable } from '@nestjs/common'
import { createHmac, timingSafeEqual } from 'node:crypto'
import { env } from '../core/env'
import { AppError } from '../core/errors'
import { CheckoutArgs, PASS_PRODUCT, PassCheckoutArgs, PaymentProvider, planOf, productKey, ProviderEvent, ProviderPass, ProviderSub } from './provider'

type Json = Record<string, unknown>
/** Creem sends either a bare id or an expanded object. */
const idOf = (v: unknown) => (typeof v === 'string' ? v : v && typeof v === 'object' && typeof (v as Json).id === 'string' ? ((v as Json).id as string) : null)
/** Timestamps are RFC 3339 strings or epoch milliseconds. */
const time = (v: unknown) => { const d = typeof v === 'number' || (typeof v === 'string' && v) ? new Date(v) : null; return d && !Number.isNaN(d.getTime()) ? d : null }
const STATUS: Record<string, ProviderSub['status']> = { active: 'ACTIVE', trialing: 'ACTIVE', scheduled_cancel: 'ACTIVE', past_due: 'PAST_DUE', unpaid: 'READ_ONLY', paused: 'READ_ONLY', canceled: 'CANCELED' }

export function verifyCreem(raw: Buffer, signature: string | undefined, secret: string) {
  const given = Buffer.from((signature ?? '').trim(), 'hex'), want = createHmac('sha256', secret).update(raw).digest()
  if (!secret || given.length !== want.length || !timingSafeEqual(given, want)) throw new AppError(401, 'bad_signature')
}
export function parseCreemSub(o: Json, fallbackTime: Date): ProviderSub {
  const status = STATUS[String(o.status)]
  // An unknown status must fail loudly, so the delivery is retried after a fix instead of being guessed.
  if (!status || typeof o.id !== 'string') throw new Error(`creem: unknown subscription state ${String(o.status)}`)
  const product = idOf(o.product) ?? (Array.isArray(o.items) ? ((o.items[0] as Json | undefined)?.product_id as string | undefined) ?? null : null)
  const plan = planOf(product), meta = (o.metadata ?? {}) as Json, periodEnd = time(o.current_period_end_date)
  return { id: o.id, customerId: idOf(o.customer), planId: plan?.planId ?? null, interval: plan?.interval ?? 'month', status, photographerId: typeof meta.photographer_id === 'string' ? meta.photographer_id : null, periodEnd, cancelAt: o.status === 'scheduled_cancel' ? periodEnd : null, updatedAt: time(o.updated_at) ?? fallbackTime }
}
/** Null when the checkout is for something else: subscriptions fire the same event and have their own. */
export function parseCreemPass(o: Json): ProviderPass | null {
  const product = env.CREEM_PRODUCTS[PASS_PRODUCT]
  if (typeof o.id !== 'string' || !product || idOf(o.product) !== product) return null
  const order = (o.order && typeof o.order === 'object' ? o.order : {}) as Json, meta = (o.metadata ?? {}) as Json, text = (v: unknown) => (typeof v === 'string' ? v : null)
  return { checkoutId: o.id, orderId: text(order.id), paid: o.status === 'completed' && order.status === 'paid' && order.type !== 'recurring', photographerId: text(meta.photographer_id), albumId: text(meta.album_id), amount: typeof order.amount === 'number' ? order.amount : null, currency: text(order.currency) }
}
export function parseCreemEvent(raw: Buffer): ProviderEvent {
  const e = JSON.parse(raw.toString('utf8')) as Json
  if (typeof e.id !== 'string' || typeof e.eventType !== 'string') throw new AppError(400, 'invalid_input')
  const object = (e.object ?? {}) as Json
  // expired is ignored on purpose: Creem keeps charging attempts going until canceled arrives.
  const isSub = e.eventType.startsWith('subscription.') && e.eventType !== 'subscription.expired'
  const isPass = e.eventType === 'checkout.completed'
  if ((isSub || isPass) && object.mode && (object.mode === 'prod') !== env.CREEM_LIVE) return { id: e.id, type: `${e.eventType} (wrong mode)`, sub: null, pass: null, raw: e }
  return { id: e.id, type: e.eventType, sub: isSub ? parseCreemSub(object, time(e.created_at) ?? new Date()) : null, pass: isPass ? parseCreemPass(object) : null, raw: e }
}

/** https://docs.creem.io: x-api-key auth, separate hosts for test and live. */
@Injectable()
export class CreemProvider extends PaymentProvider {
  readonly name = 'creem'
  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch((env.CREEM_LIVE ? 'https://api.creem.io' : 'https://test-api.creem.io') + path, { method, headers: { 'x-api-key': env.CREEM_API_KEY!, accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15_000) })
    if (res.status === 404) throw new AppError(404, 'not_found')
    if (!res.ok) throw new Error(`creem ${method} ${path.split('?')[0]} ${res.status}: ${(await res.text()).slice(0, 300)}`)
    return res.json() as Promise<T>
  }
  private product(planId: string, interval: string) { const id = env.CREEM_PRODUCTS[productKey(planId, interval)]; if (!id) throw new AppError(503, 'billing_unavailable'); return id }
  async checkout(a: CheckoutArgs) { return (await this.call<{ checkout_url: string }>('POST', '/v1/checkouts', { product_id: this.product(a.planId, a.interval), success_url: a.successUrl, customer: { email: a.email }, metadata: { photographer_id: a.photographerId } })).checkout_url }
  async checkoutPass(a: PassCheckoutArgs) {
    const product = env.CREEM_PRODUCTS[PASS_PRODUCT]
    if (!product) throw new AppError(503, 'billing_unavailable')
    const r = await this.call<{ id: string; checkout_url: string }>('POST', '/v1/checkouts', { product_id: product, success_url: a.successUrl, customer: { email: a.email }, metadata: { photographer_id: a.photographerId, album_id: a.albumId } })
    return { id: r.id, url: r.checkout_url }
  }
  async fetchPass(id: string) { try { return parseCreemPass(await this.call<Json>('GET', `/v1/checkouts?checkout_id=${encodeURIComponent(id)}`)) } catch (e) { if (e instanceof AppError && e.getStatus() === 404) return null; throw e } }
  async change(id: string, planId: string, interval: 'month' | 'year') { await this.call('POST', `/v1/subscriptions/${encodeURIComponent(id)}/upgrade`, { product_id: this.product(planId, interval), update_behavior: 'proration-charge-immediately' }) }
  async cancel(id: string) { await this.call('POST', `/v1/subscriptions/${encodeURIComponent(id)}/cancel`, { mode: 'scheduled', onExecute: 'cancel' }) }
  async portal(customerId: string) { return (await this.call<{ customer_portal_link: string }>('POST', '/v1/customers/billing', { customer_id: customerId })).customer_portal_link }
  async fetch(id: string) { try { return parseCreemSub(await this.call<Json>('GET', `/v1/subscriptions?subscription_id=${encodeURIComponent(id)}`), new Date()) } catch (e) { if (e instanceof AppError && e.getStatus() === 404) return null; throw e } }
  parseWebhook(raw: Buffer, signature: string | undefined) { verifyCreem(raw, signature, env.CREEM_WEBHOOK_SECRET); return parseCreemEvent(raw) }
}
