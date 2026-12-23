import { useTranslations } from 'next-intl'
import { Message } from './message'
export function Gone() { const t = useTranslations('common'); return <Message title={t('notFoundTitle')} text={t('notFoundText')} /> }
