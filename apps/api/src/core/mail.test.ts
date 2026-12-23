import { afterEach, expect, test, vi } from 'vitest'
import { env } from './env'
import { MailTransport } from './mail'

const letter = { to: 'guest@example.com', subject: 'Фото готові', html: '<p>Фото</p>', text: 'Фото', replyTo: 'studio@example.com', fromName: 'Студія "Верес"\r\n', unsubscribe: 'https://example.com/u/1', idempotencyKey: 'ready:42' }
const answer = (status: number, body: unknown) => { const f = vi.fn(async (_: string, _i: RequestInit) => new Response(JSON.stringify(body), { status })); vi.stubGlobal('fetch', f); return f }
afterEach(() => { vi.unstubAllGlobals(); Object.assign(env, { MAIL_DRIVER: 'smtp', BREVO_API_KEY: undefined }) })

test('a letter goes to Brevo in its format, once', async () => {
  Object.assign(env, { MAIL_DRIVER: 'brevo', BREVO_API_KEY: 'k' })
  const f = answer(201, { messageId: '<1@relay>' }), sent = async () => { await new MailTransport().send(letter); return JSON.parse(f.mock.lastCall![1].body as string) }
  const a = await sent(), b = await sent()
  expect(f.mock.lastCall![0]).toBe('https://api.brevo.com/v3/smtp/email'); expect(f.mock.lastCall![1].headers).toMatchObject({ 'api-key': 'k' })
  expect(a).toMatchObject({ sender: { email: env.MAIL_FROM, name: 'Студія Верес' }, to: [{ email: letter.to, contactPixelTrackingConsent: false }], replyTo: { email: letter.replyTo }, htmlContent: letter.html, textContent: letter.text, headers: { 'List-Unsubscribe': '<https://example.com/u/1>' } })
  expect(a.headers.idempotencyKey).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/); expect(b.headers.idempotencyKey).toBe(a.headers.idempotencyKey)
})

test('a repeat that already went through is not an error, a refusal is', async () => {
  Object.assign(env, { MAIL_DRIVER: 'brevo', BREVO_API_KEY: 'k' })
  answer(400, { code: 'duplicate_parameter', message: 'used' }); await new MailTransport().send(letter)
  answer(401, { code: 'unauthorized', message: 'Key not found' }); await expect(new MailTransport().send(letter)).rejects.toThrow('brevo 401')
})
