import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { expect, test, vi } from 'vitest'
import { env } from './env'
import { Storage } from './storage'

vi.mock('./env', () => ({ env: { NODE_ENV: 'test', APP_SECRET: 'worker', S3_SECRET_KEY: 'shared', S3_REGION: 'auto' } }))

test('original source signatures depend on the storage secret and the exact source across services', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'source-'))
  try {
    const writer = new Storage(), source = 'a'.repeat(64)
    const put = vi.spyOn(writer['s3'], 'send').mockResolvedValue({} as never)
    await writer.put('originals', 'key', Buffer.from('image'), 'image/jpeg', source)
    const { Metadata } = put.mock.calls[0]![0].input as { Metadata: Record<string, string> }
    async function read(metadata = Metadata) {
      const reader = new Storage()
      vi.spyOn(reader['s3'], 'send').mockResolvedValue({ Metadata: metadata, Body: Readable.from('image') } as never)
      return reader.download('originals', 'key', join(dir, 'image'))
    }
    env.APP_SECRET = 'api'
    expect.soft(await read()).toBe(source)
    env.APP_SECRET = 'worker'
    expect.soft(await read({ ...Metadata, 'source-sha256': 'b'.repeat(64) })).toBeUndefined()
    env.S3_SECRET_KEY = 'different'
    expect.soft(await read()).toBeUndefined()
  } finally { await rm(dir, { recursive: true, force: true }) }
})
