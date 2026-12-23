import { plans } from '@app/config'
import { Db } from './core/db'

async function main() {
  const db = new Db()
  for (const { id, ...p } of plans) { const data = { ...p, bytes: BigInt(p.bytes), active: true }; await db.plan.upsert({ where: { id }, create: { id, ...data }, update: data }) }
  // A plan removed from the config stays for its subscribers but is no longer offered.
  await db.plan.updateMany({ where: { id: { notIn: plans.map((p) => p.id) } }, data: { active: false } })
  await db.$disconnect()
  console.log(`plans: ${plans.map((p) => p.id).join(', ')}`)
}
void main()
