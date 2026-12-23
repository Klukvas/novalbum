import { Injectable } from '@nestjs/common'
import { env } from './env'
import { Queues } from './queues'
import { RedisService } from './redis'
import { purgeCdn } from './storage'

const LIST = 'cdn:purge'

/**
 * Takes deleted previews out of the edge cache. Folders wait in Redis until Cloudflare confirms, because a second attempt
 * at the deletion itself would find no files and forget them. The free plan allows five requests a minute, a hundred folders each.
 */
@Injectable()
export class Cdn {
  constructor(private readonly redis: RedisService, private readonly queues: Queues) {}

  /** Call it before the files are removed, so that a crash in between cannot lose them, and again after. */
  async forget(...paths: string[]) {
    if (!env.CLOUDFLARE_ZONE_ID || !env.CLOUDFLARE_API_TOKEN || !paths.length) return
    await this.redis.client.sadd(LIST, ...paths)
    await this.queues.cleanup('purge', {}, `purge-${Math.floor(Date.now() / 2000)}`, 2000)
  }
  /** Runs for a recent deletion and every five minutes for whatever was refused. */
  async flush() {
    let done = 0
    for (;;) {
      const paths = await this.redis.client.srandmember(LIST, 100)
      if (!paths.length) return done
      await purgeCdn(paths)
      await this.redis.client.srem(LIST, ...paths)
      done += paths.length
    }
  }
}
