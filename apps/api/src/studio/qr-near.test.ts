import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { qrDrawing, type QrStyle } from '@app/shared'
import { qrMatrix, qrPicture } from './qr-image'
import { qrReadable } from './qr-check'

/** Links of the real form (16 base64url characters) that jsQR missed at exactly the print size, so saving the look was
 * refused although the code reads (OpenCV read each). Picked from a measurement of 600 links × 108 looks; the last two
 * missed at ±1 px too. Pure: no database, no server. */
const MISSED: [string, Pick<QrStyle, 'dots' | 'corners' | 'centre'>, boolean][] = [
  ['http://localhost:3000/a/EVlviQU3XQp8JMrs', { dots: 'soft', corners: 'round', centre: 'initials' }, true],
  ['http://localhost:3000/a/0tls5k1qoslngkCC', { dots: 'round', corners: 'round', centre: 'initials' }, true],
  ['http://localhost:3000/a/j4JxPpOn0ck1_mDM', { dots: 'round', corners: 'round', centre: 'none' }, false],
  ['https://novalbum.com/a/rduob8rv8l805_Hj', { dots: 'soft', corners: 'round', centre: 'none' }, false],
  ['http://localhost:3000/a/_ZRLP5tqutLirDqZ', { dots: 'square', corners: 'round', centre: 'logo' }, true],
  ['https://novalbum.com/a/OduB1l4M7Qdybp-C', { dots: 'round', corners: 'round', centre: 'logo' }, true],
]
const names = { nameA: 'Соломія', nameB: 'Тарас' }
// A plain synthetic mark: a dark ring, no photo of anyone.
const logo = () =>
  sharp(
    Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><circle cx="32" cy="32" r="26" fill="none" stroke="#1F3A68" stroke-width="10"/></svg>',
    ),
  )
    .png()
    .toBuffer()

describe('a good code is not refused for the pixel size it happens to be checked at', () => {
  it('codes jsQR missed at exactly the print size are accepted', async () => {
    const png = await logo(),
      bad: string[] = []
    for (const [link, look, cap] of MISSED) {
      const style: QrStyle = { colour: '#5C1F33', ...look, caption: cap ? 'Наше весілля' : null }
      if (!(await qrReadable(qrPicture(link, style, names, png), link))) bad.push(`${link} ${look.dots} ${look.centre}`)
    }
    expect(bad).toEqual([])
  })
  it('the same codes are still refused when they really cannot be read', async () => {
    const png = await logo()
    for (const [link, look] of MISSED.slice(-2)) {
      const p = qrPicture(link, { colour: '#5C1F33', ...look, caption: 'Наше весілля' }, names, png)
      // A third of the modules: no size near the print one reads it.
      expect(await qrReadable({ ...p, draw: { ...p.draw, d: p.draw.d.slice(0, p.draw.d.length / 3) } }, link)).toBe(false)
      // The middle wiped well past what error correction can repair.
      const m = qrMatrix(link, p.style),
        c = p.draw.centre!,
        bleed = 6
      const wiped = {
        size: m.size,
        get: (r: number, col: number) =>
          r >= c.y - bleed && r < c.y + c.h + bleed && col >= c.x - bleed && col < c.x + c.w + bleed ? false : m.get(r, col),
      }
      expect(await qrReadable({ ...p, draw: qrDrawing(wiped, { ...p.style, centre: 'none' }), mark: null }, link)).toBe(false)
    }
  })
  it('a code too dense for the printed size is refused', async () => {
    // 535 characters, 89 modules: about 2 px a module at the print size, past what the decoder resolves at any nearby size.
    const link = `https://novalbum.com/a/${'AbCdEfGhIjKlMnOp'.repeat(32)}`,
      p = qrPicture(link, { colour: '#5C1F33', dots: 'round', corners: 'round', centre: 'none', caption: null }, names, null)
    expect(p.draw.n).toBe(89)
    expect(await qrReadable(p, link)).toBe(false)
  })
})
