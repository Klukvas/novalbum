import { expect, test } from 'vitest'
import { isPublicAddress } from './outbound'
import { parseSource } from '../media/import-source'

test('addresses inside the network are never public', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255', '::1', '::', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '::ffff:8.8.8.8', '64:ff9b::7f00:1', '2002:7f00:1::', '2001:db8::1', 'nonsense']) expect(isPublicAddress(ip), ip).toBe(false)
  for (const ip of ['8.8.8.8', '172.15.0.1', '172.32.0.1', '162.125.66.18', '2a00:1450:4001:81b::200e']) expect(isPublicAddress(ip), ip).toBe(true)
})
test('links as people copy them', () => {
  const id = '1AbCdEfGhIjKlMnOp'
  expect(parseSource(`https://drive.google.com/drive/folders/${id}?usp=sharing&resourcekey=0-abc`)).toEqual({ kind: 'drive', id, resourceKey: '0-abc' })
  expect(parseSource(`drive.google.com/drive/u/1/folders/${id}`)).toMatchObject({ kind: 'drive', id })
  expect(parseSource(`https://drive.google.com/open?id=${id}`)).toMatchObject({ kind: 'drive', id })
  expect(parseSource(`https://drive.google.com/file/d/${id}/view`)).toMatchObject({ kind: 'drive', id })
  expect(parseSource('https://drive.google.com/drive/my-drive')).toBeNull()
  expect(parseSource('https://www.dropbox.com/scl/fo/abc/xyz?rlkey=k&dl=0')).toEqual({ kind: 'archive', url: 'https://www.dropbox.com/scl/fo/abc/xyz?rlkey=k&dl=1' })
  for (const bad of ['', 'not a link', 'ftp://example.com/a.zip', 'file:///etc/passwd', 'javascript:alert(1)']) expect(parseSource(bad), bad).toBeNull()
})
