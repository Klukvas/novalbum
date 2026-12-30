import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { FACE_CONSENT_VERSION } from './constants'

test('each version identifies the consent copy in all languages', () => {
  const lines = readFileSync(join(__dirname, '../../../apps/web/messages/dictionary.tsv'), 'utf8').split(/\r?\n/)
  const copy = lines.filter((line) => /^guest\.(consent|hide|facesNotice|under16)/.test(line)).join('\n')
  const versions: Record<string, string> = { '2': 'ed436abd2e69c37201fbff96abae61eec9f4bc62c422782e142b11dac70ed23f' }
  assert.equal(createHash('sha256').update(copy).digest('hex'), versions[FACE_CONSENT_VERSION])
})
