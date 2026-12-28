import { plans } from '@app/config'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '@prisma/client'

async function main() {
  const connectionString = process.env.DATABASE_URL || 'postgresql://app:app@127.0.0.1:5433/app'
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString }) })
  try {
    for (const { id, ...p } of plans) { const data = { ...p, bytes: BigInt(p.bytes), active: true }; await db.plan.upsert({ where: { id }, create: { id, ...data }, update: data }) }
    // A plan removed from the config stays for its subscribers but is no longer offered.
    await db.plan.updateMany({ where: { id: { notIn: plans.map((p) => p.id) } }, data: { active: false } })
  } finally { await db.$disconnect() }
  console.log(`plans: ${plans.map((p) => p.id).join(', ')}`)
}
void main()
