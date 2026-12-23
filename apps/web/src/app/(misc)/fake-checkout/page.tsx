import { notFound } from 'next/navigation'
import { runtimeConfig } from '@/lib/server'
import { Pay } from './pay'
export default async function Page({ searchParams }: { searchParams: Promise<{ id?: string }> }) { const { id } = await searchParams; if (!runtimeConfig().fakeBilling || !id) notFound(); return <Pay id={id} /> }
