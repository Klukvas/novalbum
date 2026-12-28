import { expect, test } from 'vitest'
import { parseEnv } from './env'

const common = {
  NODE_ENV: 'production', BILLING_DRIVER: 'creem', CREEM_API_KEY: 'test-key',
  FACES_TOKEN: 'test-token', S3_SECRET_KEY: 'test-secret',
}
const api = { APP_SECRET: 'test-signing-key-only', CREEM_WEBHOOK_SECRET: 'test-hook' }
const worker = { MAIL_DRIVER: 'brevo', BREVO_API_KEY: 'test-mail' }
const all = { ...common, ...api, ...worker }

test('only compiled service entry points can omit unrelated credentials', () => {
  expect(parseEnv({ ...common, ...api }, 'dist/main.js').success).toBe(true)
  expect(parseEnv({ ...common, ...worker }, 'dist/worker.js').success).toBe(true)
  for (const entry of ['dist/preflight.js', '/other/worker.js', '/other/main.js', '', undefined]) {
    expect(parseEnv(all, entry).success).toBe(true)
    for (const key of ['APP_SECRET', 'CREEM_WEBHOOK_SECRET', 'BREVO_API_KEY']) {
      expect(parseEnv({ ...all, [key]: '' }, entry).success).toBe(false)
    }
  }
})

test('production safeguards and invalid catalogue data fail closed', () => {
  for (const entry of ['dist/main.js', 'dist/worker.js', 'dist/preflight.js']) {
    for (const bad of [{ FACES_TOKEN: '' }, { S3_SECRET_KEY: '' }, { IMPORT_ALLOW_LOCAL: 'true' },
      { BILLING_DRIVER: 'fake' }, { CREEM_API_KEY: '' }, { MEDIA_S3_ENDPOINT: 'https://storage.test' },
      { CREEM_PRODUCTS: '{invalid' }, { CREEM_PRODUCTS: '{"test":42}' }]) {
      expect(parseEnv({ ...all, ...bad }, entry).success).toBe(false)
    }
  }
  expect(parseEnv({ ...all, APP_SECRET: '' }, 'dist/main.js').success).toBe(false)
  expect(parseEnv({ ...all, CREEM_WEBHOOK_SECRET: '' }, 'dist/main.js').success).toBe(false)
  expect(parseEnv({ ...all, BREVO_API_KEY: '' }, 'dist/worker.js').success).toBe(false)
})

test('positive worker limits, empty values and development defaults', () => {
  for (const key of ['IMAGE_CONCURRENCY', 'VIDEO_CONCURRENCY', 'ARCHIVE_MONTHS', 'IMPORT_MAX_GB']) {
    for (const value of ['0', '-1', 'Infinity', 'bad', ...(key === 'IMPORT_MAX_GB' ? [] : ['1.5'])]) {
      expect(parseEnv({ ...all, [key]: value }, 'dist/worker.js').success).toBe(false)
    }
  }
  expect(parseEnv({ ...all, ARCHIVE_DRIVER: 'bad' }, 'dist/worker.js').success).toBe(false)
  expect(parseEnv({ IMPORT_MAX_GB: '0.5', IMAGE_CONCURRENCY: '', ARCHIVE_MONTHS: '' }).data).toMatchObject({
    IMAGE_CONCURRENCY: 4, VIDEO_CONCURRENCY: 1, ARCHIVE_DRIVER: 'bucket', ARCHIVE_MONTHS: 12, IMPORT_MAX_GB: 0.5,
  })
})
