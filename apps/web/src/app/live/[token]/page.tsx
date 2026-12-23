import { notFound } from 'next/navigation'
import QR from 'qrcode'
import { load } from '@/lib/server'
import { Slideshow, type Live } from './slideshow'
import './live.css'
export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params, { data } = await load<Live>(`/live/${encodeURIComponent(token)}?mode=all`)
  if (!data) notFound()
  return <Slideshow token={token} initial={data} qr={await QR.toString(data.link, { type: 'svg', margin: 0, errorCorrectionLevel: 'M' })} />
}
