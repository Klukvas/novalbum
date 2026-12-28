import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { _SHA256 } from '@noble/hashes/sha2.js'
import ts from 'typescript'

// Node 22.12 can strip types in hash.ts and store.ts, but Uploader and ApiError
// use constructor parameter properties. Compile just those two modules in memory.
function moduleUrl(file: string): string {
  const source = readFileSync(new URL(file, import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } })
  const js = outputText.replace(/from ['"](\.\/\w+)['"]/g, (_, id) =>
    `from "${id === './api' ? moduleUrl('./api.ts') : import.meta.resolve(id + '.ts')}"`)
  return `data:text/javascript;base64,${Buffer.from(js).toString('base64')}`
}
const { Uploader }: typeof import('./uploader.ts') = await import(moduleUrl('./uploader.ts'))

const turn = () => new Promise<void>((resolve) => setImmediate(resolve))
for (const failure of ['stuck', 'read', 'hash']) {
  test(`${failure}: fail once, upload the next file and rehash on manual retry`, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    t.mock.method(performance, 'now', () => 0)
    const sent: string[] = []
    class Xhr {
      status = 200
      upload = {}
      onload!: () => void
      open() {}
      setRequestHeader() {}
      send(file: File) { sent.push(file.name); this.onload() }
    }
    Object.assign(globalThis, { window: Object.assign(new EventTarget(), { setTimeout }), XMLHttpRequest: Xhr })
    Object.assign(navigator, { onLine: true })
    t.after(() => {
      Reflect.deleteProperty(globalThis, 'window')
      Reflect.deleteProperty(globalThis, 'XMLHttpRequest')
      Reflect.deleteProperty(navigator, 'onLine')
    })
    t.mock.method(globalThis, 'fetch', async () => Response.json([{ action: 'put', photoId: 'id', url: '/put', headers: {} }]))
    const first = new File(['a'], 'first.jpg'), next = new File(['b'], 'next.jpg')
    const reads = t.mock.method(first, 'slice')
    if (failure === 'hash') t.mock.method(_SHA256.prototype, 'update', () => { throw new Error('hash') }, { times: 1 })
    else reads.mock.mockImplementationOnce(() => Object.assign(new Blob(), {
      arrayBuffer: () => failure === 'stuck' ? new Promise<ArrayBuffer>(() => {}) : Promise.reject(new Error('read')),
    }))

    const up = new Uploader('/album', { parallel: 1, persist: false })
    up.add([first, next])
    await turn()
    if (failure === 'stuck') { t.mock.timers.tick(60_000); await turn() }
    t.mock.timers.tick(120)
    const entry = up.snapshot().entries[0]!
    assert.equal(entry.error, failure === 'read' ? 'unreadable' : 'hash_failed')
    assert.equal(entry.tries, 0)
    assert.equal(up.snapshot().failed, 1)
    assert.deepEqual(sent, ['next.jpg'])
    up.retry(entry.id)
    await turn()
    t.mock.timers.tick(120)
    assert.equal(reads.mock.callCount(), 2)
    assert.deepEqual(sent, ['next.jpg', 'first.jpg'])
    assert.equal(up.snapshot().done, 2)
  })
}
