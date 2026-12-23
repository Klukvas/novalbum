import { notFound } from 'next/navigation'
import { load } from '@/lib/server'
import { AlbumPage } from '@/studio/album'
import type { AlbumFull } from '@/studio/types'
export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) { const { data } = await load<AlbumFull>(`/studio/albums/${encodeURIComponent((await params).id)}`); if (!data) notFound(); return <AlbumPage key={data.id} initial={data} tab={(await searchParams).tab} /> }
