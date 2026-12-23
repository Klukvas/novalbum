import { Global, Module } from '@nestjs/common'
import { ArchiveStorage, ArchiveStorageImpl } from './archive'
import { Cdn } from './cdn'
import { Db } from './db'
import { MailTransport } from './mail'
import { Queues } from './queues'
import { Quota } from './quota'
import { RedisService } from './redis'
import { Storage } from './storage'

const providers = [Db, RedisService, Storage, Queues, Cdn, MailTransport, Quota, { provide: ArchiveStorage, useClass: ArchiveStorageImpl }]
@Global()
@Module({ providers, exports: providers })
export class CoreModule {}
