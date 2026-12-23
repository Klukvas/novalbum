/** What a search engine meets: every address of the sitemap opens, describes itself, links back to its translations and to live pages only. */
/* global innerWidth */
import { chromium, looker, ok, studio, WEB } from './kit.mjs'

const get = async (u) => { const r = await fetch(u, { redirect: 'manual' }); return { status: r.status, text: await r.text() } }
const all = (s, re) => [...s.matchAll(re)].map((m) => m[1])
const map = (await get(`${WEB}/sitemap.xml`)).text, urls = all(map, /<loc>([^<]+)/g), at = (u) => WEB + new URL(u).pathname
ok(urls.length >= 24 && !/\/(a|live|studio|s3)\//.test(map), `${urls.length} addresses, none of them private`)
const own = urls.filter((u) => !u.includes('/s/')), studios = urls.filter((u) => u.includes('/s/'))
for (const u of studios.slice(-20)) { const { status, text } = await get(at(u)); if (status !== 200 || !text.includes('"@type":"ProfessionalService"') || !text.includes(`<link rel="canonical" href="${u}"`) || /<meta name="robots" content="[^"]*noindex/.test(text)) ok(false, `${u} ${status}`) }
ok(true, `${studios.length} pages of studios`)
const pages = await Promise.all(own.map(async (u) => ({ u, ...(await get(at(u))) }))), titles = new Set(), links = new Set()
for (const { u, status, text } of pages) {
  const title = all(text, /<title>([^<]+)/g)[0], description = all(text, /<meta name="description" content="([^"]+)/g)[0], alt = all(text, /<link rel="alternate" hrefLang="[^"]+" href="([^"]+)/g)
  const bad = [status !== 200 && status, titles.has(title) && 'title repeats', text.split('<h1').length !== 2 && 'h1', !text.includes(`<link rel="canonical" href="${u}"`) && 'canonical', alt.length !== 4 && 'languages', !alt.includes(u) && 'no link to itself', !alt.every((x) => urls.includes(x)) && 'a translation is not in the sitemap', /<meta name="robots" content="[^"]*noindex/.test(text) && 'noindex', !/\/(terms|privacy|dpa)$/.test(u) && !(description?.length > 50 && description.length < 175) && `description ${description?.length}`].filter(Boolean)
  for (const raw of all(text, /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) JSON.parse(raw)
  if (bad.length) ok(false, `${u}: ${bad.join(', ')}`)
  titles.add(title); for (const h of all(text, /<a [^>]*href="(\/[^"#]*)/g)) links.add(h)
}
ok(true, 'every page has its own title, description, one heading and all translations')
const dead = (await Promise.all([...links].map(async (h) => [h, (await get(WEB + h)).status]))).filter(([, s]) => s >= 400); ok(!dead.length, `${links.size} inner links are alive ${dead}`)
const s = await studio(), a = await s.album()
for (const u of [a.link, `${WEB}/uk/login`, `${WEB}/uk/register`]) ok(/noindex/.test((await get(u)).text), `closed to search: ${new URL(u).pathname.split('/').slice(1, 3).join('/').slice(0, 12)}`)

const b = await chromium.launch(), { shot, seen } = looker('seo')
for (const [w, h] of [[360, 780], [768, 1000], [1440, 900]]) {
  const p = await (await b.newContext({ viewport: { width: w, height: h } })).newPage(), errors = []; p.on('pageerror', (e) => errors.push(e.message))
  for (const [n, u] of [['blog', '/uk/blog'], ['post', '/uk/blog/collect-wedding-photos-from-guests'], ['for', '/pl/for/photographers']]) {
    await p.goto(WEB + u); ok((await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 0 && !errors.length, `${n} fits ${w} ${errors}`)
    await (w === 768 ? shot : seen)(p, `${n}-${w}`)
  }
}
await b.close(); console.log('seo passed')
