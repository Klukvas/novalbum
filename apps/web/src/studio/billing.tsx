'use client'
import { useLocale, useTranslations } from 'next-intl'
import { useEffect, useState } from 'react'
import { api } from '@/lib/api'
import { useConfig } from '@/lib/config'
import { bytes, dayText, money } from '@/lib/format'
import { Alert, Confirm, useAction, useToast } from '@/ui/controls'
import { ShareLinks } from '@/ui/share'
import Link from 'next/link'
import { isHost } from './kind'
import { useStudio } from './shell'
import type { PlanRow } from './types'

/** `heading` lets a page whose section is already an h2 (the landing's pricing) keep the outline in order. */
export function PlanText({ p, year, heading: Heading = 'h2' }: { p: PlanRow; year?: boolean; heading?: 'h2' | 'h3' }) {
  const t = useTranslations('studio'), tc = useTranslations('common'), l = useLocale()
  return <><Heading className="t-b t-l">{p.id === 'trial' ? tc('trial') : p.name}</Heading><p><span className="price">{money((year ? p.priceYear : p.priceMonth) / 100, p.currency, l)}</span> <span className="mute">{t(!p.priceMonth ? 'freeNote' : year ? 'perYear' : 'perMonth')}</span></p><ul className="mute"><li>{t('planBytes', { size: bytes(p.bytes, l) })}</li><li>{p.albums === null ? t('planUnlimited') : t('planAlbums', { n: p.albums })}</li>{p.customDomain && <li>{t('planDomain')}</li>}</ul></>
}
export function Billing({ paid }: { paid: boolean }) {
  const { me, refresh } = useStudio(), host = isHost(me), t = useTranslations('studio'), tc = useTranslations('common'), l = useLocale(), a = useAction(), toast = useToast(), { fakeBilling } = useConfig(), [year, setYear] = useState(me.plan.interval === 'year'), live = me.plan.status !== 'CANCELED' && me.plan.hasCustomer, bonus = me.plan.bonusUntil, paying = me.plan.id !== 'trial' && !bonus
  // Only the webhook changes a plan. The return page waits for it instead of trusting the address bar.
  const [wait, setWait] = useState(paid && !paying)
  useEffect(() => { if (!paid) return; history.replaceState(null, '', location.pathname); if (!wait) toast(t('planPaid')) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!wait) return; if (paying) { setWait(false); toast(t('planPaid')); return } const i = setInterval(refresh, 2000), stop = setTimeout(() => clearInterval(i), 60_000); return () => { clearInterval(i); clearTimeout(stop) } }, [wait, paying, refresh, toast, t])
  const choose = (p: PlanRow) => a.run(async () => { const r = await api<{ url?: string }>('POST', '/studio/billing/checkout', { planId: p.id, interval: year ? 'year' : 'month' }); if (r.url) location.href = r.url; else { toast(t('planChanged')); refresh() } })
  return <><div className="st-title"><div className="stack-s"><h1 className="d-l">{t('billing')}</h1><p className="mute t-l num">{wait ? t('planWaiting') : `${t('plan', { name: me.plan.id === 'trial' ? tc('trial') : me.plan.name })}. ${t('used', { used: bytes(me.usedBytes, l), total: bytes(me.plan.bytes, l) })}`}</p>{bonus && <p className="num">{t('bonusUntil', { date: dayText(bonus, l) })}</p>}{live && me.plan.periodEnd && <p className="mute num">{me.plan.cancelAt ? t(me.referral.kept ? 'endsBonus' : 'ends', { date: dayText(me.plan.cancelAt, l) }) : t('renews', { date: dayText(me.plan.periodEnd, l) })}</p>}</div>
    {me.yearly && <div className="seg" style={{ width: 260 }}><button type="button" aria-pressed={!year} onClick={() => setYear(false)}>{t('monthly')}</button><button type="button" aria-pressed={year} onClick={() => setYear(true)}>{t('yearly')}</button></div>}</div>
    {a.error && <div style={{ paddingBottom: 16 }}><Alert>{a.error}</Alert></div>}
    <div className="plans">{me.plans.map((p) => { const mine = !bonus && p.id === me.plan.id && (!p.priceMonth || (me.plan.interval === 'year') === year); return <div className={`plan${p.id === 'pro' && !paying ? ' best' : ''}`} key={p.id}>{p.id === 'pro' && !paying && <span className="tip">{t('planTip')}</span>}<PlanText p={p} year={year} />{mine ? <p className="t-b" style={{ minHeight: 48, display: 'flex', alignItems: 'center', marginTop: 8 }}>{t('planCurrent')}</p> : p.priceMonth > 0 && <button type="button" className={`btn${p.id === 'pro' || paying ? '' : ' quiet'}`} aria-busy={a.busy} onClick={() => void choose(p)}>{t('planChoose', { name: p.name })}</button>}</div> })}</div>
    <p className="mute" style={{ paddingTop: 20 }}>{t('quotaNote')}</p>
    {live && <div className="row wrap" style={{ paddingTop: 24 }}><button type="button" className="btn quiet" onClick={() => void a.run(async () => { location.href = (await api<{ url: string }>('POST', '/studio/billing/portal')).url })}>{t('portal')}</button>{!me.plan.cancelAt && <Confirm className="link" ask={t('cancelAsk')} onConfirm={() => void a.run(async () => { await api('POST', '/studio/billing/cancel'); toast(t('cancelled')); refresh() })}>{t('cancelPlan')}</Confirm>}</div>}
    {me.pass && !paying && <section className="once"><div className="stack-s"><h2 className="d-m">{t(host ? 'passOnce' : 'passRare')}</h2><p className="mute measure num">{t('passRareText', { size: bytes(me.pass.bytes, l), price: money(me.pass.price / 100, me.pass.currency, l) })}</p></div><Link className="btn quiet" href={`/${l}/studio`}>{t('passToAlbums')}</Link></section>}
    {/* Inviting colleagues is a photographers' offer; a host does not see it. */}
    {!host && <section className="refer" id="invite"><div className="stack-s"><h2 className="d-m">{t('referTitle')}</h2><p className="mute measure">{t('referText')}</p>{me.referral.invited > 0 && <p className="num">{t('referCount', { n: me.referral.invited, paid: me.referral.paid })}</p>}{me.referral.kept > 0 && <p className="num t-b">{t('referKept', { n: me.referral.kept })}</p>}</div>
      <ShareLinks url={me.referral.link} text={t('referMessage')} /></section>}
    {fakeBilling && live && <div className="stack-s" style={{ paddingTop: 48 }}><h2 className="t-b">{t('fakeTitle')}</h2><p className="mute t-s">{t('fakeText')}</p><div className="row wrap" style={{ gap: 8 }}>{(['past_due', 'paid', 'unpaid', 'canceled'] as const).map((e) => <button type="button" className="btn quiet" key={e} onClick={() => void a.run(async () => { await api('POST', '/fake-billing/simulate', { event: e }); refresh() })}>{e}</button>)}</div></div>}</>
}
