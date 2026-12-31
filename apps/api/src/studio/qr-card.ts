import { join } from 'node:path'
import type { Album } from '@prisma/client'
import PDFDocument from 'pdfkit'
import QRCode from 'qrcode'
import { CARD_H, CARD_W, cardLayout, TIGHT, type CardDesign, type Locale } from '@app/shared'
import { qrPdf, type QrPicture } from './qr-image'

const font = (n: string) => join(__dirname, '..', '..', 'assets', 'fonts', n)
interface Card { album: Pick<Album, 'nameA' | 'nameB' | 'eventDate' | 'locale'>; studio: string | null; accent: string | null; link: string; size: 'A3' | 'A5' | 'A6' | 'sheet'; design: CardDesign; cover: Buffer | null
  /** The album's own look; absent, the plain code is drawn exactly as before. */
  look?: QrPicture | null }

/** Print-ready file: vector QR, embedded fonts. The layout lives in `@app/shared`, the studio shows the same one on screen. */
export function qrCard({ album, studio, accent, link, size, design, cover, look }: Card): Promise<Buffer> {
  const locale = (['uk', 'pl', 'en'].includes(album.locale) ? album.locale : 'en') as Locale
  const doc = new PDFDocument({ size: size === 'sheet' ? 'A4' : size, margin: 0, info: { Title: [album.nameA, album.nameB].filter(Boolean).join(', ') } })
  const chunks: Buffer[] = []
  const done = new Promise<Buffer>((resolve, reject) => { doc.on('data', (c: Buffer) => chunks.push(c)); doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject) })
  doc.registerFont('d', font('Spectral-ExtraLight.ttf')).registerFont('i', font('Spectral-LightItalic.ttf')).registerFont('t', font('Commissioner-Regular.ttf'))
  // `openImage` keeps one copy of the picture in the file, however many cards use it.
  const pic = cover ? (doc as unknown as { openImage: (b: Buffer) => { width: number; height: number } }).openImage(cover) : null
  const items = cardLayout({ design, locale, nameA: album.nameA, nameB: album.nameB, date: album.eventDate.toLocaleDateString('uk', { timeZone: 'UTC' }), studio, accent, coverRatio: pic ? pic.width / pic.height : undefined },
    (text, f, s, tight) => doc.font(f).fontSize(s).widthOfString(text, tight ? { characterSpacing: TIGHT * s } : {}))
  const qr = QRCode.create(link, { errorCorrectionLevel: 'M' }), n = qr.modules.size
  const draw = () => {
    for (const i of items) {
      if (i.is === 'rect') doc.rect(i.x, i.y, i.w, i.h).fill(i.fill)
      else if (i.is === 'text') doc.font(i.font).fontSize(i.size).fillColor(i.fill).text(i.text, i.x, i.y, { lineBreak: false, baseline: 'alphabetic', ...(i.tight ? { characterSpacing: TIGHT * i.size } : {}) })
      else if (i.is === 'photo') { if (pic) doc.save().rect(i.x, i.y, i.w, i.h).clip().image(pic as never, i.at.x, i.at.y, { width: i.at.w, height: i.at.h }).restore() }
      else if (look) qrPdf(doc, look, i.x, i.y, i.s)
      else {
        const u = i.s / n
        for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.modules.get(r, c)) doc.rect(i.x + c * u, i.y + r * u, u + 0.05, u + 0.05)
        doc.fill(i.fill)
      }
    }
  }
  const { width: W, height: H } = doc.page
  if (size === 'sheet') {
    for (const [x, y] of [[0, 0], [W / 2, 0], [0, H / 2], [W / 2, H / 2]] as const) { doc.save().translate(x, y).scale(W / 2 / CARD_W, H / 2 / CARD_H); draw(); doc.restore() }
    // Where to cut: short marks at the edges, nothing across the cards.
    for (const [x1, y1, x2, y2] of [[W / 2, 0, W / 2, 12], [W / 2, H - 12, W / 2, H], [0, H / 2, 12, H / 2], [W - 12, H / 2, W, H / 2]] as const) doc.moveTo(x1, y1).lineTo(x2, y2).lineWidth(0.5).strokeColor('#808080').stroke()
  } else { doc.save().scale(W / CARD_W, H / CARD_H); draw(); doc.restore() }
  doc.end()
  return done
}
