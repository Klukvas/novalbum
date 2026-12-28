import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { State } from './uploader.ts'
import { RETRYABLE, SHOWN, shown, summarize } from './upload-failures.ts'

const e = (id: string, state: State, error: string | null = null) => ({ id, state, error })

test('the list of retryable codes is the one the progress screen had inline', () => {
  assert.deepEqual(RETRYABLE, ['interrupted', 'offline', 'server_error', 'upload_restart', 'size_mismatch', 'rate_limited', 'unreadable', 'hash_failed'])
})

test('counts failed files and leaves out the ones a retry cannot fix', () => {
  const { failed, retryable } = summarize([
    e('a', 'done'), e('b', 'duplicate'), e('c', 'sending'),
    e('d', 'failed', 'unreadable'), e('e', 'failed', 'offline'),
    e('f', 'failed', 'unsupported_type'), e('g', 'failed', 'photo_too_large'), e('h', 'failed', 'guest_limit'),
  ])
  assert.deepEqual(failed.map((x) => x.id), ['d', 'e', 'f', 'g', 'h'])
  assert.deepEqual(retryable.map((x) => x.id), ['d', 'e'])
})

test('nothing failed', () => {
  assert.deepEqual(summarize([e('a', 'done')]), { failed: [], retryable: [] })
})

test('five are shown until the guest asks for all', () => {
  const list = Array.from({ length: 9 }, (_, i) => i)
  assert.equal(SHOWN, 5)
  assert.deepEqual(shown(list, false), [0, 1, 2, 3, 4])
  assert.deepEqual(shown(list, true), list)
  assert.deepEqual(shown([1, 2], false), [1, 2])
})
