import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CARD_DESIGNS, cardQuery } from '@app/shared'
import { expect, test } from 'vitest'
import { qrCard } from './qr-card'

/** The PDF itself, without the database or the route: every size of the `table` design opens as one page and the code
 * on a rasterised page reads back. Read the way a phone does, with the decoder of test/studio.test.ts. Needs poppler
 * (pdfinfo, pdftoppm) and services/faces/.venv (OpenCV). */
const PYTHON = process.env.QR_PYTHON ?? join(__dirname, '../../../../services/faces/.venv/bin/python')
const read = (file: string) => execFileSync(PYTHON, ['-c', 'import sys, cv2\nprint(cv2.QRCodeDetectorAruco().detectAndDecode(cv2.imread(sys.argv[1]))[0])', file]).toString().trim()
const album = { nameA: 'Леся', nameB: 'Максим', eventDate: new Date('2026-06-20T00:00:00Z'), locale: 'uk' }
const link = 'https://novalbum.com/a/Zq3k9X2mT8vB4nLp'

test('the table card: one page of each size, and its code reads from the printed page', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'table-card-')), width = { A6: 298, A5: 420, A3: 842, sheet: 595 }
  for (const [size, pt] of Object.entries(width) as [keyof typeof width, number][]) {
    const f = join(dir, size)
    writeFileSync(`${f}.pdf`, await qrCard({ album, studio: 'Олена Гай', accent: '#2F5D50', link, size, design: 'table', cover: null }))
    const info = execFileSync('pdfinfo', [`${f}.pdf`]).toString()
    expect(info, size).toMatch(/Pages:\s+1\n/)
    expect(Math.round(Number(/Page size:\s+([\d.]+)/.exec(info)![1])), size).toBe(pt)
    // The sheet's four cards are each read alone, as they are once cut.
    execFileSync('pdftoppm', ['-png', '-singlefile', '-r', size === 'A3' ? '100' : '200', `${f}.pdf`, f])
    if (size !== 'sheet') expect(read(`${f}.png`), size).toBe(link)
    else for (const [x, y] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {
      const part = `${f}-${x}${y}`, w = Math.round((595.28 / 72) * 100), h = Math.round((841.89 / 72) * 100)
      execFileSync('pdftoppm', ['-png', '-singlefile', '-r', '200', '-x', String(x * w), '-y', String(y * h), '-W', String(w), '-H', String(h), `${f}.pdf`, part])
      expect(read(`${part}.png`), `sheet card ${x}${y}`).toBe(link)
    }
  }
}, 60_000)

test('the PDF route takes every design of CARD_DESIGNS, `table` included, and falls back to journal otherwise', () => {
  expect(CARD_DESIGNS).toContain('table')
  for (const design of CARD_DESIGNS) expect(cardQuery.parse({ design }).design).toBe(design)
  expect(cardQuery.parse({ design: 'none' }).design).toBe('journal')
})
