import { load } from '@/lib/server'
import { ProfilePage, type ProfileData } from '@/studio/profile'
export default async function Page() { const { data, status } = await load<ProfileData>('/studio/profile'); if (!data) throw new Error(`profile ${status}`); return <ProfilePage initial={data} /> }
