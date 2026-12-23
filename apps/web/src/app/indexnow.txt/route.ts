/** Proves to Bing and others that `scripts/indexnow.sh` speaks for this site. The key is public by design. */
export const dynamic = 'force-dynamic'
export const GET = () => { const key = process.env.INDEXNOW_KEY; return new Response(key ?? null, { status: key ? 200 : 404, headers: { 'content-type': 'text/plain' } }) }
