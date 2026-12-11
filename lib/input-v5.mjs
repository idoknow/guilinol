export const INPUT_MAGIC = 0x49
export const INPUT_VERSION = 5
export const INPUT_BYTES = 12
export const VEHICLE_INPUT_BYTES = 19

const TAU = Math.PI * 2
const UINT16 = 0x10000
const WORLD_FIELDS = ['x', 'y', 'z', 'position', 'pos', 'v', 'velocity', 'timestamp']

export class InputV5Error extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'InputV5Error'
    this.code = code
  }
}

const fail = (code, message) => { throw new InputV5Error(code, message) }
const finite = (value, min, max, field) => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    fail('range', `${field} must be a finite number in [${min}, ${max}]`)
  }
  return value
}
const uint16 = (value, field) => {
  if (!Number.isSafeInteger(value) || value < 0 || value > 0xffff) {
    fail('range', `${field} must be a uint16`)
  }
  return value
}
const record = (value, field) => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) fail('type', `${field} must be an object`)
  return value
}
const signedScale = (value, negative, positive) => Math.round(value * (value < 0 ? negative : positive))
const unsignedScale = (value, negative, positive) => value / (value < 0 ? negative : positive)
const packAxis = (ax, az) => (ax & 0x0fff) | ((az & 0x0fff) << 12)
const unpackAxis = value => {
  const raw = value & 0x0fff
  return raw & 0x0800 ? raw - 0x1000 : raw
}
const quantYaw = yaw => {
  const wrapped = (((yaw + Math.PI) % TAU) + TAU) % TAU
  return Math.round(wrapped * 0x10000 / TAU) & 0xffff
}
const unquantYaw = value => value * TAU / 0x10000 - Math.PI

function validateFrame(frame) {
  record(frame, 'input')
  for (const field of WORLD_FIELDS) {
    if (Object.hasOwn(frame, field)) fail('type', `world-state field is not input: ${field}`)
  }
  uint16(frame.seq, 'seq')
  finite(frame.ax, -1, 1, 'ax')
  finite(frame.az, -1, 1, 'az')
  finite(frame.yaw, -Number.MAX_VALUE, Number.MAX_VALUE, 'yaw')
  uint16(frame.buttons, 'buttons')
  if (frame.vehicle === undefined) return
  const vehicle = record(frame.vehicle, 'vehicle')
  finite(vehicle.steer, -1, 1, 'vehicle.steer')
  finite(vehicle.throttle, 0, 1, 'vehicle.throttle')
  finite(vehicle.brake, 0, 1, 'vehicle.brake')
  uint16(vehicle.flags, 'vehicle.flags')
}

export function encodeInput(frame) {
  validateFrame(frame)
  const extended = frame.vehicle !== undefined
  const bytes = new Uint8Array(extended ? VEHICLE_INPUT_BYTES : INPUT_BYTES)
  const view = new DataView(bytes.buffer)
  view.setUint8(0, INPUT_MAGIC)
  view.setUint8(1, INPUT_VERSION)
  view.setUint16(2, frame.seq, true)
  view.setUint8(4, extended ? 1 : 0)
  const axes = packAxis(signedScale(frame.ax, 2048, 2047), signedScale(frame.az, 2048, 2047))
  view.setUint8(5, axes & 0xff)
  view.setUint8(6, (axes >>> 8) & 0xff)
  view.setUint8(7, (axes >>> 16) & 0xff)
  view.setUint16(8, quantYaw(frame.yaw), true)
  view.setUint16(10, frame.buttons, true)
  if (extended) {
    view.setUint8(12, 1)
    view.setInt16(13, signedScale(frame.vehicle.steer, 32768, 32767), true)
    view.setUint8(15, Math.round(frame.vehicle.throttle * 255))
    view.setUint8(16, Math.round(frame.vehicle.brake * 255))
    view.setUint16(17, frame.vehicle.flags, true)
  }
  return bytes
}

export function decodeInput(bytes) {
  let view
  if (bytes instanceof Uint8Array) view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  else if (bytes instanceof ArrayBuffer) view = new DataView(bytes)
  else fail('type', 'input must be a Uint8Array or ArrayBuffer')
  if (view.byteLength < 5) fail('truncated', 'input header is truncated')
  if (view.getUint8(0) !== INPUT_MAGIC) fail('magic', 'input magic mismatch')
  if (view.getUint8(1) !== INPUT_VERSION) fail('version', 'input version mismatch')
  const kind = view.getUint8(4)
  if (kind !== 0 && kind !== 1) fail('flags', 'input kind is invalid')
  const expected = kind === 0 ? INPUT_BYTES : VEHICLE_INPUT_BYTES
  if (view.byteLength < expected) fail('truncated', `input requires ${expected} bytes`)
  if (view.byteLength > expected) fail('trailing', 'input contains trailing bytes')
  if (kind === 1 && view.getUint8(12) !== 1) fail('extension', 'vehicle extension marker is invalid')
  const packed = view.getUint8(5) | (view.getUint8(6) << 8) | (view.getUint8(7) << 16)
  const result = {
    seq: view.getUint16(2, true),
    ax: unsignedScale(unpackAxis(packed), 2048, 2047),
    az: unsignedScale(unpackAxis(packed >>> 12), 2048, 2047),
    yaw: unquantYaw(view.getUint16(8, true)),
    buttons: view.getUint16(10, true),
  }
  if (kind === 1) {
    result.vehicle = {
      steer: view.getInt16(13, true) / (view.getInt16(13, true) < 0 ? 32768 : 32767),
      throttle: view.getUint8(15) / 255,
      brake: view.getUint8(16) / 255,
      flags: view.getUint16(17, true),
    }
  }
  return result
}

export function uint16SeqDelta(from, to) {
  uint16(from, 'from')
  uint16(to, 'to')
  return (to - from) & 0xffff
}

class InputSequenceWindow {
  constructor(size) {
    if (!Number.isSafeInteger(size) || size < 1 || size > 32768) fail('range', 'sequence window size must be in 1..32768')
    this.size = size
    this.newest = null
    this.seen = new Map()
  }

  accept(seq) {
    uint16(seq, 'seq')
    if (!this.newest) {
      this.newest = {seq, epoch: 0}
      this.seen.set(seq, 0)
      return true
    }
    const delta = uint16SeqDelta(this.newest.seq, seq)
    if (delta === 0) return false
    if (delta < 32768) {
      const epoch = this.newest.epoch + 1
      this.newest = {seq, epoch}
      this.seen.set(seq, epoch)
      for (const [key, value] of this.seen) {
        if (value <= epoch - this.size) this.seen.delete(key)
      }
      return true
    }
    const age = UINT16 - delta
    if (age >= this.size) return false
    const epoch = this.newest.epoch - age
    if (this.seen.has(seq)) return false
    this.seen.set(seq, epoch)
    return true
  }
}

export function createInputSequenceWindow(size = 64) {
  return new InputSequenceWindow(size)
}

export function acceptInputSequence(window, seq) {
  if (!(window instanceof InputSequenceWindow)) fail('type', 'invalid sequence window')
  return window.accept(seq)
}
