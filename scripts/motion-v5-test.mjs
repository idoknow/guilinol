import assert from 'node:assert/strict'
import test from 'node:test'

import {decodeMotion, encodeMotion} from '../lib/motion-v5.mjs'

const row = (id, x, overrides = {}) => ({id, x, y: 1, z: -x, yaw: 0.5, v: 2, ...overrides})

test('motion frame round-trips rows and tick', () => {
  const frame = encodeMotion({tick: 42, rows: [row('a', 1), row('b', 2)]})
  const decoded = decodeMotion(frame)
  assert.equal(decoded.tick, 42)
  assert.equal(decoded.keyframe, false)
  assert.deepEqual(decoded.rows.map(entry => entry.id), ['a', 'b'])
  assert.equal(decoded.rows[0].x, 1)
  assert.equal(decoded.rows[1].z, -2)
})

test('keyframe flag survives the wire', () => {
  const decoded = decodeMotion(encodeMotion({tick: 1, rows: [row('a', 0)], keyframe: true}))
  assert.equal(decoded.keyframe, true)
})

test('decoder rejects bad magic, truncation, duplicates and trailing bytes', () => {
  const frame = encodeMotion({tick: 1, rows: [row('a', 0)]})
  const badMagic = frame.slice(); badMagic[0] = 0x53
  assert.throws(() => decodeMotion(badMagic), /magic/)
  const truncated = frame.slice(0, frame.length - 3)
  assert.throws(() => decodeMotion(truncated), /truncated|length/)
  const duplicate = encodeMotion({tick: 1, rows: [row('a', 0), row('a', 1)]})
  assert.throws(() => decodeMotion(duplicate), /duplicate/)
  const trailing = new Uint8Array(frame.length + 1)
  trailing.set(frame)
  assert.throws(() => decodeMotion(trailing), /trailing/)
})

test('encoder rejects non-finite positions and oversized ids', () => {
  assert.throws(() => encodeMotion({tick: 1, rows: [row('a', NaN)]}), /motion row/)
  assert.throws(() => encodeMotion({tick: 1, rows: [row('x'.repeat(65), 0)]}), /id length/)
  assert.throws(() => encodeMotion({tick: -1, rows: []}), /tick/)
})
