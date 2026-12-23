import { Controller, Get, Headers, Res } from '@nestjs/common'
import type { Response } from 'express'
import { collectDefaultMetrics, Gauge, register } from 'prom-client'
import { Db } from './core/db'
import { env } from './core/env'
import { notFound } from './core/errors'
import { Queues } from './core/queues'
import { RedisService } from './core/redis'

collectDefaultMetrics()
const depth = new Gauge({ name: 'queue_jobs', help: 'Jobs by queue and state', labelNames: ['queue', 'state'] })
const oldest = new Gauge({ name: 'queue_oldest_seconds', help: 'Age of the next waiting job', labelNames: ['queue'] })

@Controller('api')
export class HealthController {
  constructor(private readonly db: Db, private readonly redis: RedisService, private readonly queues: Queues) {}
  @Get('health/live') live() { return { ok: true } }
  @Get('health')
  async health() { await Promise.all([this.db.$queryRaw`SELECT 1`, this.redis.client.ping()]); return { ok: true } }
  @Get('metrics')
  async metrics(@Headers('authorization') auth: string | undefined, @Res() res: Response) {
    if (env.NODE_ENV === 'production' && (!env.METRICS_TOKEN || auth !== `Bearer ${env.METRICS_TOKEN}`)) throw notFound()
    for (const [name, q] of Object.entries(this.queues.all)) {
      const c = await q.getJobCounts('waiting', 'prioritized', 'active', 'delayed', 'failed')
      for (const [state, n] of Object.entries(c)) depth.set({ queue: name, state }, n)
      const [next] = await q.getJobs(['prioritized', 'waiting'], 0, 0, true)
      oldest.set({ queue: name }, next ? (Date.now() - next.timestamp) / 1000 : 0)
    }
    res.setHeader('Content-Type', register.contentType)
    res.end(await register.metrics())
  }
}
