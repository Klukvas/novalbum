import { describe, expect, it } from 'vitest'
import sharp from 'sharp'
import { join } from 'node:path'
import PDFDocument from 'pdfkit'
import { QR_CENTRES, QR_SHAPES, QR_TEXT_CHARS, qrDrawing, qrInitials, qrStyle, qrUnprintable, type QrStyle } from '@app/shared'
import { qrMatrix, qrPicture, qrPng, qrSvg } from './qr-image'
import { qrReadable } from './qr-check'

const SHORT = 'https://novalbum.com/a/AbCdEfGhIjKl',
  LONG = 'https://albums.studio-example-long-domain.pl/a/AbCdEfGhIjKlMnOpQrSt'
// A plain synthetic mark: a dark ring, no photo of anyone.
const logo = () =>
  sharp(
    Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><circle cx="32" cy="32" r="26" fill="none" stroke="#1F3A68" stroke-width="10"/></svg>',
    ),
  )
    .png()
    .toBuffer()

describe('every look reads back as its link', () => {
  it('all dots, corners, centres, with and without a caption, short and long links', async () => {
    const png = await logo(),
      bad: string[] = []
    for (const link of [SHORT, LONG])
      for (const dots of QR_SHAPES)
        for (const corners of QR_SHAPES)
          for (const centre of QR_CENTRES)
            for (const caption of [null, 'Дякуємо, що ви з нами!']) {
              const style: QrStyle = { colour: '#1F3A68', dots, corners, centre, caption }
              if (!(await qrReadable(qrPicture(link, style, { nameA: 'Леся', nameB: 'Тарас' }, png), link)))
                bad.push(`${link.length} ${dots} ${corners} ${centre} ${caption ? 'cap' : ''}`)
            }
    expect(bad).toEqual([])
  })
  it('a wide logo fits the centre and still reads, every dot shape, short and long links', async () => {
    // 480×200 like a studio's wordmark: fitted to the centre less half a module (QR_MARK_MARGIN), not one.
    const wide = await sharp(
        Buffer.from(
          '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="200"><rect x="10" y="40" width="460" height="120" rx="20" fill="#161616"/></svg>',
        ),
      )
        .png()
        .toBuffer(),
      bad: string[] = []
    for (const link of [SHORT, LONG])
      for (const dots of QR_SHAPES)
        if (
          !(await qrReadable(
            qrPicture(link, { colour: '#161616', dots, corners: 'soft', centre: 'logo', caption: null }, { nameA: 'A', nameB: null }, wide),
            link,
          ))
        )
          bad.push(`${link.length} ${dots}`)
    expect(bad).toEqual([])
  })
  it('round corners with this caption read on screen via a nearby sample size', async () => {
    for (const dots of QR_SHAPES) {
      const style: QrStyle = { colour: '#1F3A68', dots, corners: 'round', centre: 'initials', caption: 'Леся & Максим' }
      expect(await qrReadable(qrPicture(SHORT, style, { nameA: 'Леся', nameB: 'Максим' }, null), SHORT)).toBe(true)
    }
  })
  it('a code that cannot be read is caught', async () => {
    const p = qrPicture(
      SHORT,
      { colour: '#161616', dots: 'square', corners: 'square', centre: 'none', caption: null },
      { nameA: 'A', nameB: null },
      null,
    )
    expect(await qrReadable({ ...p, draw: { ...p.draw, d: p.draw.d.slice(0, p.draw.d.length / 3) } }, SHORT)).toBe(false)
  })
  it('a centre covered past correction is refused', async () => {
    const p = qrPicture(
      SHORT,
      { colour: '#161616', dots: 'round', corners: 'round', centre: 'initials', caption: 'Леся & Максим' },
      { nameA: 'Леся', nameB: 'Максим' },
      null,
    )
    const m = qrMatrix(SHORT, p.style),
      c = p.draw.centre!,
      bleed = 6
    const wiped = {
      size: m.size,
      get: (r: number, col: number) => {
        if (r >= c.y - bleed && r < c.y + c.h + bleed && col >= c.x - bleed && col < c.x + c.w + bleed) return false
        return m.get(r, col)
      },
    }
    expect(await qrReadable({ ...p, draw: qrDrawing(wiped, { ...p.style, centre: 'none' }), mark: null }, SHORT)).toBe(false)
  })
  it('a missing logo falls back to initials, the svg holds no outside address', async () => {
    const p = qrPicture(
      SHORT,
      { colour: '#161616', dots: 'round', corners: 'round', centre: 'logo', caption: null },
      { nameA: 'Леся', nameB: 'Тарас' },
      null,
    )
    expect(p.mark).toEqual({ is: 'initials', text: 'ЛТ' })
    expect(qrSvg(p)).not.toMatch(/href="(?!data:)/)
    const meta = await sharp(await qrPng(p)).metadata()
    expect(meta.width).toBeGreaterThanOrEqual(1024)
  })
})

describe('caption and initials print what the screen shows', () => {
  // The faces the server outlines; glyph 0 is the empty box a missing character prints as.
  const glyphs = (file: string) => {
    const doc = new PDFDocument({ autoFirstPage: false })
    doc.font(join(__dirname, '..', '..', 'assets', 'fonts', file))
    return (doc as unknown as { _font: { font: { glyphForCodePoint(c: number): { id: number } } } })._font.font
  }
  it('every accepted character has an outline in both faces', () => {
    for (const file of ['Commissioner-Regular.ttf', 'Spectral-ExtraLight.ttf']) {
      const f = glyphs(file),
        missing = [...QR_TEXT_CHARS].filter((ch) => ch !== ' ' && f.glyphForCodePoint(ch.codePointAt(0)!).id === 0)
      expect(missing, file).toEqual([])
    }
  })
  it('emoji, other scripts and symbols are refused by the schema, not changed', () => {
    for (const bad of ['Свято 🎉', 'Love ♥', '愛', 'Γάμος', 'a❤b']) {
      expect(qrUnprintable(bad)).not.toBeNull()
      expect(qrStyle.safeParse({ colour: '#161616', dots: 'square', corners: 'square', centre: 'none', caption: bad }).success).toBe(false)
    }
    expect(
      qrStyle.parse({ colour: '#161616', dots: 'square', corners: 'square', centre: 'none', caption: 'Łucja & Ігор: «Дякуємо!» — 2027' })
        .caption,
    ).toBe('Łucja & Ігор: «Дякуємо!» — 2027')
  })
  it('initials skip what cannot print, and nothing printable leaves the code whole', () => {
    expect(qrInitials('🎉Леся', 'Тарас')).toBe('ЛТ')
    const p = qrPicture(
      SHORT,
      { colour: '#161616', dots: 'square', corners: 'square', centre: 'initials', caption: null },
      { nameA: '🎉', nameB: '愛' },
      null,
    )
    expect(p.mark).toBeNull()
    expect(p.draw.centre).toBeNull()
  })
})
