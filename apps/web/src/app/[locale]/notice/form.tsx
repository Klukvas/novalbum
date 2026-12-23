'use client'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { api } from '@/lib/api'
import { useConfig } from '@/lib/config'
import { Alert, Area, Check, Field, useAction } from '@/ui/controls'
import { Message } from '@/ui/message'
/** Notice and action form required by DSA Article 16, plus the single point of contact. */
export function Notice() {
  const t = useTranslations('notice'), tc = useTranslations('common'), { brand } = useConfig(), a = useAction(), [id, setId] = useState<string | null>(null)
  if (id) return <Message title={t('done')} text={t('doneText', { id: id.slice(0, 8) })} />
  return <><header className="page top"><a className="brand" href="/">{brand.name}</a></header><main className="page" style={{ paddingBlock: '32px 96px' }}><form className="stack" style={{ maxWidth: 560 }} onSubmit={(e) => { e.preventDefault(); const v = Object.fromEntries(new FormData(e.currentTarget)); void a.run(async () => setId((await api<{ id: string }>('POST', '/legal/notice', { ...v, goodFaith: true })).id)) }}>
    <h1 className="d-l">{t('title')}</h1><p className="mute t-l">{t('text')}</p>
    <Field label={t('url')} name="url" type="url" required maxLength={500} /><Area label={t('reason')} name="reason" required maxLength={3000} /><Field label={t('name')} name="name" maxLength={120} hint={t('nameHint')} autoComplete="name" /><Field label={tc('email')} name="email" type="email" required autoComplete="email" />
    <Check required>{t('faith')}</Check>{a.error && <Alert>{a.error}</Alert>}<button className="btn" aria-busy={a.busy}>{t('send')}</button><p className="t-s mute">{t('contact', { email: brand.abuseEmail })}</p></form></main></>
}
