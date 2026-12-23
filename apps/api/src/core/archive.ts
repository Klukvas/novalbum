import { Injectable } from '@nestjs/common'
import { env } from './env'
import { Storage } from './storage'

/** What happens to originals older than the archive age. Archived files stop counting against the quota. */
export abstract class ArchiveStorage {
  abstract store(key: string): Promise<void>
  abstract removePrefix(prefix: string): Promise<void>
}
@Injectable()
export class ArchiveStorageImpl extends ArchiveStorage {
  constructor(private readonly storage: Storage) { super() }
  async store(key: string) {
    if (env.ARCHIVE_DRIVER === 'bucket') {
      // A crash between the move and the database row leaves only the archived copy. That is success, not an error.
      if ((await this.storage.size('originals', key)) === null && (await this.storage.size('archive', key)) !== null) return
      await this.storage.copy('originals', key, 'archive')
      const [from, to] = await Promise.all([this.storage.size('originals', key), this.storage.size('archive', key)])
      if (from === null || from !== to) throw new Error(`archive copy mismatch for ${key}`)
    }
    await this.storage.remove('originals', [key])
  }
  async removePrefix(prefix: string) { await this.storage.removePrefix('archive', prefix) }
}
