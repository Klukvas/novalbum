import { load } from '@/lib/server'
import { Albums } from '@/studio/albums'
import type { AlbumRow } from '@/studio/types'
export default async function Page() { return <Albums albums={(await load<AlbumRow[]>('/studio/albums')).data ?? []} /> }
