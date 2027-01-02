import { join } from 'node:path'
import type { NextConfig } from 'next'
import intl from 'next-intl/plugin'

const config: NextConfig = {
  output: 'standalone',
  outputFileTracingRoot: join(import.meta.dirname, '../..'),
  turbopack: { root: join(import.meta.dirname, '../..') },
  poweredByHeader: false,
  // Maps are written for Sentry only: the web image is built without them (infra/node.Dockerfile, scripts/upload-sourcemaps.sh).
  productionBrowserSourceMaps: true,
  experimental: { globalNotFound: true, inlineCss: true },
  images: { unoptimized: true },
  // In production the edge proxy sends /api straight to the API; this keeps one origin locally too.
  rewrites: async () => [{ source: '/api/:path*', destination: `${process.env.API_URL ?? 'http://127.0.0.1:4000'}/api/:path*` }],
  // Table photos carry a hash of their content in the name (scripts/site-pictures.mjs --tables), so a swap is a new file.
  headers: async () => [
    { source: '/fonts/:f*', headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }] },
    { source: '/demo/tables/:f*', headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }] },
  ],
}
export default intl('./src/i18n.ts')(config)
