import { Billing } from '@/studio/billing'
export default async function Page({ searchParams }: { searchParams: Promise<{ paid?: string }> }) { return <Billing paid={!!(await searchParams).paid} /> }
