'use client'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { api } from '@/lib/api'
import { Alert, Area, Check, Field, Select, useAction, useToast } from '@/ui/controls'
import { Sheet } from '@/ui/sheet'

/** The same enquiry from an album and from the public page of the studio. */
export function LeadForm({ open, onClose, studio, path, name = '' }: { open: boolean; onClose: () => void; studio: string; path: string; name?: string }) {
  const t = useTranslations('guest'), tc = useTranslations('common'), te = useTranslations('errors'), a = useAction(), toast = useToast(), [bad, setBad] = useState(false)
  const send = (f: FormData) => a.run(async () => {
    const v = Object.fromEntries(f) as Record<string, string>
    if (!/^\S+@\S+\.\S+$/.test(v.contact!.trim()) && !/^\+?[\d\s()-]{7,20}$/.test(v.contact!.trim())) { setBad(true); return }
    setBad(false)
    await api('POST', path, { ...v, consent: true })
    toast(t('leadDone', { studio })); onClose()
  })
  return (
    <Sheet open={open} onClose={onClose} label={t('leadButton')}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); void send(new FormData(e.currentTarget)) }}>
        <h2 className="d-m">{t('leadButton')}</h2>
        <Field label={tc('name')} name="name" required maxLength={80} autoComplete="name" defaultValue={name} />
        <Field label={t('leadContact')} name="contact" required maxLength={120} autoComplete="tel" error={bad ? te('contact') : null} />
        <div className="row top" style={{ gap: 8 }}><div className="grow"><Select label={t('leadType')} name="eventType">{t('leadTypes').split(', ').map((x) => <option key={x}>{x}</option>)}</Select></div><div className="grow"><Field label={t('leadDate')} name="eventDate" type="date" /></div></div>
        <Area label={t('leadMessage')} name="message" maxLength={1000} placeholder={t('leadPlaceholder')} />
        <Check required>{t('leadConsent', { studio })}</Check>
        {a.error && <Alert>{a.error}</Alert>}
        <button className="btn full" aria-busy={a.busy}>{t('leadSend')}</button>
      </form>
    </Sheet>
  )
}
