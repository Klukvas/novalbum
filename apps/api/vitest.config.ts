import swc from 'unplugin-swc'
import { defineConfig } from 'vitest/config'

// SWC keeps decorator metadata, which Nest needs for injection.
export default defineConfig({
  plugins: [swc.vite({ jsc: { parser: { syntax: 'typescript', decorators: true }, transform: { legacyDecorator: true, decoratorMetadata: true }, target: 'es2022' } })],
  test: { include: ['src/**/*.test.ts', 'test/**/*.test.ts'], globalSetup: 'test/setup.ts', fileParallelism: false, testTimeout: 60_000, hookTimeout: 60_000, env: {
    NODE_ENV: 'test', DATABASE_URL: 'postgresql://app:app@127.0.0.1:5433/app_test', REDIS_URL: 'redis://127.0.0.1:6380/1', PORT: '4100', WORKER_PORT: '4101', LOG_LEVEL: 'silent', TRUST_PROXY: '1',
    S3_BUCKET_ORIGINALS: 'test-originals', S3_BUCKET_MEDIA: 'test-media', S3_BUCKET_ARCHIVE: 'test-archive', MEDIA_URL: 'http://127.0.0.1:9000/test-media', IMAGE_CONCURRENCY: '4',
  } },
})
