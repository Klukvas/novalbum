'use client'
import { useTranslations } from 'next-intl'
import { useEffect, useState } from 'react'
import { refFromDigest } from '@app/shared/dist/report'
import { useConfig } from '@/lib/config'
import { report } from '@/lib/report'
import { Message } from './message'
export default function Crash({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const t = useTranslations('common'), { sentry, release } = useConfig(), [sent, setSent] = useState<string | null>(null)
  // A crash while rendering on the server has a digest: the web server logged the number made from it (src/instrumentation.ts).
  const logged = typeof error.digest === 'string' ? refFromDigest(error.digest) : null
  useEffect(() => { const ref = report({ sentry, release }, error, 'boundary', logged ?? undefined); if (!logged) setSent(ref) }, [error, sentry, release, logged])
  const ref = logged ?? sent
  return <Message title={t('errorTitle')} text={t('errorText')}>{ref && <p className="t-s mute num">{t('errorRef', { ref })}</p>}<button type="button" className="btn" style={{ justifySelf: 'start' }} onClick={reset}>{t('retry')}</button></Message>
}
