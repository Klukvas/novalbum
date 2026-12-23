import { Injectable } from '@nestjs/common'
import type { Locale, NotifyPrefs } from '@app/shared'
import { Queues } from '../core/queues'
import type { MailKind, MailData } from './templates'

export interface MailJob { kind: MailKind; to: string; locale: Locale; photographerId?: string; albumId?: string; data: MailData; unsubToken?: string; replyTo?: string }

/** Everything goes through the queue; `key` makes a repeated trigger send one letter. */
@Injectable()
export class Notifier {
  constructor(private readonly queues: Queues) {}
  send(job: MailJob, key: string) { return this.queues.all.mail.add(job.kind, job, { jobId: `mail-${key.replace(/:/g, '_')}`, attempts: 8, removeOnComplete: { age: 86400 } }) }
}
export const wants = (prefs: unknown, key: keyof NotifyPrefs) => (prefs as NotifyPrefs | null)?.[key] !== false
