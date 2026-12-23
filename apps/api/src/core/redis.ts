import { Injectable, OnModuleDestroy } from '@nestjs/common'
import Redis from 'ioredis'
import { AppError } from './errors'
import { env } from './env'

@Injectable()
export class RedisService implements OnModuleDestroy {
  readonly client = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null })
  async onModuleDestroy() { await this.client.quit() }

  /** Fixed window counter. Returns the count after this hit. */
  async hit(key: string, windowSec: number, by = 1): Promise<number> {
    const res = await this.client.multi().incrby(`rl:${key}`, by).expire(`rl:${key}`, windowSec, 'NX').exec()
    return Number(res?.[0]?.[1] ?? 0)
  }
  async limit(name: string, ids: (string | undefined)[], max: number, windowSec: number, by = 1) {
    for (const id of ids) {
      if (!id) continue
      if ((await this.hit(`${name}:${id}`, windowSec, by)) > max) {
        const retry = await this.client.ttl(`rl:${name}:${id}`)
        throw new AppError(429, 'rate_limited', { retryAfter: Math.max(1, retry) })
      }
    }
  }
  /** Runs `fn` if nobody else holds the lock. */
  async once(key: string, ttlSec: number) { return (await this.client.set(`once:${key}`, '1', 'EX', ttlSec, 'NX')) === 'OK' }
}
