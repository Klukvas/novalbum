export class ApiError extends Error {
  constructor(readonly code: string, readonly status: number, readonly data: Record<string, unknown> = {}) { super(code) }
}
/** Same-origin JSON call. Every failure becomes a code the dictionaries can explain. */
export async function api<T = void>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
  let res: Response
  try {
    const bin = body instanceof Blob
    res = await fetch(`/api${path}`, { method, headers: { ...(body !== undefined ? { 'content-type': bin ? 'application/octet-stream' : 'application/json' } : {}), ...headers }, body: body === undefined ? undefined : bin ? body : JSON.stringify(body) })
  } catch { throw new ApiError('offline', 0) }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>
  if (!res.ok) throw new ApiError(typeof data.error === 'string' ? data.error : res.status >= 500 ? 'server_error' : 'bad_request', res.status, data)
  return data as T
}
export const errorCode = (e: unknown) => (e instanceof ApiError ? e.code : 'server_error')
