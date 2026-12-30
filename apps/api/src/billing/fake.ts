import { Injectable } from '@nestjs/common'
import { createHmac, randomUUID } from 'node:crypto'
import { env } from '../core/env'
import { AppError, notFound } from '../core/errors'
import { RedisService } from '../core/redis'
import { eventPass } from '@app/config'
import { parseCreemEvent, parseCreemPass, parseCreemSub, verifyCreem } from './creem'
import { CheckoutArgs, PASS_PRODUCT, PassCheckoutArgs, PaymentProvider, productKey } from './provider'

// The fake speaks Creem's exact wire format, so local runs exercise the real parser and signature check.
if (env.BILLING_DRIVER === 'fake') for (const p of ['start', 'pro', 'studio']) for (const i of ['month', 'year']) env.CREEM_PRODUCTS[productKey(p, i)] ??= `prod_${p}_${i}`
if (env.BILLING_DRIVER === 'fake') env.CREEM_PRODUCTS[PASS_PRODUCT] ??= 'prod_event_once'

@Injectable()
export class FakeProvider extends PaymentProvider {
  readonly name = 'fake'
  constructor(private readonly redis: RedisService) { super() }
  private load = async (id: string) => { const v = await this.redis.client.get(`fake:${id}`); if (!v) throw notFound(); return JSON.parse(v) as Record<string, unknown> }
  private save = (o: Record<string, unknown>) => this.redis.client.set(`fake:${o.id as string}`, JSON.stringify(o))
  async checkout(a: CheckoutArgs) {
    const id = `ch_${randomUUID()}`
    await this.save({ id, ...a })
    return `${env.APP_URL}/fake-checkout?id=${id}`
  }
  async checkoutPass(a: PassCheckoutArgs) {
    const id = `ch_${randomUUID()}`
    await this.save({ id, object: 'checkout', mode: 'test', status: 'pending', product: { id: env.CREEM_PRODUCTS[PASS_PRODUCT] }, metadata: { photographer_id: a.photographerId, album_id: a.albumId }, successUrl: a.successUrl })
    return { id, url: `${env.APP_URL}/fake-checkout?id=${id}` }
  }
  async fetchPass(id: string) { try { return parseCreemPass(await this.load(id)) } catch { return null } }
  /** What the pretend payment page does when "Pay" is pressed. */
  async pay(checkoutId: string) {
    const once = await this.load(checkoutId)
    if (once.object === 'checkout') {
      await this.emit('checkout.completed', { ...once, status: 'completed', order: { id: `ord_${randomUUID()}`, status: 'paid', type: 'onetime', amount: eventPass.price, currency: eventPass.currency } })
      return once.successUrl as string
    }
    const c = once as unknown as CheckoutArgs & { subId?: string }
    const sub = { id: c.subId ?? `sub_${randomUUID()}`, mode: 'test', status: 'active', product: { id: env.CREEM_PRODUCTS[productKey(c.planId, c.interval)] }, customer: { id: `cust_${c.photographerId}` }, metadata: { photographer_id: c.photographerId }, current_period_end_date: new Date(Date.now() + (c.interval === 'year' ? 365 : 30) * 86_400_000).toISOString() }
    await this.save({ ...(c as unknown as Record<string, unknown>), id: checkoutId, subId: sub.id })
    await this.emit('subscription.paid', sub)
    return c.successUrl
  }
  async emit(type: string, sub: Record<string, unknown>) {
    const o = { ...sub, updated_at: new Date().toISOString() }
    await this.save(o)
    const raw = JSON.stringify({ id: `evt_${randomUUID()}`, eventType: type, created_at: Date.now(), object: o })
    const res = await fetch(`http://127.0.0.1:${env.PORT}/api/webhooks/billing`, { method: 'POST', headers: { 'content-type': 'application/json', 'creem-signature': createHmac('sha256', env.CREEM_WEBHOOK_SECRET).update(raw).digest('hex') }, body: raw })
    if (!res.ok) throw new Error(`webhook ${res.status}`)
  }
  async simulate(subId: string, event: 'past_due' | 'paid' | 'unpaid' | 'canceled') { await this.emit(`subscription.${event}`, { ...(await this.load(subId)), status: event === 'paid' ? 'active' : event }) }
  async change(id: string, planId: string, interval: 'month' | 'year') { await this.emit('subscription.update', { ...(await this.load(id)), product: { id: env.CREEM_PRODUCTS[productKey(planId, interval)] } }) }
  async cancel(id: string) { await this.emit('subscription.scheduled_cancel', { ...(await this.load(id)), status: 'scheduled_cancel' }) }
  async portal() { return `${env.APP_URL}/uk/studio/billing` }
  async fetch(id: string) { try { return parseCreemSub(await this.load(id), new Date()) } catch (e) { if (e instanceof AppError && e.getStatus() === 404) return null; throw e } }
  parseWebhook(raw: Buffer, signature: string | undefined) { verifyCreem(raw, signature, env.CREEM_WEBHOOK_SECRET); return parseCreemEvent(raw) }
}
