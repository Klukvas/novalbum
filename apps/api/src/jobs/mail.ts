import { Injectable } from '@nestjs/common'
import { brand as product } from '@app/config'
import { Db } from '../core/db'
import { env } from '../core/env'
import { MailTransport } from '../core/mail'
import type { MailJob } from '../notify/notifier'
import { renderMail } from '../notify/templates'

@Injectable()
export class MailProcessor {
  constructor(private readonly db: Db, private readonly transport: MailTransport) {}
  async run(job: MailJob, id: string) {
    // Checked again right before sending: someone may have unsubscribed while the letter waited.
    if (job.unsubToken && !(await this.db.subscriber.count({ where: { unsubToken: job.unsubToken, unsubscribed: false } }))) return
    const studio = job.photographerId ? await this.db.brand.findUnique({ where: { photographerId: job.photographerId } }) : null
    const unsubscribe = job.unsubToken ? `${env.APP_URL}/unsubscribe/${job.unsubToken}` : undefined
    const look = studio ? { name: studio.studioName, accent: studio.accent } : { name: product.name }
    const m = renderMail(job.kind, job.locale, job.data, look, { unsubscribe })
    await this.transport.send({ to: job.to, ...m, fromName: look.name, replyTo: job.replyTo, unsubscribe: job.unsubToken ? `${env.APP_URL}/api/unsubscribe/${job.unsubToken}` : undefined, idempotencyKey: id })
  }
}
