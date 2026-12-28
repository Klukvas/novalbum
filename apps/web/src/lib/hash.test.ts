import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import { hashFile } from './hash.ts'

function clock(t: TestContext) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] })
  t.mock.method(performance, 'now', () => Date.now())
  const doc = Object.assign(new EventTarget(), { hidden: false })
  Object.defineProperty(globalThis, 'document', { value: doc, configurable: true })
  t.after(() => Reflect.deleteProperty(globalThis, 'document'))
  return (hidden: boolean) => { doc.hidden = hidden; doc.dispatchEvent(new Event('visibilitychange')) }
}
const turn = () => new Promise<void>((resolve) => setImmediate(resolve))
const digest = (data: Uint8Array) => createHash('sha256').update(data).digest('hex')

test('SHA-256 vectors, update and read boundaries agree with the server', async (t) => {
  clock(t)
  assert.equal(await hashFile(new Blob()), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
  assert.equal(await hashFile(new Blob(['abc'])), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  for (const n of [55, 56, 63, 64, 65, 16383, 16384, 16385, 65535, 65536, 65537, 131073, 4194303, 4194304, 4194305]) {
    const data = Uint8Array.from({ length: n }, (_, i) => (i * 13 + (i >> 10)) % 251)
    assert.equal(await hashFile(new Blob([data])), digest(data), String(n))
  }
})

test('a stuck read consumes only visible time and releases the FIFO lane at 60s', async (t) => {
  const hide = clock(t), stuck = new Blob(['x']), order: number[] = []
  t.mock.method(stuck, 'slice', () => ({ arrayBuffer: () => new Promise(() => {}) }))
  const first = assert.rejects(hashFile(stuck), /hash_failed/)
  const rest = [1, 2].map((n) => {
    const file = new Blob([String(n)])
    t.mock.method(file, 'slice', () => { order.push(n); return new Blob([String(n)]) })
    return hashFile(file)
  })
  await turn()
  t.mock.timers.tick(40_000); hide(true); t.mock.timers.tick(600_000); hide(false)
  t.mock.timers.tick(19_999); await turn()
  assert.deepEqual(order, [])
  t.mock.timers.tick(1)
  await Promise.all([first, ...rest])
  assert.deepEqual(order, [1, 2])
})

test('reading at 16 KiB/s has no total deadline', async (t) => {
  clock(t)
  const data = new Uint8Array(1 << 20), file = new Blob([data])
  let reads = 0
  t.mock.method(file, 'slice', (start: number, end: number) => ({
    arrayBuffer: async () => {
      reads++
      t.mock.timers.tick((end - start) / 16384 * 1000)
      return data.slice(start, end).buffer
    },
  }))
  assert.equal(await hashFile(file), digest(data))
  assert.equal(reads, 16)
  assert.equal(Date.now(), 64_000)
})

test('hidden hashing yields to tasks even with all timers frozen', async (t) => {
  clock(t)(true)
  let work = 0, turns = 0
  t.mock.method(performance, 'now', () => ++work)
  const channel = new MessageChannel()
  channel.port1.onmessage = () => { turns++; channel.port2.postMessage(null) }
  t.after(() => { channel.port1.close(); channel.port2.close() })
  channel.port2.postMessage(null)
  const data = new Uint8Array(1 << 20)
  assert.equal(await hashFile(new Blob([data])), digest(data))
  assert.ok(turns > 0)
})

test('a missing yield message releases the lane, a late message is harmless', async (t) => {
  clock(t)
  const channel = new MessageChannel()
  t.after(() => { channel.port1.close(); channel.port2.close() })
  t.mock.method(globalThis, 'MessageChannel', function () { return channel })
  t.mock.method(channel.port2, 'postMessage', () => {})
  const slow = new Blob(['a'])
  t.mock.method(slow, 'slice', () => { t.mock.timers.tick(5); return new Blob(['a']) })
  let outcome = ''
  void hashFile(slow).catch((e) => { outcome = e.message })
  const next = hashFile(new Blob())
  await turn(); t.mock.timers.tick(60_000); await turn()
  assert.equal(outcome, 'hash_failed')
  channel.port1.onmessage?.(new MessageEvent('message'))
  assert.equal(await next, digest(new Uint8Array()))
})

test('small files share the four-millisecond yield budget across the lane', async (t) => {
  clock(t)
  let work = 0, last = 0, longest = 0
  t.mock.method(performance, 'now', () => work)
  const tiny = new Blob(['x'])
  t.mock.method(tiny, 'slice', () => {
    work++
    longest = Math.max(longest, work - last)
    return new Blob(['x'])
  })
  const post = MessagePort.prototype.postMessage
  t.mock.method(MessagePort.prototype, 'postMessage', function (this: MessagePort) {
    last = work
    post.call(this, null, {})
  })
  await Promise.all(Array.from({ length: 1500 }, () => hashFile(tiny)))
  assert.ok(longest <= 4, `uninterrupted work: ${longest} ms`)
})
