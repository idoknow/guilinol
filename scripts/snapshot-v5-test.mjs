import assert from 'node:assert/strict'
import test from 'node:test'

import {decodeSnapshot, encodeSnapshot} from '../lib/snapshot-v5.mjs'

function player(overrides = {}) {
  return {id: 'p1', x: 1, y: 2, z: 3, yaw: 0.5, v: 4, grounded: true, mode: 'foot', ...overrides}
}

function snapshot(overrides = {}) {
  return {tick: 10, ackSeq: 9, base: 8, full: false, players: [player()], ...overrides}
}

test('snapshot v5 round-trips an authoritative full snapshot', () => {
  const snapshot = {
    tick: 120,
    ackSeq: 65535,
    base: 119,
    full: true,
    players: [{id: '玩家-1', x: 110.25, y: 152.5, z: -63.75, yaw: 1.5, v: 2.25, grounded: true, mode: 'foot'}],
  }

  const bytes = encodeSnapshot(snapshot)
  assert.ok(bytes instanceof Uint8Array)
  assert.equal(bytes.constructor, Uint8Array)
  assert.deepEqual(decodeSnapshot(bytes), snapshot)
})

test('decoder validates the fixed header and respects sliced array-buffer views', () => {
  const bytes = encodeSnapshot(snapshot({players: [], ackSeq: 65535, full: false}))
  assert.equal(bytes.length, 24)
  assert.deepEqual([...bytes.subarray(0, 4)], [0x53, 5, 0, 0])
  assert.equal(new DataView(bytes.buffer).getUint16(4, true), 65535)
  assert.equal(new DataView(bytes.buffer).getUint16(6, true), 0)
  assert.equal(new DataView(bytes.buffer).getFloat64(8, true), 10)
  assert.equal(new DataView(bytes.buffer).getFloat64(16, true), 8)
  assert.ok(![0x49, 0x51, 0x54].includes(bytes[0]))

  const padded = new Uint8Array(bytes.length + 12)
  padded.set(bytes, 7)
  assert.deepEqual(decodeSnapshot(padded.subarray(7, -5)), snapshot({players: [], ackSeq: 65535}))
  assert.deepEqual(decodeSnapshot(bytes.buffer), snapshot({players: [], ackSeq: 65535}))

  for (const [offset, value] of [
    [0, 0x51],
    [1, 4],
    [2, 4],
    [3, 1],
  ]) {
    const invalid = bytes.slice()
    invalid[offset] = value
    assert.throws(() => decodeSnapshot(invalid), undefined, `header offset ${offset}`)
  }
})

test('encoder enforces safe non-negative versions and the complete ackSeq domain', () => {
  for (const ackSeq of [-1, 0, 65535]) {
    assert.equal(decodeSnapshot(encodeSnapshot(snapshot({ackSeq}))).ackSeq, ackSeq)
  }
  for (const ackSeq of [-2, 65536, -1.5, 1.5, NaN, Infinity, -Infinity, '1', null, undefined]) {
    assert.throws(() => encodeSnapshot(snapshot({ackSeq})), undefined, `ackSeq ${ackSeq}`)
  }
  for (const field of ['tick', 'base']) {
    for (const value of [0, Number.MAX_SAFE_INTEGER]) {
      assert.equal(decodeSnapshot(encodeSnapshot(snapshot({[field]: value})))[field], value)
    }
    for (const value of [-1, 1.5, Number.MAX_SAFE_INTEGER + 1, NaN, Infinity, -Infinity, '1', null, undefined]) {
      assert.throws(() => encodeSnapshot(snapshot({[field]: value})), undefined, `${field} ${value}`)
    }
  }
  for (const full of [0, 1, 'true', null, undefined]) {
    assert.throws(() => encodeSnapshot(snapshot({full})), undefined, `full ${full}`)
  }
})

test('encoder rejects non-finite player state and unsupported enum values', () => {
  for (const field of ['x', 'y', 'z', 'yaw', 'v']) {
    for (const value of [NaN, Infinity, -Infinity, '1', null, undefined]) {
      assert.throws(
        () => encodeSnapshot(snapshot({players: [player({[field]: value})]})),
        undefined,
        `${field} ${value}`,
      )
    }
  }
  assert.equal(
    decodeSnapshot(encodeSnapshot(snapshot({players: [player({grounded: false})]}))).players[0].grounded,
    false,
  )
  for (const grounded of [0, 1, 'true', null, undefined]) {
    assert.throws(() => encodeSnapshot(snapshot({players: [player({grounded})]})), undefined, `grounded ${grounded}`)
  }
  for (const mode of ['bike', 'car', 0, null, undefined]) {
    assert.throws(() => encodeSnapshot(snapshot({players: [player({mode})]})), undefined, `mode ${mode}`)
  }
  assert.throws(() => encodeSnapshot(snapshot({players: [player(), player()]})), /duplicate/)
})

test('encoder bounds ids, player arrays, and total frame size', () => {
  const maxPlayers = Array.from({length: 256}, (_, index) => player({id: `p${index}`}))
  assert.equal(decodeSnapshot(encodeSnapshot(snapshot({players: maxPlayers}))).players.length, 256)
  assert.throws(() => encodeSnapshot(snapshot({players: [...maxPlayers, player({id: 'overflow'})]})), /player count/)
  for (const players of [null, {}, 'not-an-array', new Array(257)]) {
    assert.throws(() => encodeSnapshot(snapshot({players})))
  }

  for (const id of ['x'.repeat(64), '😀'.repeat(16)]) {
    assert.equal(decodeSnapshot(encodeSnapshot(snapshot({players: [player({id})]}))).players[0].id, id)
  }
  for (const id of ['', 'x'.repeat(65), '😀'.repeat(17), '\ud800', 123, null, undefined]) {
    assert.throws(() => encodeSnapshot(snapshot({players: [player({id})]})), undefined, `id ${id}`)
  }

  const oversized = Array.from({length: 200}, (_, index) =>
    player({id: `${String(index).padStart(3, '0')}${'x'.repeat(61)}`}),
  )
  assert.throws(() => encodeSnapshot(snapshot({players: oversized})), /frame length/)
})

test('decoder rejects every truncation, trailing bytes, and oversized frames', () => {
  const bytes = encodeSnapshot(
    snapshot({
      ackSeq: -1,
      full: true,
      players: [player({id: 'a'}), player({id: 'b', grounded: false})],
    }),
  )
  for (let length = 0; length < bytes.length; length++) {
    assert.throws(() => decodeSnapshot(bytes.slice(0, length)), undefined, `truncated at ${length}`)
  }
  for (const trailing of [0, 0xff]) {
    const extended = new Uint8Array(bytes.length + 1)
    extended.set(bytes)
    extended[extended.length - 1] = trailing
    assert.throws(() => decodeSnapshot(extended), /trailing/)
  }
  assert.throws(() => decodeSnapshot(new Uint8Array(16385)), /frame length/)
})

test('decoder rejects invalid tick and baseline values', () => {
  const bytes = encodeSnapshot(snapshot({players: []}))
  for (const offset of [8, 16]) {
    for (const value of [-1, 1.5, Number.MAX_SAFE_INTEGER + 1, NaN, Infinity, -Infinity]) {
      const invalid = bytes.slice()
      new DataView(invalid.buffer).setFloat64(offset, value, true)
      assert.throws(() => decodeSnapshot(invalid), undefined, `offset ${offset}, value ${value}`)
    }
  }
  const nonCanonicalNoAck = bytes.slice()
  nonCanonicalNoAck[2] |= 2
  assert.throws(() => decodeSnapshot(nonCanonicalNoAck), /noAck/)
  for (const input of [null, undefined, 42, 'bytes', {}]) {
    assert.throws(() => decodeSnapshot(input))
  }
})

test('decoder rejects malformed rows, duplicate ids, and unknown modes', () => {
  const bytes = encodeSnapshot(snapshot({players: [player()]}))
  for (const offset of [27, 35, 43, 51, 59]) {
    for (const value of [NaN, Infinity, -Infinity]) {
      const invalid = bytes.slice()
      new DataView(invalid.buffer).setFloat64(offset, value, true)
      assert.throws(() => decodeSnapshot(invalid), undefined, `float offset ${offset}`)
    }
  }
  for (const [offset, value, pattern] of [
    [24, 0, /id length/],
    [67, 2, /grounded/],
    [68, 2, /mode/],
  ]) {
    const invalid = bytes.slice()
    invalid[offset] = value
    assert.throws(() => decodeSnapshot(invalid), pattern)
  }
  const invalidUtf8 = bytes.slice()
  invalidUtf8[25] = 0xff
  assert.throws(() => decodeSnapshot(invalidUtf8), /UTF-8|encoded data/)

  const duplicates = encodeSnapshot(snapshot({players: [player({id: 'aa'}), player({id: 'bb'})]}))
  duplicates[70] = 'a'.charCodeAt(0)
  duplicates[71] = 'a'.charCodeAt(0)
  assert.throws(() => decodeSnapshot(duplicates), /duplicate/)

  const longId = encodeSnapshot(snapshot({players: [player({id: 'x'.repeat(64)})]}))
  const oversizedId = new Uint8Array(longId.length + 1)
  oversizedId.set(longId.subarray(0, 25))
  oversizedId[24] = 65
  oversizedId.set(longId.subarray(25, 89), 25)
  oversizedId[89] = 'x'.charCodeAt(0)
  oversizedId.set(longId.subarray(89), 90)
  assert.throws(() => decodeSnapshot(oversizedId), /id length/)

  const excessiveCount = encodeSnapshot(snapshot({players: []}))
  new DataView(excessiveCount.buffer).setUint16(6, 257, true)
  assert.throws(() => decodeSnapshot(excessiveCount), /player count/)
})

test('snapshot v5 explicitly encodes removals, including an empty removal extension', () => {
  const value = snapshot({full: false, players: [player()], removed: ['old-a', 'old-b']})
  const bytes = encodeSnapshot(value)
  assert.equal(bytes[2] & 4, 4)
  assert.equal(new DataView(bytes.buffer).getUint16(24 + 2 + 43, true), 2)
  const decoded = decodeSnapshot(bytes)
  assert.deepEqual(decoded.removed, ['old-a', 'old-b'])
  assert.deepEqual(decoded.players.map(row => row.id), ['p1'])
  assert.equal(decoded.players.some(row => row.id === 'old-a'), false)

  const empty = encodeSnapshot(snapshot({full: true, players: [], removed: []}))
  assert.deepEqual(decodeSnapshot(empty).removed, [])
  for (const removed of [['same', 'same'], ['p1'], [123], ['x'.repeat(65)]]) {
    assert.throws(() => encodeSnapshot(snapshot({removed})), undefined, `removed ${removed}`)
  }
  const truncated = encodeSnapshot(snapshot({players: []}))
  truncated[2] |= 4
  assert.throws(() => decodeSnapshot(truncated), /truncated/)
})
