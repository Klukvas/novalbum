import jsQR from 'jsqr'
import sharp from 'sharp'
import { CARD_W } from '@app/shared'
import { qrSvg, type QrPicture } from './qr-image'

/** The smallest code a card prints: 96 pt in the `photo` design, A6 on the A4 sheet scales by about 1. Read at 150 dpi
 * it is 200 px, a fair stand-in for a phone held at arm's length; 260 px is the code in the studio on screen. */
export const PRINT_PX = Math.round((96 * (595.28 / 2 / CARD_W) * 150) / 72),
  SCREEN_PX = 260
/** jsQR mis-samples some codes (round corners) at one exact pixel size, depending on the link, while a size close by
 * reads. A phone never sees one exact size, so a size counts as read when it or one within 1 % gives back the link.
 * Measured on 600 links × 108 looks: 276 refusals at exactly PRINT_PX (OpenCV reads 274 of them at that very size),
 * 5 with ±1 px, none with ±2. */
export const near = (px: number): readonly number[] => [px, px - 1, px + 1, px - 2, px + 2]
export const PRINT_PX_NEAR = near(PRINT_PX),
  SCREEN_PX_NEAR = near(SCREEN_PX)

async function decode(svg: string, px: number) {
  // Rendered on the card's light paper with a quiet zone, as it is printed.
  const { data, info } = await sharp(Buffer.from(svg), { density: 600 })
    .resize(px, px, { fit: 'contain', background: '#ffffff' })
    .flatten({ background: '#ffffff' })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  return (
    jsQR(new Uint8ClampedArray(data.buffer, data.byteOffset, data.length), info.width, info.height, { inversionAttempts: 'dontInvert' })
      ?.data ?? null
  )
}

async function readsAt(svg: string, link: string, sizes: readonly number[]) {
  for (const px of sizes) if ((await decode(svg, px)) === link) return true
  return false
}

/** Draws the code at print and at screen size and reads both back with a real decoder. Only the same link counts. */
export async function qrReadable(p: QrPicture, link: string): Promise<boolean> {
  const svg = qrSvg(p, 4)
  return (await readsAt(svg, link, PRINT_PX_NEAR)) && readsAt(svg, link, SCREEN_PX_NEAR)
}
