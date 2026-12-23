import 'reflect-metadata'
import { NestFactory } from '@nestjs/core'
import type { NestExpressApplication } from '@nestjs/platform-express'
import cookieParser from 'cookie-parser'
import { json, raw, type Request } from 'express'
import helmet from 'helmet'
import pinoHttp from 'pino-http'
import { ApiModule } from './app.module'
import { env } from './core/env'
import { AppRequest, ErrorFilter, originCheck, PlainInterceptor } from './core/http'
import { log } from './core/log'
import { Storage } from './core/storage'

export async function createApp() {
  const app = await NestFactory.create<NestExpressApplication>(ApiModule, { bodyParser: false, logger: env.NODE_ENV === 'test' ? false : ['error', 'warn'] })
  app.set('trust proxy', env.TRUST_PROXY)
  app.disable('x-powered-by')
  // Tokens in paths are secrets: only the route pattern is logged.
  app.use(pinoHttp({ logger: log, autoLogging: { ignore: (r) => !!r.url?.startsWith('/api/health') }, serializers: { req: (r: { method: string; raw: Request }) => ({ method: r.method, route: r.raw?.route?.path }) }, customLogLevel: (_q, res, err) => (err || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'info' : 'debug') }))
  app.use(helmet({ contentSecurityPolicy: false, crossOriginResourcePolicy: { policy: 'same-origin' } }))
  app.use(cookieParser())
  app.use(originCheck)
  app.use((_req: Request, res: import('express').Response, next: () => void) => { res.setHeader('Cache-Control', 'private, no-store'); next() })
  app.use(json({ limit: '300kb', verify: (req, _res, buf) => { if ((req as Request).url.startsWith('/api/webhooks/')) (req as AppRequest).rawBody = Buffer.from(buf) } }))
  app.use(raw({ type: ['image/*', 'application/octet-stream'], limit: '8mb' }))
  app.useGlobalFilters(new ErrorFilter())
  app.useGlobalInterceptors(new PlainInterceptor())
  app.enableShutdownHooks()
  await app.get(Storage).ensureBuckets()
  return app
}
