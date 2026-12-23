import { load } from '@/lib/server'
import { Leads, type LeadRow } from '@/studio/leads'
export default async function Page() { return <Leads initial={(await load<LeadRow[]>('/studio/leads')).data ?? []} /> }
