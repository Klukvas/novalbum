import { useTranslations } from 'next-intl'
import { Message } from '@/ui/message'
export default function NotFound() { const t = useTranslations('profile'); return <Message title={t('goneTitle')} text={t('goneText')} /> }
