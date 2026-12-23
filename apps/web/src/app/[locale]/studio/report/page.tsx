import { load } from '@/lib/server'
import { Report, type ReportData } from '@/studio/report'
export default async function Page() { const { data, status } = await load<ReportData>('/studio/report'); if (!data) throw new Error(`report ${status}`); return <Report initial={data} /> }
