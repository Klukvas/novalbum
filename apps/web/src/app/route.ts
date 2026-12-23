import { NextResponse, type NextRequest } from 'next/server'
import { detectLocale } from '@/i18n'
export async function GET(req: NextRequest) { return new NextResponse(null, { status: 307, headers: { location: `/${await detectLocale()}${req.nextUrl.search}`, vary: 'accept-language, cookie' } }) }
