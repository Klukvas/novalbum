import { HttpException } from '@nestjs/common'
import type { ZodType } from 'zod'

/** Error with a stable code. The web app maps codes to translated advice. */
export class AppError extends HttpException {
  constructor(status: number, readonly code: string, readonly details?: Record<string, unknown>) { super({ error: code, ...details }, status) }
}
export const notFound = () => new AppError(404, 'not_found')
export const forbidden = (code = 'forbidden') => new AppError(403, code)
export const badRequest = (code: string, details?: Record<string, unknown>) => new AppError(400, code, details)

export function parse<T>(schema: ZodType<T>, value: unknown): T {
  const r = schema.safeParse(value)
  if (!r.success) throw badRequest('invalid_input', { fields: [...new Set(r.error.issues.map((i) => i.path.join('.')))] })
  return r.data
}
export const uuid = (v: string) => { if (!/^[0-9a-f-]{36}$/i.test(v)) throw notFound(); return v }
