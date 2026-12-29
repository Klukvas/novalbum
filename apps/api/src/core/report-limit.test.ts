import { expect, test } from 'vitest'
import { PER_DAY, PER_HOUR, SAME_PER_HOUR, reportKey, reportLimit } from './report-limit'

const HOUR = 3_600_000
const clock = () => { const c = { t: 1_000, now: () => c.t }; return c }
const event = (line: number, type = 'Error', file = 'dist/guest/guest.controller.js') => ({
  exception: { values: [{ type: 'Error', stacktrace: { frames: [{ filename: '[other]', function: 'x', lineno: 1 }] } },
    { type, stacktrace: { frames: [{ filename: file, function: 'GuestController.join', lineno: line, in_app: true }, { filename: '[other]', function: 'inner', lineno: 9, in_app: false }] } }] },
})
const sent = (limit: ReturnType<typeof reportLimit>, events: object[]) => events.filter((e) => limit(e) !== null).length
const distinct = (n: number, from = 0) => Array.from({ length: n }, (_, i) => event(from + i))

test('repeats of one error stop at the cap and different errors are counted apart', () => {
  const limit = reportLimit(clock().now)
  expect(sent(limit, Array.from({ length: 8 }, () => event(305)))).toBe(SAME_PER_HOUR)
  expect(sent(limit, Array.from({ length: 8 }, () => event(305, 'TypeError')))).toBe(SAME_PER_HOUR)
  expect(sent(limit, Array.from({ length: 8 }, () => event(306)))).toBe(SAME_PER_HOUR)
})

test('the key is the type and the innermost own frame, never the message; tags only without an own frame', () => {
  const a = { ...event(305), message: 'for clx1' }, b = { ...event(305), message: 'for clx2' }
  expect(reportKey(a)).toBe(reportKey(b))
  expect(reportKey(event(305))).toBe('Error|GuestController.join@dist/guest/guest.controller.js:305|')
  const bare = (route: string) => ({ exception: { values: [{ type: 'Error' }] }, tags: { route, method: 'GET' } })
  expect(reportKey(bare('/a'))).not.toBe(reportKey(bare('/b')))
  expect(reportKey(bare('/a'))).toBe('Error||/a||')
})

test('the hourly total holds across errors and resets with the hour', () => {
  const c = clock(), limit = reportLimit(c.now)
  expect(sent(limit, distinct(PER_HOUR + 5))).toBe(PER_HOUR)
  c.t += HOUR - 1
  expect(sent(limit, distinct(1, 100))).toBe(0)
  c.t += 1
  expect(sent(limit, Array.from({ length: 8 }, () => event(1)))).toBe(SAME_PER_HOUR)
})

test('the daily total holds across hourly windows and resets with the day', () => {
  const c = clock(), limit = reportLimit(c.now)
  let total = 0
  for (let h = 0; h < 24; h++) { total += sent(limit, distinct(PER_HOUR, h * 100)); c.t += HOUR }
  expect(total).toBe(PER_DAY)
  expect(sent(limit, distinct(PER_HOUR, 5000))).toBe(PER_HOUR)
})

test('an event the scrubber dropped is not counted', () => {
  const limit = reportLimit(clock().now)
  for (let i = 0; i < 100; i++) expect(limit(null)).toBeNull()
  expect(sent(limit, Array.from({ length: 8 }, () => event(1)))).toBe(SAME_PER_HOUR)
})

test('memory stays bounded and a broken clock never throws', () => {
  const c = clock(), limit = reportLimit(c.now)
  let most = 0
  for (let h = 0; h < 30; h++) { for (const e of distinct(1000, h * 1000)) { limit(e); most = Math.max(most, limit.size()) } c.t += HOUR }
  expect(most).toBe(PER_HOUR)
  const broken = reportLimit(() => { throw new Error('clock') })
  expect(() => broken(event(1))).not.toThrow()
  expect(broken(event(1))).toBeNull()
})
