'use client'
import { useTranslations } from 'next-intl'
import { useEffect } from 'react'
import { useConfig } from '@/lib/config'
import { Message } from './message'
export default function Crash({ error, reset }: { error: Error; reset: () => void }) {
  const t = useTranslations('common'), { sentry } = useConfig()
  useEffect(() => { if (sentry) void import('@sentry/browser').then((s) => s.captureException(error)) }, [error, sentry])
  return <Message title={t('errorTitle')} text={t('errorText')}><button type="button" className="btn" style={{ justifySelf: 'start' }} onClick={reset}>{t('retry')}</button></Message>
}
