import { Body, Controller, Delete, HttpCode, Post, UseGuards } from '@nestjs/common'
import type { Album, Photographer } from '@prisma/client'
import { importInput } from '@app/shared'
import { Db, isUnique } from '../core/db'
import { env } from '../core/env'
import { AppError, badRequest, parse } from '../core/errors'
import { AlbumParam, Me, StudioGuard } from '../core/http'
import { Queues } from '../core/queues'
import { Quota } from '../core/quota'
import { RedisService } from '../core/redis'
import { parseSource } from './import-source'

@Controller('api/studio/albums/:albumId/imports')
@UseGuards(StudioGuard)
export class ImportsController {
  constructor(private readonly db: Db, private readonly queues: Queues, private readonly quota: Quota, private readonly redis: RedisService) {}
  @Post() @HttpCode(200)
  async start(@Me() me: Photographer, @AlbumParam() a: Album, @Body() body: unknown) {
    const { url } = parse(importInput, body), src = parseSource(url)
    if (!src) throw badRequest('import_link')
    if (src.kind === 'drive' && !env.GOOGLE_API_KEY) throw badRequest('import_drive_off')
    if ((await this.quota.album(a)).readOnly) throw new AppError(402, 'read_only')
    await this.redis.limit('import', [me.id], 30, 3600)
    try {
      const row = await this.db.import.create({ data: { albumId: a.id, kind: src.kind, url: src.kind === 'archive' ? src.url : url } })
      await this.queues.import(row.id)
      return { id: row.id }
    } catch (e) { if (isUnique(e)) throw new AppError(409, 'import_busy'); throw e }
  }
  /** Stops after the files that are on their way. What has arrived stays. */
  @Delete('active')
  async stop(@AlbumParam() a: Album) { await this.db.import.updateMany({ where: { albumId: a.id, status: { in: ['QUEUED', 'RUNNING'] } }, data: { status: 'CANCELED', finishedAt: new Date(), url: '' } }) }
}
