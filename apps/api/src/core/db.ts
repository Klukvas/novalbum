import { Injectable, OnModuleDestroy } from '@nestjs/common'
import { PrismaPg } from '@prisma/adapter-pg'
import { Prisma, PrismaClient } from '@prisma/client'
import { env } from './env'
import { log } from './log'

/** A query slower than this writes one warning with its name and time, never its text, values or results. */
export const SLOW_QUERY_MS = 500
/** At most one line per name in this window; the next one says how many were left out. */
export const SLOW_QUERY_WINDOW_MS = 10_000

/** Names are `Model.operation` or `raw`, a small fixed set, so the map stays small. */
export const slowQueries = (write: (fields: { query: string; ms: number; skipped?: number }) => void, now: () => number = () => performance.now()) => {
  const last = new Map<string, { at: number; skipped: number }>()
  return (name: string, ms: number) => {
    if (ms < SLOW_QUERY_MS) return
    const t = now(), seen = last.get(name)
    if (seen && t - seen.at < SLOW_QUERY_WINDOW_MS) { seen.skipped++; return }
    write({ query: name, ms: Math.round(ms), ...(seen?.skipped ? { skipped: seen.skipped } : {}) })
    last.set(name, { at: t, skipped: 0 })
  }
}
const slow = slowQueries((fields) => log.warn(fields, 'slow query'))

@Injectable()
export class Db extends PrismaClient implements OnModuleDestroy {
  constructor() {
    super({ adapter: new PrismaPg({ connectionString: env.DATABASE_URL, max: 15 }), transactionOptions: { timeout: 15_000, maxWait: 10_000 } })
    // A query extension adds only the timing: it changes no types, and interactive transactions carry it.
    return this.$extends({
      query: {
        async $allOperations({ model, operation, args, query }) {
          const start = performance.now()
          try { return await query(args) } finally { slow(model ? `${model}.${operation}` : 'raw', performance.now() - start) }
        },
      },
    }) as unknown as this
  }
  async onModuleDestroy() { await this.$disconnect() }
}
export type Tx = Prisma.TransactionClient
export const isUnique = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002'
