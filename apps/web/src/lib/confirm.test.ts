import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CONFIRM_DELAY, confirmStep } from './confirm.ts'

test('the first press arms, presses inside the delay wait, a later one fires', () => {
  assert.equal(CONFIRM_DELAY, 700)
  assert.equal(confirmStep(null, 5000), 'arm')
  assert.equal(confirmStep(5000, 5000), 'wait')
  assert.equal(confirmStep(5000, 5699), 'wait')
  assert.equal(confirmStep(5000, 5700), 'fire')
  assert.equal(confirmStep(5000, 9000), 'fire')
})

test('after firing the button arms again', () => {
  let armedAt: number | null = null
  const press = (now: number) => { const step = confirmStep(armedAt, now); armedAt = step === 'fire' ? null : now; return step }
  assert.deepEqual([press(0), press(100), press(900), press(1000), press(1100)], ['arm', 'wait', 'fire', 'arm', 'wait'])
})
