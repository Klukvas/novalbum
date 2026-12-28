'use client'
import { useTranslations } from 'next-intl'
import { useEffect, useRef, useState } from 'react'
import { api } from '@/lib/api'
import { Alert, Area, Check, Field, Select, useAction, useToast } from '@/ui/controls'
import { Sheet } from '@/ui/sheet'

/** The same enquiry from an album and from the public page of the studio. */
export function LeadForm({ open, onClose, studio, path, name = '' }: { open: boolean; onClose: () => void; studio: string; path: string; name?: string }) {
  const t = useTranslations('guest'), tc = useTranslations('common'), te = useTranslations('errors'), a = useAction(), toast = useToast(), [bad, setBad] = useState<'name' | 'contact' | 'consent' | null>(null)
  // The sheet drops the form when it closes, so what was typed waits here until it is sent, per address and only while the page is open.
  // Consent is never kept: it is given again each time.
  const drafts = useRef<Record<string, Record<string, string>>>({}), draft = (drafts.current[path] ??= {}), { setError } = a
  const close = () => { setBad(null); setError(null); onClose() }
  useEffect(() => { if (open) { setBad(null); setError(null) } }, [open, setError])
  const send = (f: FormData) => a.run(async () => {
    const { consent, ...v } = Object.fromEntries(f) as Record<string, string>, contact = v.contact?.trim() ?? ''
    // Checked here rather than by the browser, so the error reads like every other one.
    const problem = !v.name?.trim() ? 'name' : !/^\S+@\S+\.\S+$/.test(contact) && !/^\+?[\d\s()-]{7,20}$/.test(contact) ? 'contact' : !consent ? 'consent' : null
    setBad(problem)
    if (problem) return
    await api('POST', path, { ...v, consent: true })
    delete drafts.current[path]
    toast(t('leadDone', { studio })); close()
  })
  return (
    <Sheet open={open} onClose={close} label={t('leadButton')}>
      <form className="stack" noValidate onChange={(e) => { const f = e.target as EventTarget as HTMLInputElement; if (f.name && f.name !== 'consent') draft[f.name] = f.value }} onSubmit={(e) => { e.preventDefault(); void send(new FormData(e.currentTarget)) }}>
        <h2 className="d-m">{t('leadButton')}</h2>
        <Field label={tc('name')} name="name" required maxLength={80} autoComplete="name" defaultValue={draft.name ?? name} error={bad === 'name' ? te('required') : null} />
        <Field label={t('leadContact')} name="contact" required maxLength={120} autoComplete="tel" defaultValue={draft.contact} error={bad === 'contact' ? te('contact') : null} />
        <div className="row top" style={{ gap: 8 }}><div className="grow"><Select label={t('leadType')} name="eventType" defaultValue={draft.eventType}>{t('leadTypes').split(', ').map((x) => <option key={x}>{x}</option>)}</Select></div><div className="grow"><Field label={t('leadDate')} name="eventDate" type="date" defaultValue={draft.eventDate} /></div></div>
        <Area label={t('leadMessage')} name="message" maxLength={1000} placeholder={t('leadPlaceholder')} defaultValue={draft.message} />
        <Check name="consent" required aria-invalid={bad === 'consent'}>{t('leadConsent', { studio })}</Check>
        {bad === 'consent' && <Alert>{t('leadConsentNeeded')}</Alert>}
        {a.error && <Alert>{a.error}</Alert>}
        <button className="btn full" aria-busy={a.busy}>{t('leadSend')}</button>
      </form>
    </Sheet>
  )
}
