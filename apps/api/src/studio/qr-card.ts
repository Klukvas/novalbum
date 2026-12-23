import { join } from 'node:path'
import type { Album } from '@prisma/client'
import PDFDocument from 'pdfkit'
import QRCode from 'qrcode'
import { fitNames, type Locale } from '@app/shared'

const copy: Record<Locale, { scan: string; hint: string; faces: string; and: string }> = {
  uk: { scan: 'Наведіть камеру телефона', hint: 'Дивіться фото й додавайте свої. Без застосунку й реєстрації.', faces: 'В альбомі може працювати пошук за обличчям. Він вмикається лише за вашою згодою, а приховати себе можна в розділі «Мої фото».', and: 'і' },
  pl: { scan: 'Skieruj aparat telefonu na kod', hint: 'Oglądaj zdjęcia i dodawaj swoje. Bez aplikacji i rejestracji.', faces: 'W albumie może działać wyszukiwanie po twarzy. Uruchamia się tylko za Twoją zgodą, a ukryć się możesz w sekcji „Moje zdjęcia”.', and: 'i' },
  en: { scan: 'Point your phone camera here', hint: 'See the photos and add your own. No app, no sign-up.', faces: 'This album may offer face search. It only runs with your consent, and you can hide yourself under “My photos”.', and: '&' },
}
const font = (n: string) => join(__dirname, '..', '..', 'assets', 'fonts', n)

/** Print-ready card: vector QR, embedded fonts, 3 mm bleed-safe margins. */
export function qrCard({ album, studio, link, size }: { album: Album; studio: string; link: string; size: 'A5' | 'A6' }): Promise<Buffer> {
  const t = copy[(album.locale as Locale) in copy ? (album.locale as Locale) : 'en']
  const doc = new PDFDocument({ size, margin: 0, info: { Title: `${album.nameA}${album.nameB ? ` ${t.and} ${album.nameB}` : ''}` } })
  const chunks: Buffer[] = []
  const done = new Promise<Buffer>((resolve, reject) => { doc.on('data', (c: Buffer) => chunks.push(c)); doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject) })
  doc.registerFont('d', font('Spectral-ExtraLight.ttf')).registerFont('i', font('Spectral-LightItalic.ttf')).registerFont('t', font('Commissioner-Regular.ttf'))
  const W = doc.page.width, H = doc.page.height, k = W / 297.64, m = 26 * k, ink = '#171513', soft = '#5E5952'
  doc.rect(0, 0, W, H).fill('#FCFBF9')
  doc.font('t').fontSize(8 * k).fillColor(ink).text(studio, m, m, { width: W * 0.6 }).text(album.eventDate.toLocaleDateString('uk', { timeZone: 'UTC' }), m, m, { width: W - 2 * m, align: 'right' })
  const s = Math.min(fitNames(album.nameA, album.nameB, W - 2 * m, 44 * k), 44 * k)
  let y = m + 26 * k
  doc.font('d').fontSize(s).text(album.nameA, m, y, { lineBreak: false, characterSpacing: -0.02 * s })
  if (album.nameB) { y += s; doc.font('i').fontSize(s).text(`${t.and} `, m, y, { continued: true, lineBreak: false }).font('d').text(album.nameB, { characterSpacing: -0.02 * s, lineBreak: false }) }
  const qr = QRCode.create(link, { errorCorrectionLevel: 'M' }), n = qr.modules.size, box = 118 * k, u = box / n, top = H - m - 58 * k - box
  doc.fillColor(ink)
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.modules.get(r, c)) doc.rect(m + c * u, top + r * u, u + 0.05, u + 0.05)
  doc.fill()
  const tx = m + box + 16 * k, tw = W - m - tx
  doc.font('t').fontSize(11 * k).fillColor(ink).text(t.scan, tx, top, { width: tw })
  doc.fontSize(8.5 * k).fillColor(soft).text(t.hint, tx, doc.y + 6 * k, { width: tw })
  doc.moveTo(m, H - m - 42 * k).lineTo(W - m, H - m - 42 * k).lineWidth(0.4).strokeColor('#DBD7D0').stroke()
  doc.fontSize(6.4 * k).fillColor(soft).text(t.faces, m, H - m - 34 * k, { width: W - 2 * m })
  doc.end()
  return done
}
