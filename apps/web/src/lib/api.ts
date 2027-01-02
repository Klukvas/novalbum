/** REF of @app/shared report.ts: this file stays free of imports, tests load it as it is. */
const REF = /^[2-9A-HJKMNP-Z]{8}$/
export class ApiError extends Error {
  constructor(readonly code: string, readonly status: number, readonly data: Record<string, unknown> = {}) { super(code) }
  /** The number of an unexpected error, as the API logged and reported it. */
  get ref(): string | null { return this.status >= 500 && typeof this.data.ref === 'string' && REF.test(this.data.ref) ? this.data.ref : null }
}
/** Same-origin JSON call. Every failure becomes a code the dictionaries can explain. */
export async function api<T = void>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown, headers: Record<string, string> = {}, signal?: AbortSignal): Promise<T> {
  let res: Response
  try {
    const bin = body instanceof Blob
    res = await fetch(`/api${path}`, { method, signal, headers: { ...(body !== undefined ? { 'content-type': bin ? 'application/octet-stream' : 'application/json' } : {}), ...headers }, body: body === undefined ? undefined : bin ? body : JSON.stringify(body) })
  } catch { throw new ApiError('offline', 0) }
  let data: Record<string, unknown> = {}
  try {
    const text = await res.text()
    if (text) data = JSON.parse(text) as Record<string, unknown>
  } catch {
    if (res.ok) throw new ApiError('offline', 0)
  }
  if (!res.ok) throw new ApiError(typeof data?.error === 'string' ? data.error : res.status >= 500 ? 'server_error' : 'bad_request', res.status, data)
  return data as T
}
export const errorCode = (e: unknown) => (e instanceof ApiError ? e.code : 'server_error')
export const errorRef = (e: unknown) => (e instanceof ApiError ? e.ref : null)
