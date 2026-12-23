/**
 * Fills a local installation with a demo studio and album through the public API.
 *   node scripts/demo.mjs [--count 180] [--guests 40] [--name big] [--faces]
 */
import sharp from 'sharp'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { arg, client, pool, SOURCES, upload } from './lib.mjs'
import { variant } from './synthetic.mjs'

const count = arg('count', 180), guests = arg('guests', 40), name = arg('name', 'demo'), faces = arg('faces', false), email = `${name}@example.com`, password = 'demo-password-1'
const me = client()
try { await me('POST', '/auth/register', { email, password, studio: 'Олена Гай', locale: 'uk', country: 'UA' }) } catch (e) { if (e.data?.error !== 'email_taken') throw e; await me('POST', '/auth/login', { email, password }) }
await me('PUT', '/studio/brand', { studioName: 'Олена Гай', accent: null, fontPair: 'journal', theme: 'light', linkUrl: 'https://example.com', about: 'Весілля, вінчання й родинні свята. Львів та вся Україна.', leadMode: 'FORM' })
const [old] = await me('GET', '/studio/albums')
const { id } = old ?? await me('POST', '/studio/albums', { nameA: 'Леся', nameB: 'Максим', eventDate: '2026-06-20', locale: 'uk' })
const base = `/studio/albums/${id}`
if (faces) await me('PUT', `${base}/faces`, { enabled: true, coupleAgreed: true, guestsNotified: true })
const t0 = Date.now(); let n = 0
const cover = await upload(me, base, { name: 'cover.jpg', bytes: await sharp(readFileSync(join(SOURCES, 'cover.jpg'))).resize(2400).withExif({ IFD2: { DateTimeOriginal: '2026:06:20 10:59:00' } }).jpeg({ quality: 88 }).toBuffer() })
await pool(Array.from({ length: count }, (_, i) => i), 6, async (i) => { await upload(me, base, { name: `IMG_${String(i + 1).padStart(4, '0')}.jpg`, bytes: await variant(i) }); if (++n % 250 === 0) console.log(`${n}/${count} ${Math.round((Date.now() - t0) / 1000)} s`) })
const album = await me('GET', base), token = album.link.split('/a/')[1], names = ['Ірина', 'Богдан', 'Олег', null, 'Соломія']
await pool(names, 1, async (who, k) => { const g = client(); await g('POST', `/g/${token}/session`, { name: who }); for (let i = k; i < guests; i += names.length) await upload(g, `/g/${token}`, { name: `guest-${i}.jpg`, bytes: await variant(5000 + i, { edge: 1600 }) }) })
for (;;) { const a = await me('GET', base); if (!a.counts.processing) break; await new Promise((r) => setTimeout(r, 1500)) }
await me('PUT', base, { coverId: cover })
const words = ['Яке світло!', 'Плачу від щастя', 'Тут ми всі такі гарні', 'Це мій улюблений кадр'], g = client(); await g('POST', `/g/${token}/session`, { name: 'Ірина' })
const { items } = await g('GET', `/g/${token}/items?section=photographer&limit=12`)
for (const [i, w] of words.entries()) { const { id: c } = await g('POST', `/g/${token}/photos/${items[i].id}/comments`, { body: w }); await g('PUT', `/g/${token}/photos/${items[i].id}/reaction`, { kind: 'heart' }); if (!i) await g('POST', `/g/${token}/photos/${items[i].id}/comments`, { body: 'І люди чудові', parentId: c }) }
const enquiries = [['Марічка', '+380501112233', 'Весілля', '2027-05-22', 'Побачила ваші кадри в альбомі Лесі. Чи вільна дата?', { status: 'WON', amount: 42000, currency: 'UAH' }], ['Назар і Юля', 'nazar@example.com', 'Весілля', '2027-08-14', null, { status: 'WON', amount: 38000, currency: 'UAH' }], ['Христина', '+380671234567', 'Сімейна зйомка', null, 'Хочемо зйомку вчотирьох у горах.', null]]
await pool(enquiries, 1, async ([who, contact, eventType, eventDate, message, then]) => { await g('POST', `/g/${token}/leads`, { name: who, contact, eventType, eventDate, message, consent: true }); if (then) { const [l] = await me('GET', '/studio/leads'); await me('PUT', `/studio/leads/${l.id}`, then) } })
const info = { email, password, albumId: id, token, link: album.link, invite: album.invite, live: album.live, seconds: Math.round((Date.now() - t0) / 1000) }
writeFileSync(`/tmp/qr-album-${name}.json`, JSON.stringify(info)); console.log(info)
