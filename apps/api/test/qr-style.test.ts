import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import QRCode from 'qrcode'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { QR_CENTRES, QR_SHAPES } from '@app/shared'
import { album, start, studio, type Client } from './world'

let w: Awaited<ReturnType<typeof start>>
beforeAll(async () => { w = await start({ workers: false }) })
afterAll(async () => { await w.stop() })

/** OpenCV, independent of the jsQR the server checks with; QR_PYTHON points at any Python with cv2. Either of its two
 * detectors counts: the Aruco one misses a framed code on the small colour panel that the classic one reads. */
const py = process.env.QR_PYTHON ?? join(__dirname, '../../../services/faces/.venv/bin/python')
const read = (file: string) => execFileSync(py, ['-c', 'import sys, cv2\nim = cv2.imread(sys.argv[1])\nprint(cv2.QRCodeDetectorAruco().detectAndDecode(im)[0] or cv2.QRCodeDetector().detectAndDecode(im)[0])', file]).toString().trim()
const raw = async (s: Client, path: string) => { const cookie = [...s.jar].map(([k, v]) => `${k}=${v}`).join('; '); return Buffer.from(await (await fetch(`http://127.0.0.1:${process.env.PORT}/api${path}`, { headers: { cookie } })).arrayBuffer()) }

test('an album without a style keeps the very same code, and a style comes back off byte for byte', async () => {
  const s = await studio(), a = await album(s), path = `/studio/albums/${a.id}`, full = (await s.get(path)).body
  expect(full.qrStyle).toBeNull()
  const before = await raw(s, `${path}/qr.svg`)
  // `?quiet=0` is the bare code too; only a real ask adds the quiet zone.
  expect((await raw(s, `${path}/qr.svg?quiet=0`)).equals(before)).toBe(true)
  expect((await raw(s, `${path}/qr.svg?quiet=1`)).equals(before)).toBe(false)
  expect(before.toString()).toBe(await QRCode.toString(full.qrLink, { type: 'svg', margin: 0, errorCorrectionLevel: 'M' }))
  expect((await s.put(`${path}/qr-style`, { qrStyle: { colour: '#1F3A68', dots: 'round', corners: 'soft', centre: 'initials', caption: 'Дякуємо!' } })).status).toBe(200)
  const styled = (await raw(s, `${path}/qr.svg`)).toString()
  expect(styled).toContain('#1F3A68'); expect(styled).not.toMatch(/href="(?!data:)/)
  expect((await s.put(`${path}/qr-style`, { qrStyle: null })).status).toBe(200)
  expect((await raw(s, `${path}/qr.svg`)).equals(before)).toBe(true)
})
test('a style is checked and kept to the album owner', async () => {
  const s = await studio(), a = await album(s), path = `/studio/albums/${a.id}`, ok = { colour: '#161616', dots: 'soft', corners: 'round', centre: 'none', caption: null }
  expect((await s.put(`${path}/qr-style`, { qrStyle: { ...ok, caption: 'x'.repeat(33) } })).status).toBe(400)
  expect((await s.put(`${path}/qr-style`, { qrStyle: { ...ok, dots: 'star' } })).status).toBe(400)
  // A character the print has no outline for is refused by name, never saved changed.
  const emoji = await s.put(`${path}/qr-style`, { qrStyle: { ...ok, caption: 'Свято 🎉' } })
  expect(emoji.status).toBe(422); expect(emoji.body).toMatchObject({ error: 'qr_caption_char', char: '🎉' })
  expect((await s.get(path)).body.qrStyle).toBeNull()
  expect((await (await studio()).put(`${path}/qr-style`, { qrStyle: ok })).status).toBe(404)
  // A light colour is darkened, never refused: the saved one still reads.
  expect((await s.put(`${path}/qr-style`, { qrStyle: { ...ok, colour: '#FFE066' } })).status).toBe(200)
  expect((await s.get(path)).body.qrStyle).toMatchObject({ colour: '#FFE066' })
})
test('the template carries the look to new albums', async () => {
  const s = await studio(), a = await album(s), path = `/studio/albums/${a.id}`, look = { colour: '#1E4D3A', dots: 'soft', corners: 'round', centre: 'none', caption: null }
  await w.db.subscription.update({ where: { photographerId: s.id }, data: { planId: 'pro', status: 'ACTIVE' } })
  await s.put(`${path}/qr-style`, { qrStyle: look }); await s.put(`${path}/template`, {})
  expect((await s.get(`/studio/albums/${(await album(s)).id}`)).body.qrStyle).toEqual(look)
})
test.skipIf(!existsSync(py))('every look reads on the printed A6 card and in the PNG', async () => {
  const s = await studio(), a = await album(s), path = `/studio/albums/${a.id}`, dir = mkdtempSync(join(tmpdir(), 'qrs-')), token = a.token, bad: string[] = []
  let k = 0
  for (const dots of QR_SHAPES) for (const corners of QR_SHAPES) for (const centre of QR_CENTRES) {
    const caption = k++ % 2 ? 'Наше весілля' : null
    expect((await s.put(`${path}/qr-style`, { qrStyle: { colour: '#5C1F33', dots, corners, centre, caption } })).status).toBe(200)
    const f = join(dir, `${dots}-${corners}-${centre}`), design = ['journal', 'classic', 'colour', 'table'][k % 4]
    writeFileSync(`${f}.pdf`, await raw(s, `${path}/card.pdf?size=A6&design=${design}`))
    execFileSync('pdftoppm', ['-png', '-singlefile', '-r', '200', `${f}.pdf`, f])
    if (!read(`${f}.png`).includes(token)) bad.push(`${dots} ${corners} ${centre} ${design}`)
    writeFileSync(`${f}.code.png`, await raw(s, `${path}/qr.png`))
    if (!read(`${f}.code.png`).includes(token)) bad.push(`png ${dots} ${corners} ${centre}`)
  }
  expect(bad, dir).toEqual([])
})
