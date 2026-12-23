import { notFound } from 'next/navigation'
import { load } from '@/lib/server'
import { Archive, type ExportView } from './view'
export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params, { data } = await load<ExportView>(`/exports/${encodeURIComponent(token)}`)
  if (!data) notFound()
  return <Archive token={token} initial={data} />
}
