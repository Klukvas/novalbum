import { execFile, execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import sharp from 'sharp'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { album, Client, guest, jpeg, start, studio, until, upload } from './world'

let w: Awaited<ReturnType<typeof start>>
beforeAll(async () => { w = await start({ workers: true }) })
afterAll(async () => { await w.stop() })
const API = `http://127.0.0.1:${process.env.PORT}`, sh = promisify(execFile)
/* eslint-disable @typescript-eslint/no-explicit-any -- the state of the pretended catalog is read loosely */

/** The plug-in exactly as a photographer downloads it, pointed at the test API. */
async function lightroom(s: Client) {
  const dir = mkdtempSync(join(tmpdir(), 'lr-')), zip = await fetch(`${API}/api/studio/lightroom/plugin.zip`, { headers: { cookie: [...s.jar].map(([k, v]) => `${k}=${v}`).join('; ') } })
  writeFileSync(join(dir, 'p.zip'), Buffer.from(await zip.arrayBuffer())); execFileSync('unzip', ['-q', join(dir, 'p.zip'), '-d', dir])
  const plugin = join(dir, 'novalbum.lrplugin'), config = join(plugin, 'Config.lua')
  const written = readFileSync(config, 'utf8'); writeFileSync(config, written.replace(/site = "[^"]*"/, `site = "${API}"`))
  const run = async (lua: string) => { writeFileSync(join(dir, 'step.lua'), lua); const r = await sh('lua5.1', [join(__dirname, 'lightroom/host.lua'), plugin, join(dir, 'state.lua'), join(dir, 'step.lua')], { maxBuffer: 1 << 24 }); return JSON.parse(r.stdout) as any }
  return { dir, plugin, run, written }
}
const file = async (dir: string, name: string, bytes?: Buffer) => { const p = join(dir, name); writeFileSync(p, bytes ?? (await jpeg())); return p }
const connect = (key: string) => `S0.typed = { ${JSON.stringify(key)} }\nlocal P, props = require "Publish", observableTable()\nP.sectionsForTopOfDialog(factory, props)[1][1].args[2].args.action()\nrunTasks()\nS0.status = props.qaStatus\n`

test('the plug-in is complete, speaks the language of the account and carries no key', async () => {
  const s = await studio(), lr = await lightroom(s)
  expect(readdirSync(lr.plugin).sort()).toEqual(['Api.lua', 'Config.lua', 'Info.lua', 'Json.lua', 'Metadata.lua', 'Publish.lua', 'Selection.lua', 'Strings.lua', 'icon.png'])
  expect(lr.written).toContain('locale = "uk"'); expect(lr.written).not.toContain('lr_')
  expect(readFileSync(join(lr.plugin, 'Info.lua'), 'utf8')).toContain('Показати вибір пари'); expect(readFileSync(join(lr.plugin, 'Info.lua'), 'utf8')).not.toContain('{{')
  // Every phrase exists in all three languages with the same placeholders.
  const shape = async (locale: string) => { await s.put('/auth/me', { locale }); const x = await lightroom(s); return (await x.run('local function walk(t, p, o) for k, v in pairs(t) do if type(v) == "table" then walk(v, p .. k .. ".", o) else local n = {}; for f in v:gmatch("%%%a") do n[#n + 1] = f end; o[#o + 1] = p .. k .. table.concat(n) end end return o end\nlocal o = walk(require "Strings", "", {}); table.sort(o); S0.shape = o')).shape }
  const uk = await shape('uk'); expect(uk.length).toBeGreaterThan(50); expect(await shape('pl')).toEqual(uk); expect(await shape('en')).toEqual(uk)
})
test('JSON of the plug-in reads what the site sends and refuses the rest', async () => {
  const lr = await lightroom(await studio())
  const r = await lr.run(String.raw`local J = require "Json"
local v = J.decode('{"a":[{"id":"x","n":null,"t":true,"f":false,"k":-1.5e2},{}],"s":"\\u0456\\ud83d\\ude00 \\"\\\\ \\n/","e":[]}')
S0.out = { v.a[1].id, v.a[1].t and "t" or "", v.a[1].f == false and "f" or "", v.a[1].k, v.s, #v.e, J.strings("ids", { "a", 'b"' }) }
S0.bad = 0
for _, x in ipairs({ "<html>", "", "{", '{"a"}', "[1,]", '"x', "{} x" }) do if J.decode(x) == nil then S0.bad = S0.bad + 1 end end`)
  expect(r.out).toEqual(['x', 't', 'f', -150, 'і😀 "\\ \n/', 0, '{"ids":["a","b"]}']); expect(r.bad).toBe(7)
})
test('from the key to the couple’s choice in Lightroom, with a new version in between', async () => {
  const s = await studio(), a = await album(s), lr = await lightroom(s), { key } = (await s.post('/studio/lightroom')).body
  const files = await Promise.all(['IMG_1.CR3', 'IMG_2.CR3', 'Фото & 3.NEF'].map(async (n) => ({ name: n, file: await file(lr.dir, n) })))
  const lua = (f: { name: string; file: string }[]) => `{ ${f.map((x) => `{ name = ${JSON.stringify(x.name)}, file = ${JSON.stringify(x.file)} }`).join(', ')} }`

  // A wrong key is explained and asked again.
  let st = await lr.run(`S0.typed = { "lr_wrongwrongwrongwrongwrong", " ${key} " }\n` + connect(key).split('\n').slice(1).join('\n'))
  expect(st.status).toBe('Підключено: Test Studio'); expect(st.lastError).toContain('Ключ не діє'); expect(st.store.key).toBe(key)
  st = await lr.run('local P, props = require "Publish", observableTable()\nP.startDialog(props)\nS0.blocked = props.LR_cantExportBecause\nrunTasks()\nS0.after = props.LR_cantExportBecause or "free"')
  expect([st.blocked, st.after]).toEqual(['Перевіряємо…', 'free'])
  // The collection learns its album from a list.
  st = await lr.run(`local P = require "Publish"\nlocal info = { collectionSettings = observableTable(), pluginContext = observableTable() }\nP.viewForCollectionSettings(factory, {}, info)\nS0.can = { tostring(info.collectionSettings.LR_canSaveCollection) }\nrunTasks()\nS0.list = info.pluginContext.albums\ninfo.collectionSettings.albumId = S0.list[2].value\nS0.can[2] = tostring(info.collectionSettings.LR_canSaveCollection)`)
  expect(st.list.map((x: any) => x.title)).toEqual(['Виберіть альбом', 'Соломія і Тарас, 2026-08-15']); expect(st.list[1].value).toBe(a.id); expect(st.can).toEqual(['false', 'true'])

  st = await lr.run(`S0.published = { { id = 7, name = "Весілля", settings = { albumId = "${a.id}" }, remote = {} } }\nS0.photos = { { name = "IMG_1.CR3" }, { name = "IMG_2.CR3" }, { name = "Фото & 3.NEF" } }\npublish(require "Publish", S0.published[1], ${lua(files)})`)
  expect(st.messages).toEqual([]); const remote = st.published[0].remote as Record<string, string>
  await until(async () => (await s.get(`/studio/albums/${a.id}`)).body.counts.photographer === 3)
  const names = async () => (await s.get(`/studio/albums/${a.id}/photos`)).body.map((p: any) => p.name).sort()
  expect(await names()).toEqual(['IMG_1.jpg', 'IMG_2.jpg', 'Фото & 3.jpg'])

  // The couple picks two, one with a note. Another photo came through the browser.
  await upload(s, `/studio/albums/${a.id}`, await jpeg(), 'img_2.jpg');
  await until(async () => (await s.get(`/studio/albums/${a.id}`)).body.counts.photographer === 4)
  const couple = new Client(); await couple.post(`/g/${a.token}/join`, { invite: a.invite })
  const fromWeb = await w.db.photo.findFirstOrThrow({ where: { albumId: a.id, id: { notIn: Object.values(remote) } } })
  for (const [id, note] of [[remote['IMG_1.CR3'], 'Прибрати "плями"'], [remote['Фото & 3.NEF'], null], [fromWeb.id, null]]) expect((await couple.put(`/g/${a.token}/selection/${id}`, { selected: true, note })).status).toBe(200)
  await couple.put(`/g/${a.token}/reactions/${remote['IMG_1.CR3']}`, { kind: 'HEART' })

  // A new version keeps its place: same photo, the choice and the note stay, the old preview is gone.
  const before = await w.db.photo.findUniqueOrThrow({ where: { id: remote['IMG_1.CR3'] } }), used = (await w.db.photographer.findUniqueOrThrow({ where: { id: s.id } })).usedBytes
  const second = await sharp({ create: { width: 1500, height: 900, channels: 3, background: '#468' } }).jpeg({ quality: 95 }).toBuffer()
  st = await lr.run(`publish(require "Publish", S0.published[1], ${lua([{ name: 'IMG_1.CR3', file: await file(lr.dir, 'v2.jpg', second) }])})`)
  expect(st.messages).toEqual([]); expect(st.published[0].remote).toEqual(remote)
  await until(async () => (await w.db.photo.findUniqueOrThrow({ where: { id: before.id } })).status === 'READY')
  const after = await w.db.photo.findUniqueOrThrow({ where: { id: before.id }, include: { selections: true } })
  expect([after.width! / after.height!, after.selections.length, Number(after.bytes)]).toEqual([1500 / 900, 1, second.length]); expect(after.secret).not.toBe(before.secret)
  expect((await w.db.photographer.findUniqueOrThrow({ where: { id: s.id } })).usedBytes).toBe(used + BigInt(second.length) - before.bytes)
  // Publishing the same pixels again changes nothing.
  st = await lr.run(`publish(require "Publish", S0.published[1], ${lua([{ name: 'IMG_1.CR3', file: join(lr.dir, 'v2.jpg') }])})`)
  expect((await w.db.photo.findUniqueOrThrow({ where: { id: before.id } })).secret).toBe(after.secret)

  st = await lr.run('dofile(arg[1] .. "/Selection.lua")')
  expect(st.collections).toHaveLength(1); expect(st.collections[0].name).toBe('Вибір пари: Соломія і Тарас'); expect(st.collections[0].photos.sort()).toEqual(['IMG_1.CR3', 'Фото & 3.NEF'])
  expect(st.photos.find((p: any) => p.name === 'IMG_1.CR3').note).toContain('Прибрати'); expect(st.messages[0]).toContain('2 із 3'); expect(st.messages[0]).toContain(fromWeb.filename); expect(st.messages[0]).toContain('Пара ще вибирає')
  // The note is taken back, the browser's photo appears in the catalog: one collection still, now with both changes.
  await couple.put(`/g/${a.token}/selection/${remote['IMG_1.CR3']}`, { selected: false })
  st = await lr.run(`S0.messages = {}\ntable.insert(S0.photos, { name = "${fromWeb.filename.replace(/\.\w+$/, '.CR3')}"${fromWeb.takenAt ? `, taken = "${fromWeb.takenAt.toISOString().slice(0, 19)}+02:00"` : ''} })\ndofile(arg[1] .. "/Selection.lua")`)
  expect(st.collections).toHaveLength(1); expect(st.collections[0].photos).toHaveLength(2); expect(st.collections[0].photos).not.toContain('IMG_1.CR3'); expect(st.photos.find((p: any) => p.name === 'IMG_1.CR3').note).toBe('')

  // Removing from the collection removes from the album; removing the collection does not.
  st = await lr.run(`S0.gone = {}\nlocal P = require "Publish"\nimport("LrTasks").startAsyncTask(function() P.deletePhotosFromPublishedCollection({}, { "${remote['IMG_2.CR3']}" }, function(id) table.insert(S0.gone, id) end, 7); S0.answer = P.shouldDeletePublishedCollection({}, { collections = { publishedCollection(S0.published[1]) } }) end)`)
  expect(st.gone).toEqual([remote['IMG_2.CR3']]); expect(st.answer).toBe('ignore'); expect(await names()).not.toContain('IMG_2.jpg')
}, 90_000)
test('what cannot be published is explained once, in words', async () => {
  const s = await studio(), a = await album(s), lr = await lightroom(s), { key } = (await s.post('/studio/lightroom')).body
  const two = `{ { name = "A.CR3", file = "${await file(lr.dir, 'A.jpg')}" }, { name = "B.CR3", file = "${await file(lr.dir, 'B.jpg')}" } }`, go = (id: string) => `S0.messages = {}\nS0.published = { { id = 7, name = "x", settings = { albumId = "${id}" }, remote = {} } }\npublish(require "Publish", S0.published[1], ${two})`
  expect((await lr.run(go(a.id))).messages[0]).toContain('Плагін не підключено')
  await lr.run(connect(key))
  expect((await lr.run(go(''))).messages[0]).toContain('не вибрано альбом')
  expect((await lr.run(go('01900000-0000-7000-8000-000000000000'))).messages).toEqual([expect.stringContaining('альбому вже немає')])
  await w.db.photographer.update({ where: { id: s.id }, data: { usedBytes: 10_000_000_000n } })
  const full = await lr.run(go(a.id)); expect(full.messages).toHaveLength(1); expect(full.messages[0]).toMatch(/закінчилось місце/)
  await w.db.photographer.update({ where: { id: s.id }, data: { usedBytes: 0n } })
  // Not a picture: that one fails, the next one goes.
  writeFileSync(join(lr.dir, 'A.jpg'), 'hello'); const one = await lr.run(go(a.id)); expect(one.messages).toEqual([expect.stringMatching(/^FAILED A\.CR3: Файл не схожий/)]); expect(Object.keys(one.published[0].remote)).toEqual(['B.CR3'])
  await s.del(`/studio/lightroom/${(await s.get('/studio/lightroom')).body[0].id}`)
  expect((await lr.run(go(a.id))).messages).toEqual([expect.stringContaining('Ключ не діє')])
}, 90_000)
test('a key opens only its own albums and only the plug-in’s routes', async () => {
  const s = await studio(), other = await studio(), a = await album(s), b = await album(other), { key } = (await s.post('/studio/lightroom')).body, c = new Client(), auth = { authorization: `Bearer ${key}` }
  expect(key).toMatch(/^lr_/); expect(JSON.stringify((await s.get('/studio/lightroom')).body)).not.toContain(key)
  const call = (m: string, p: string, body?: unknown) => c.req(m, p, body, auth)
  expect((await call('GET', '/lightroom')).body.albums.map((x: any) => x.id)).toEqual([a.id])
  for (const [m, p] of [['GET', 'selection'], ['POST', 'photos'], ['POST', 'photos/delete']] as const) { expect((await call(m, `/lightroom/albums/${b.id}/${p}`, m === 'POST' ? { ids: [b.id] } : undefined)).status, p).toBe(404); expect((await c.req(m, `/lightroom/albums/${a.id}/${p}`, m === 'POST' ? {} : undefined)).status, p).toBe(401) }
  for (const p of ['/auth/me', '/studio/albums', `/studio/albums/${a.id}`, '/studio/lightroom', '/studio/leads']) expect((await call('GET', p)).status, p).toBe(401)
  expect((await other.del(`/studio/lightroom/${(await s.get('/studio/lightroom')).body[0].id}`)).status).toBe(404)
  // A guest's photo is never deleted or replaced through the plug-in.
  const g = await guest(a.token); await upload(g, `/g/${a.token}`, await jpeg()); const theirs = await w.db.photo.findFirst({ where: { albumId: a.id, source: 'GUEST' } })
  if (theirs) { await call('POST', `/lightroom/albums/${a.id}/photos/delete`, { ids: [theirs.id] }); expect(await w.db.photo.count({ where: { id: theirs.id } })).toBe(1) } else expect.unreachable('the guest photo is there')
  for (let i = 0; i < 9; i++) expect((await s.post('/studio/lightroom')).status).toBe(201)
  expect((await s.post('/studio/lightroom')).status).toBe(409)
})
