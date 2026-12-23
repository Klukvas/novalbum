import { Injectable, OnModuleDestroy } from '@nestjs/common'
import { Queue, type JobsOptions } from 'bullmq'
import { RedisService } from './redis'

/** Lower number runs first. Strict order on one CPU pool is what keeps first previews fast. */
export const PRIORITY = { thumb: 1, faces: 2, large: 3, rerender: 4 } as const
export type ImageJob = keyof typeof PRIORITY
export const QUEUES = ['images', 'video', 'exports', 'mail', 'cleanup', 'cron'] as const
export type QueueName = (typeof QUEUES)[number]
const base: JobsOptions = { attempts: 5, backoff: { type: 'exponential', delay: 3000 }, removeOnComplete: true, removeOnFail: { age: 14 * 86400, count: 5000 } }

@Injectable()
export class Queues implements OnModuleDestroy {
  readonly all: Record<QueueName, Queue>
  constructor(redis: RedisService) {
    this.all = Object.fromEntries(QUEUES.map((n) => [n, new Queue(n, { connection: redis.client, defaultJobOptions: base })])) as Record<QueueName, Queue>
  }
  async onModuleDestroy() { await Promise.all(Object.values(this.all).map((q) => q.close())) }

  /** Job ids make enqueueing idempotent while a job is still waiting or running. */
  image(kind: ImageJob, photoId: string) { return this.all.images.add(kind, { photoId }, { priority: PRIORITY[kind], jobId: `${kind}-${photoId}` }) }
  images(kind: ImageJob, ids: string[]) { return this.all.images.addBulk(ids.map((photoId) => ({ name: kind, data: { photoId }, opts: { priority: PRIORITY[kind], jobId: `${kind}-${photoId}` } }))) }
  video(photoId: string) { return this.all.video.add('transcode', { photoId }, { jobId: `video-${photoId}`, attempts: 2 }) }
  export(id: string) { return this.all.exports.add('zip', { id }, { jobId: `zip-${id}`, attempts: 3 }) }
  cleanup(name: 'album' | 'photos' | 'account' | 'sweep', data: Record<string, unknown>, jobId: string, delay = 0) { return this.all.cleanup.add(name, data, { jobId, attempts: 10, delay }) }
}
