/**
 * Creates the products in Creem with the prices of config/plans.ts and prints CREEM_PRODUCTS for the environment production.
 * Running it again changes nothing twice: every product carries our own key.
 *   CREEM_API_KEY=creem_test_... node scripts/creem-products.mjs
 *   CREEM_API_KEY=creem_...      node scripts/creem-products.mjs --live
 */
import { createRequire } from 'node:module'
const { plans, eventPass, brand, yearlyBilling } = createRequire(import.meta.url)('../config/dist/index.js')

const key = process.env.CREEM_API_KEY, live = process.argv.includes('--live')
if (!key) { console.error('Set CREEM_API_KEY for this one command.'); process.exit(1) }
if (key.startsWith('creem_test_') === live) { console.error(live ? 'This is a test key: remove --live.' : 'This is a live key. Add --live to create real products.'); process.exit(1) }
const api = process.env.CREEM_URL || (live ? 'https://api.creem.io' : 'https://test-api.creem.io'), gb = (b) => (b >= 1e12 ? `${b / 1e12} TB` : `${b / 1e9} GB`)
const paid = plans.filter((p) => p.priceMonth)
const products = [
  ...paid.map((p) => ({ k: `${p.id}:month`, name: `${brand.name} ${p.name}`, description: `${gb(p.bytes)} for photo albums, renews monthly.`, price: p.priceMonth, billing_type: 'recurring', billing_period: 'every-month' })),
  ...(yearlyBilling ? paid.map((p) => ({ k: `${p.id}:year`, name: `${brand.name} ${p.name}, yearly`, description: `${gb(p.bytes)} for photo albums, renews yearly.`, price: p.priceYear, billing_type: 'recurring', billing_period: 'every-year' })) : []),
  { k: 'event:once', name: `${brand.name}, one event`, description: `One photo album, ${gb(eventPass.bytes)} for ${eventPass.months} months. Does not renew.`, price: eventPass.price, billing_type: 'onetime' },
]
const out = {}
for (const { k, ...p } of products) {
  const res = await fetch(`${api}/v1/products`, { method: 'POST', headers: { 'x-api-key': key, 'content-type': 'application/json' }, body: JSON.stringify({ ...p, currency: 'USD', tax_mode: 'exclusive', tax_category: 'saas', external_id: `qr-album:${k}` }) })
  if (!res.ok) { console.error(`${k}: ${res.status} ${(await res.text()).slice(0, 300)}`); process.exit(1) }
  out[k] = (await res.json()).id
  console.error(`${k}  $${p.price / 100}  ${out[k]}`)
}
console.log(`CREEM_PRODUCTS=${JSON.stringify(out)}`)
console.error('Store the JSON after = on your computer: pbpaste | scripts/github-env.sh CREEM_PRODUCTS, then re-run "Roll out".')
