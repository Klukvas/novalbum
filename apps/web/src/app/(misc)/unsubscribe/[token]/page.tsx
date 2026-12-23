'use client'
import { useTranslations } from 'next-intl'
import { use, useState } from 'react'
import { api } from '@/lib/api'
import { Alert, useAction } from '@/ui/controls'
import { Message } from '@/ui/message'
/** A button rather than an instant action: mail scanners open every link. */
export default function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params), t = useTranslations('unsub'), a = useAction(), [done, setDone] = useState(false)
  if (done) return <Message title={t('done')} />
  return <Message title={t('title')} text={t('text')}><button type="button" className="btn" style={{ justifySelf: 'start' }} aria-busy={a.busy} onClick={() => void a.run(async () => { await api('POST', `/unsubscribe/${token}`); setDone(true) })}>{t('button')}</button>{a.error && <Alert>{a.error}</Alert>}</Message>
}
