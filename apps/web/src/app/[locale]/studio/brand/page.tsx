import { load } from '@/lib/server'
import { BrandPage } from '@/studio/brand'
import type { AlbumRow } from '@/studio/types'
const SAMPLE = { uk: ['Соломія', 'Данило'], pl: ['Hanna', 'Jakub'], en: ['Emma', 'Daniel'] }
export default async function Page({ params }: { params: Promise<{ locale: string }> }) {
  const a = (await load<AlbumRow[]>('/studio/albums')).data?.[0], [nameA, nameB] = SAMPLE[(await params).locale as 'uk']
  return <BrandPage sample={a ? { nameA: a.nameA, nameB: a.nameB, cover: a.cover } : { nameA: nameA!, nameB: nameB!, cover: null }} />
}
