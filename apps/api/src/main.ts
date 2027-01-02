import { createApp } from './http-app'
import { env } from './core/env'
import { capture, log } from './core/log'

process.on('unhandledRejection', (e) => capture(e))
void createApp().then((app) => app.listen(env.PORT)).then(() => log.info({ port: env.PORT, release: env.APP_RELEASE ?? null }, 'api ready')).catch((e) => { capture(e); process.exit(1) })
