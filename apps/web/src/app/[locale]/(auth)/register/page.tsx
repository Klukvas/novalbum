import { load } from '@/lib/server'
import { Register } from '@/studio/auth'
export default async function Page({ searchParams }: { searchParams: Promise<{ ref?: string; for?: string }> }) {
  const { ref, for: who } = await searchParams, by = typeof ref === 'string' ? (await load<{ studio: string }>(`/auth/invite/${encodeURIComponent(ref)}`)).data : null
  return <Register invite={by && { code: ref!, studio: by.studio }} own={who === 'event'} />
}
