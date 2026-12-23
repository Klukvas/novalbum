import { expect, test, vi } from 'vitest'
// The guard itself, with the local exception off, as in production.
vi.mock('../src/core/env', async (orig) => { const m = await orig<typeof import('../src/core/env')>(); return { ...m, env: { ...m.env, IMPORT_ALLOW_LOCAL: false } } })
import { outbound, Refused } from '../src/core/outbound'
test('links into our own network are refused before anything is sent', async () => {
  for (const u of ['http://example.com/a.zip', 'https://127.0.0.1/a.zip', 'https://[::1]/a.zip', 'https://[::ffff:127.0.0.1]/a', 'https://169.254.169.254/latest/meta-data', 'https://2130706433/a', 'https://0x7f.1/a', 'https://example.com:9000/a', 'https://user:pass@example.com/a']) await expect(outbound(u), u).rejects.toBeInstanceOf(Refused)
  await expect(outbound('https://localhost/a.zip')).rejects.toBeInstanceOf(Refused) // resolved by name
})
