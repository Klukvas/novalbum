import { execFileSync } from 'node:child_process'
import { writeFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { album, Client, guest, jpeg, start, studio, until, upload } from './world'

let w: Awaited<ReturnType<typeof start>>
beforeAll(async () => { w = await start({ workers: true }) })
afterAll(async () => { await w.stop() })

test('a template carries settings to new albums and leaves the event itself out', async () => {
  const s = await studio(), a = await album(s), path = `/studio/albums/${a.id}`
  await w.db.subscription.update({ where: { photographerId: s.id }, data: { planId: 'pro', status: 'ACTIVE' } })
  await s.put(path, { premoderate: true, comments: false, wishes: false, download: 'ORIGINAL', downloadScope: 'GUESTS', watermark: true, selectionLimit: 80, guestAlbumGb: 35, videoSeconds: 90, expiresAt: '2030-01-01' })
  await s.put(`${path}/pin`, { pin: '4821' })
  expect((await s.get('/auth/me')).body.template).toBeNull()
  expect((await s.put(`${path}/template`, {})).status).toBe(200)
  expect((await s.get('/auth/me')).body.template).toMatchObject({ locale: 'uk' })
  const b = await album(s), full = (await s.get(`/studio/albums/${b.id}`)).body
  expect(full).toMatchObject({ premoderate: true, comments: false, wishes: false, download: 'ORIGINAL', downloadScope: 'GUESTS', watermark: true, selectionLimit: 80, guestAlbumGb: 35, videoSeconds: 90, hasPin: false, expiresAt: null, faceSearchMode: 'off' })
  // Someone else starts clean, and removing it brings the defaults back.
  expect((await (await studio()).get('/auth/me')).body.template).toBeNull()
  await s.del(`${path}/template`)
  expect((await s.get(`/studio/albums/${(await album(s)).id}`)).body).toMatchObject({ premoderate: false, comments: true, guestAlbumGb: 20, videoSeconds: 60 })
})
test('taking the access from one of the couple leaves the other one in and kills the old link', async () => {
  const s = await studio(), a = await album(s), path = `/studio/albums/${a.id}`, one = new Client(), two = new Client()
  expect((await one.post(`/g/${a.token}/join`, { invite: a.invite, name: 'Леся' })).status).toBe(200); expect((await two.post(`/g/${a.token}/join`, { invite: a.invite })).status).toBe(200)
  const list = (await s.get(`${path}/couple`)).body
  expect(list.map((g: { name: string | null }) => g.name)).toEqual(['Леся', null])
  const role = async (c: Client) => (await c.get(`/g/${a.token}`)).body.viewer.role
  expect((await s.del(`${path}/couple/${list[1].id}`)).status).toBe(200)
  expect([await role(one), await role(two)]).toEqual(['COUPLE', 'GUEST'])
  expect((await two.post(`/g/${a.token}/join`, { invite: a.invite })).status).toBe(400)
  expect((await s.del(`${path}/couple/${list[1].id}`)).status).toBe(404) // already a guest
  const g = await guest(a.token, 'Гість'), row = await w.db.guest.findFirstOrThrow({ where: { albumId: a.id, name: 'Гість' } })
  expect((await s.del(`${path}/couple/${row.id}`)).status).toBe(404); expect(await role(g)).toBe('GUEST')
})
test('the guest knows in advance how many files are left', async () => {
  const s = await studio(), a = await album(s), g = await guest(a.token), left = async () => (await g.get(`/g/${a.token}`)).body.viewer.filesLeft
  expect(await left()).toBe(300)
  await upload(g, `/g/${a.token}`, await jpeg()); expect(await left()).toBe(299)
  await w.db.guest.updateMany({ where: { albumId: a.id }, data: { files: 300 } }); expect(await left()).toBe(0)
})
/** Read the way a phone does, with an independent decoder. The older QRCodeDetector misses about one good card in 360. */
const read = (file: string) => execFileSync(join(__dirname, '../../../services/faces/.venv/bin/python'), ['-c', 'import sys, cv2\nprint(cv2.QRCodeDetectorAruco().detectAndDecode(cv2.imread(sys.argv[1]))[0])', file]).toString()
test('every card opens as one page of its size and the code on it is readable', async () => {
  const s = await studio(), a = await album(s), dir = mkdtempSync(join(tmpdir(), 'card-'))
  await upload(s, `/studio/albums/${a.id}`, await jpeg()); await until(async () => (await s.get(`/studio/albums/${a.id}`)).body.cover)
  const link = (await s.get(`/studio/albums/${a.id}`)).body, cookie = [...s.jar].map(([k, v]) => `${k}=${v}`).join('; ')
  const width = { A6: 298, A5: 420, A3: 842, sheet: 595 }
  for (const [size, pt] of Object.entries(width)) for (const design of ['journal', 'classic', 'photo', 'colour']) {
    const r = await fetch(`http://127.0.0.1:${process.env.PORT}/api/studio/albums/${a.id}/card.pdf?size=${size}&design=${design}`, { headers: { cookie } }), f = join(dir, `${size}-${design}`)
    writeFileSync(`${f}.pdf`, Buffer.from(await r.arrayBuffer()))
    const info = execFileSync('pdfinfo', [`${f}.pdf`]).toString()
    expect(info, `${size} ${design}`).toMatch(/Pages:\s+1\n/); expect(Math.round(Number(/Page size:\s+([\d.]+)/.exec(info)![1]))).toBe(pt)
    if (size === 'A6') { execFileSync('pdftoppm', ['-png', '-singlefile', '-r', '200', `${f}.pdf`, f]); expect(read(`${f}.png`), design).toContain(link.token) }
  }
  expect((await s.get(`/studio/albums/${a.id}/card.pdf?size=huge&design=none`)).status).toBe(200)
})
