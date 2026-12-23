'use client'
import { useTranslations } from 'next-intl'
import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { api } from '@/lib/api'
import { Field, useAction } from '@/ui/controls'

export function Pin({ token }: { token: string }) {
  const t = useTranslations('guest'), a = useAction(), r = useRouter()
  return <form className="stack" style={{ maxWidth: 360 }} onSubmit={(e) => { e.preventDefault(); const pin = String(new FormData(e.currentTarget).get('pin')); void a.run(async () => { await api('POST', `/g/${token}/pin`, { pin }); r.refresh() }) }}>
    <Field label={t('pinTitle')} name="pin" inputMode="numeric" autoComplete="off" pattern="\d{4,8}" maxLength={8} required hint={t('pinText')} error={a.error} style={{ fontSize: 24, letterSpacing: '.2em' }} /><button className="btn full" aria-busy={a.busy}>{t('pinOpen')}</button></form>
}
/** A click, not a redirect: link previews in messengers must not use up or trigger the invitation. */
export function Join({ token }: { token: string }) {
  const t = useTranslations('guest'), a = useAction(), r = useRouter(), [invite, setInvite] = useState(''), [name, setName] = useState('')
  useEffect(() => { setInvite(new URLSearchParams(location.search).get('i') ?? ''); history.replaceState(null, '', location.pathname) }, [])
  return <form className="stack" style={{ maxWidth: 420 }} onSubmit={(e) => { e.preventDefault(); void a.run(async () => { await api('POST', `/g/${token}/join`, { invite, name: name.trim() || null }); r.replace(`/a/${token}`) }) }}><Field label={t('joinName')} value={name} maxLength={40} autoComplete="given-name" hint={t('joinNameHint')} error={a.error} onChange={(e) => setName(e.target.value)} /><button className="btn full" aria-busy={a.busy}>{t('pinOpen')}</button></form>
}
