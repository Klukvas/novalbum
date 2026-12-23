import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { env } from './env'

export const randomToken = (bytes = 24) => randomBytes(bytes).toString('base64url')
export const hash = (value: string) => createHash('sha256').update(value).digest('hex')
export const sign = (value: string) => createHmac('sha256', env.APP_SECRET).update(value).digest('base64url').slice(0, 22)
export const safeEqual = (a: string, b: string) => {
  const x = Buffer.from(a), y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}
/** Random value plus HMAC, so forged cookies are rejected without a database query. */
export const issueSigned = () => { const v = randomToken(24); return `${v}.${sign(v)}` }
export const verifySigned = (token: string | undefined) => {
  const [v, s] = (token ?? '').split('.')
  return v && s && safeEqual(sign(v), s) ? token! : null
}
