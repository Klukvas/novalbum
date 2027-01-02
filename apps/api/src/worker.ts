import 'reflect-metadata'
import { NestFactory } from '@nestjs/core'
import { UnrecoverableError, Worker, type Job, type Processor } from 'bullmq'
import { createServer } from 'node:http'
import { WorkerModule } from './app.module'
import { env } from './core/env'
import { capture, log } from './core/log'
import type { ImageJob, QueueName } from './core/queues'
import { RedisService } from './core/redis'
import { CronTasks } from './jobs/cron'
import { ImageProcessor, Unprocessable } from './jobs/images'
import { ImportProcessor } from './jobs/import'
import { MailProcessor } from './jobs/mail'
import { VideoProcessor } from './jobs/video'
import { VoiceProcessor } from './jobs/voice'
import { ExportService } from './media/exports'
import { Db } from './core/db'

export async function startWorkers() {
  const app = await NestFactory.createApplicationContext(WorkerModule, { logger: ['error', 'warn'] })
  const connection = app.get(RedisService).client.duplicate()
  const images = app.get(ImageProcessor), video = app.get(VideoProcessor), mail = app.get(MailProcessor), cron = app.get(CronTasks), exports = app.get(ExportService), db = app.get(Db), voice = app.get(VoiceProcessor), imports = app.get(ImportProcessor)
  // A file that cannot be decoded is the guest's problem to fix, not something to retry.
  const guard = (fn: Processor): Processor => async (job) => { try { return await fn(job) } catch (e) { if (e instanceof Unprocessable) { await images.fail((job.data as { photoId: string }).photoId, e.message); throw new UnrecoverableError(e.message) } throw e } }
  const make = (name: QueueName, concurrency: number, fn: Processor, lockDuration = 60_000) => {
    const w = new Worker(name, fn, { connection, concurrency, lockDuration, maxStalledCount: 3 })
    w.on('failed', (job: Job | undefined, err) => {
      if (err instanceof UnrecoverableError) return
      const last = !job || job.attemptsMade >= (job.opts.attempts ?? 1)
      if (!last) { log.warn({ queue: name, job: job?.name, id: job?.id, err: err.message }, 'job will be retried'); return }
      capture(err, { queue: name, job: job?.name, id: job?.id })
      if ((name === 'images' && job?.name === 'thumb') || name === 'video') void images.fail((job!.data as { photoId: string }).photoId, 'processing_failed')
      if (name === 'voice') void voice.fail((job!.data as { id: string }).id)
      if (name === 'imports') void imports.finish((job!.data as { id: string }).id, { status: 'FAILED', error: 'import_failed' })
      if (name === 'exports' && job) void db.export.updateMany({ where: { status: { in: ['QUEUED', 'RUNNING'] }, id: (job.data as { id: string }).id }, data: { status: 'FAILED' } }).catch((error) => capture(error, { queue: name, job: job.name, id: job.id }))
    })
    w.on('error', (err) => log.error({ err, queue: name }, 'worker error'))
    return w
  }
  const workers = [
    make('images', env.IMAGE_CONCURRENCY, guard((j) => images.run(j.name as ImageJob, (j.data as { photoId: string }).photoId))),
    make('video', env.VIDEO_CONCURRENCY, guard((j) => video.run((j.data as { photoId: string }).photoId)), 300_000),
    make('voice', 2, (j) => voice.run((j.data as { id: string }).id)),
    make('imports', 2, (j) => imports.run((j.data as { id: string }).id), 300_000),
    make('exports', 1, (j) => exports.build((j.data as { id: string }).id), 300_000),
    make('mail', 5, (j) => mail.run(j.data, j.id!)),
    make('cleanup', 2, (j) => cron.cleanup(j.name, j.data), 300_000),
    make('cron', 1, (j) => cron.run(j.name), 300_000),
  ]
  await cron.schedule()
  const health = createServer((_q, res) => { const ok = workers.every((w) => w.isRunning()); res.writeHead(ok ? 200 : 503).end(ok ? 'ok' : 'down') }).listen(env.WORKER_PORT)
  log.info({ release: env.APP_RELEASE ?? null }, 'workers ready')
  const stop = async () => { health.close(); await Promise.all(workers.map((w) => w.close())); await app.close(); connection.disconnect() }
  return { app, stop }
}
if (require.main === module) {
  process.on('unhandledRejection', (e) => capture(e))
  void startWorkers().then(({ stop }) => { for (const s of ['SIGTERM', 'SIGINT'] as const) process.once(s, () => void stop().then(() => process.exit(0))) }).catch((e) => { capture(e); process.exit(1) })
}
