import { execFileSync } from 'node:child_process'
import Redis from 'ioredis'
import { Client } from 'pg'

/** Fresh database and Redis per run. Needs `pnpm infra` and the face service on :8100. */
export default async function setup() {
  const slot = Number(process.env.TEST_SLOT ?? 0), db = `app_test${slot || ''}`
  const pg = new Client({ connectionString: 'postgresql://app:app@127.0.0.1:5433/app' })
  await pg.connect()
  await pg.query(`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`)
  await pg.query(`CREATE DATABASE ${db}`)
  await pg.end()
  const redis = new Redis(`redis://127.0.0.1:6380/${slot + 1}`)
  await redis.flushdb()
  await redis.quit()
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], { env: { ...process.env, DATABASE_URL: `postgresql://app:app@127.0.0.1:5433/${db}` }, stdio: 'pipe' })
}
