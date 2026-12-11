import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import test from 'node:test'
import {
  INPUT_MAGIC, INPUT_VERSION, INPUT_BYTES, VEHICLE_INPUT_BYTES,
  InputV5Error, acceptInputSequence, createInputSequenceWindow,
  decodeInput, encodeInput, uint16SeqDelta,
} from '../lib/input-v5.mjs'

const ordinary = {seq: 0x1234, ax: 0, az: 0, yaw: 0, buttons: 0xabcd}
const errorCode = code => error => error instanceof InputV5Error && error.code === code

test('ordinary input has an exact 12-byte layout and round-trips', () => {
  const bytes = encodeInput(ordinary)
  assert.equal(INPUT_MAGIC, 0x49)
  assert.equal(INPUT_VERSION, 5)
  assert.equal(INPUT_BYTES, 12)
  assert.deepEqual(bytes, new Uint8Array([0x49, 5, 0x34, 0x12, 0, 0, 0, 0, 0, 0x80, 0xcd, 0xab]))
  assert.deepEqual(decodeInput(bytes), ordinary)
  assert.equal(Object.hasOwn(decodeInput(bytes), 'vehicle'), false)
  assert.notEqual(encodeInput(ordinary), encodeInput(ordinary))
})

test('vehicle input has an exact 19-byte extension and round-trips', () => {
  const frame = {
    seq: 65535, ax: -1, az: 1, yaw: -Math.PI, buttons: 65535,
    vehicle: {steer: -0.5, throttle: 1, brake: 0.25, flags: 0x1234},
  }
  const bytes = encodeInput(frame)
  assert.equal(bytes.length, VEHICLE_INPUT_BYTES)
  assert.equal(bytes.length, 19)
  assert.equal(bytes[4], 1)
  assert.equal(bytes[12], 1)
  const decoded = decodeInput(bytes)
  assert.equal(decoded.seq, 65535)
  assert.equal(decoded.ax, -1)
  assert.equal(decoded.az, 1)
  assert.equal(decoded.buttons, 65535)
  assert.ok(Math.abs(decoded.vehicle.steer + 0.5) < 0.00004)
  assert.equal(decoded.vehicle.throttle, 1)
  assert.ok(Math.abs(decoded.vehicle.brake - 0.25) < 0.002)
  assert.equal(decoded.vehicle.flags, 0x1234)
  assert.throws(() => decodeInput(bytes.slice(0, 12)), errorCode('truncated'))
})

test('quantization preserves endpoints, yaw wrapping and view offsets', () => {
  for (const ax of [-1, -0.5, 0, 0.5, 1]) {
    for (const az of [-1, 0, 1]) {
      const frame = {...ordinary, ax, az, yaw: Math.PI}
      const decoded = decodeInput(encodeInput(frame))
      assert.ok(Math.abs(decoded.ax - ax) <= 1 / 2047)
      assert.ok(Math.abs(decoded.az - az) <= 1 / 2047)
      assert.ok(Math.abs(decoded.yaw + Math.PI) < 0.0001)
    }
  }
  const input = encodeInput(ordinary)
  const padded = new Uint8Array(input.length + 11)
  padded.set(input, 7)
  assert.deepEqual(decodeInput(padded.subarray(7, 7 + input.length)), ordinary)
  assert.deepEqual(decodeInput(padded.buffer.slice(7, 7 + input.length)), ordinary)
})

test('encode rejects invalid numbers and attempts to smuggle world state', () => {
  for (const value of [NaN, Infinity, -Infinity, '1', 1.2, -1.2, null]) {
    assert.throws(() => encodeInput({...ordinary, ax: value}), errorCode('range'))
  }
  for (const value of [NaN, Infinity, -Infinity, '1', null]) {
    assert.throws(() => encodeInput({...ordinary, yaw: value}), errorCode('range'))
  }
  for (const yaw of [-Math.PI * 3, -1.2, 1.2, Math.PI * 3]) {
    const decoded = decodeInput(encodeInput({...ordinary, yaw}))
    assert.ok(decoded.yaw >= -Math.PI && decoded.yaw < Math.PI)
  }
  for (const seq of [-1, 65536, 1.5, NaN, '4']) {
    assert.throws(() => encodeInput({...ordinary, seq}), errorCode('range'))
  }
  for (const key of ['x', 'y', 'z', 'position', 'pos', 'v', 'velocity', 'timestamp']) {
    assert.throws(() => encodeInput({...ordinary, [key]: 1}), errorCode('type'))
  }
  for (const value of [null, undefined, [], 'frame']) {
    assert.throws(() => encodeInput(value), errorCode('type'))
  }
  assert.throws(() => encodeInput({...ordinary, buttons: -1}), errorCode('range'))
  assert.throws(() => encodeInput({...ordinary, vehicle: {steer: 2, throttle: 0, brake: 0, flags: 0}}), errorCode('range'))
  assert.throws(() => encodeInput({...ordinary, vehicle: {steer: 0, throttle: -0.1, brake: 0, flags: 0}}), errorCode('range'))
})

test('decode rejects wrong headers, truncation, trailing bytes and bad types', () => {
  const ordinaryBytes = encodeInput(ordinary)
  const vehicleBytes = encodeInput({...ordinary, vehicle: {steer: 0, throttle: 0, brake: 0, flags: 0}})
  for (const [index, code] of [[0, 'magic'], [1, 'version'], [4, 'flags'], [12, 'extension']]) {
    const bytes = vehicleBytes.slice()
    bytes[index] = 0xff
    assert.throws(() => decodeInput(bytes), errorCode(code))
  }
  for (let length = 0; length < ordinaryBytes.length; length++) {
    assert.throws(() => decodeInput(ordinaryBytes.slice(0, length)), errorCode('truncated'))
  }
  const trailing = new Uint8Array([...ordinaryBytes, 0])
  assert.throws(() => decodeInput(trailing), errorCode('trailing'))
  for (const value of [null, undefined, {}, [], 'abc', new DataView(new ArrayBuffer(12))]) {
    assert.throws(() => decodeInput(value), errorCode('type'))
  }
})

test('sequence window accepts uint16 wrap but rejects replay and stale input', () => {
  const window = createInputSequenceWindow(64)
  for (const seq of [65534, 65535, 0, 1, 2]) assert.equal(acceptInputSequence(window, seq), true)
  assert.equal(acceptInputSequence(window, 1), false)
  assert.equal(acceptInputSequence(window, 65535), false)
  assert.equal(acceptInputSequence(window, 3), true)
  assert.equal(acceptInputSequence(window, 0), false)
  assert.equal(uint16SeqDelta(65535, 0), 1)
  assert.equal(uint16SeqDelta(0, 65535), 65535)
  assert.equal(acceptInputSequence(window, 32771), false)
  assert.throws(() => acceptInputSequence(window, -1), errorCode('range'))
  assert.throws(() => acceptInputSequence({}, 3), errorCode('type'))
  assert.throws(() => createInputSequenceWindow(0), errorCode('range'))
  assert.throws(() => createInputSequenceWindow(32769), errorCode('range'))
})

test('replay does not advance simulation admission count', () => {
  const window = createInputSequenceWindow(4)
  let simulated = 0
  const admit = seq => { if (acceptInputSequence(window, seq)) simulated++ }
  for (const seq of [0, 1, 2, 2, 1, 0, 3, 65535, 65535, 4, 4]) admit(seq)
  assert.equal(simulated, 5)
  const tiny = createInputSequenceWindow(2)
  assert.equal(acceptInputSequence(tiny, 10), true)
  assert.equal(acceptInputSequence(tiny, 11), true)
  assert.equal(acceptInputSequence(tiny, 9), false)
  assert.equal(acceptInputSequence(tiny, 8), false)
})

test('TypeScript declaration and stable InputV5Error are delivered', async () => {
  const declaration = await readFile(new URL('../lib/input-v5.d.mts', import.meta.url), 'utf8')
  assert.match(declaration, /encodeInput/)
  assert.match(declaration, /decodeInput/)
  assert.match(declaration, /createInputSequenceWindow/)
  const error = new InputV5Error('range', 'bad input')
  assert.equal(error.code, 'range')
  assert.equal(error.name, 'InputV5Error')
})
