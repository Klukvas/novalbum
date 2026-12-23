import type { Locale } from '@app/shared/dist/constants'
import type messages from '../messages/en.json'

// Unknown keys and wrong namespaces fail the type check.
declare module 'next-intl' { interface AppConfig { Messages: typeof messages; Locale: Locale } }
