import swc from 'unplugin-swc'
import { defineConfig } from 'vitest/config'

// SWC keeps decorator metadata, which Nest needs for injection.
/** TEST_SLOT gives a run its own database, Redis, buckets and ports, so test files can run side by side. */
const slot = Number(process.env.TEST_SLOT ?? 0), x = slot ? `-${slot}` : ''
/** 4190 belongs to a mail protocol and fetch refuses it, so slots from 9 on move up. */
const port = 4100 + (slot > 8 ? slot + 1 : slot) * 10
export default defineConfig({
  plugins: [swc.vite({ jsc: { parser: { syntax: 'typescript', decorators: true }, transform: { legacyDecorator: true, decoratorMetadata: true }, target: 'es2022' } })],
  test: { include: ['src/**/*.test.ts', 'test/**/*.test.ts'], globalSetup: 'test/setup.ts', fileParallelism: false, testTimeout: 60_000, hookTimeout: 60_000, env: {
    NODE_ENV: 'test', FACES_ENABLED: 'true', FACES_EU_ENABLED: 'false', DATABASE_URL: `postgresql://app:app@127.0.0.1:5433/app_test${slot || ''}`, REDIS_URL: `redis://127.0.0.1:6380/${slot + 1}`, PORT: String(port), WORKER_PORT: String(port + 1), LOG_LEVEL: 'silent', TRUST_PROXY: '1',
    S3_BUCKET_ORIGINALS: `test-originals${x}`, S3_BUCKET_MEDIA: `test-media${x}`, S3_BUCKET_ARCHIVE: `test-archive${x}`, MEDIA_URL: `http://127.0.0.1:9000/test-media${x}`, IMAGE_CONCURRENCY: '4',
    IMPORT_ALLOW_LOCAL: 'true', GOOGLE_API_KEY: 'test-key', GOOGLE_DRIVE_URL: `http://127.0.0.1:${port + 2}/drive/v3`,
  } },
})
