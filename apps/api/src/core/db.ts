import { Injectable, OnModuleDestroy } from '@nestjs/common'
import { PrismaPg } from '@prisma/adapter-pg'
import { Prisma, PrismaClient } from '@prisma/client'
import { env } from './env'

@Injectable()
export class Db extends PrismaClient implements OnModuleDestroy {
  constructor() { super({ adapter: new PrismaPg({ connectionString: env.DATABASE_URL, max: 15 }), transactionOptions: { timeout: 15_000, maxWait: 10_000 } }) }
  async onModuleDestroy() { await this.$disconnect() }
}
export type Tx = Prisma.TransactionClient
export const isUnique = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002'
