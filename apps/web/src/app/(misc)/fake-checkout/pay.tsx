'use client'
import { useTranslations } from 'next-intl'
import { api } from '@/lib/api'
import { Alert, useAction } from '@/ui/controls'
import { Message } from '@/ui/message'
export function Pay({ id }: { id: string }) { const t = useTranslations('fake'), a = useAction(); return <Message title={t('title')} text={t('text')}><button type="button" className="btn" style={{ justifySelf: 'start' }} aria-busy={a.busy} onClick={() => void a.run(async () => { location.href = (await api<{ url: string }>('POST', '/fake-billing/pay', { id })).url })}>{t('pay')}</button>{a.error && <Alert>{a.error}</Alert>}</Message> }
