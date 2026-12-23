import 'server-only'
import type { ProfilePublic } from '@app/shared'
import { load } from '@/lib/server'

/** `preview` is a reserved name: the owner sees the saved draft there, everybody else a missing page. */
export const readProfile = (slug: string) => load<ProfilePublic>(slug === 'preview' ? '/studio/profile/preview' : `/s/${encodeURIComponent(slug)}`)
