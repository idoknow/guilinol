/**
 * 权威运动样本帧 v5（magic 0x56）。
 *
 * 与 0x53 快照帧分开：快照负责“世界状态/基线”，本帧只发高频、可丢的运动样本。
 * 客户端可以整帧丢弃迟到样本（TTL），服务端不重发；关键帧/全量状态仍走 0x53。
 *
 * 布局（小端）：
 *   [0] 0x56  [1] 5  [2] flags(bit0 关键帧)  [3] 0
 *   [4..5] 行数 u16
 *   [6..7] 0
 *   [8..15] tick f64
 *   [16..] 行：idLen u8 + id utf8 + x/y/z/yaw/v 各 f32（20 字节）
 */
const MAGIC = 0x56
const VERSION = 5
const HEADER_SIZE = 16
const ROW_BYTES = 20
const MAX_ROWS = 1024
const MAX_ID_BYTES = 64
const MAX_FRAME_BYTES = 32_768

const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', {fatal: true})

const finite = value => typeof value === 'number' && Number.isFinite(value)

export function encodeMotion({tick, rows, keyframe = false}) {
  if (!Number.isSafeInteger(tick) || tick < 0) throw new RangeError('motion tick')
  if (!Array.isArray(rows) || rows.length > MAX_ROWS) throw new RangeError('motion rows')
  const prepared = rows.map(row => {
    if (!row || typeof row.id !== 'string' || !row.id) throw new TypeError('motion row id')
    if (![row.x, row.y, row.z, row.yaw, row.v].every(finite)) throw new TypeError(`motion row ${row.id}`)
    const id = encoder.encode(row.id)
    if (id.length < 1 || id.length > MAX_ID_BYTES) throw new RangeError('motion id length')
    return {id, row}
  })
  const size = HEADER_SIZE + prepared.reduce((total, {id}) => total + 1 + id.length + ROW_BYTES, 0)
  if (size > MAX_FRAME_BYTES) throw new RangeError('motion frame too large')
  const bytes = new Uint8Array(size)
  const view = new DataView(bytes.buffer)
  bytes[0] = MAGIC
  bytes[1] = VERSION
  bytes[2] = keyframe ? 1 : 0
  view.setUint16(4, prepared.length, true)
  view.setFloat64(8, tick, true)
  let offset = HEADER_SIZE
  for (const {id, row} of prepared) {
    bytes[offset++] = id.length
    bytes.set(id, offset)
    offset += id.length
    for (const field of ['x', 'y', 'z', 'yaw', 'v']) {
      view.setFloat32(offset, row[field], true)
      offset += 4
    }
  }
  return bytes
}

export function decodeMotion(input) {
  let bytes
  if (ArrayBuffer.isView(input)) bytes = new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
  else if (input instanceof ArrayBuffer) bytes = new Uint8Array(input)
  else throw new TypeError('motion bytes must be an ArrayBuffer or ArrayBufferView')
  if (bytes.length < HEADER_SIZE || bytes.length > MAX_FRAME_BYTES) throw new RangeError('motion frame length')
  if (bytes[0] !== MAGIC) throw new Error('motion magic')
  if (bytes[1] !== VERSION) throw new Error('motion version')
  if ((bytes[2] & ~1) !== 0 || bytes[3] !== 0) throw new Error('motion header flags')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const tick = view.getFloat64(8, true)
  if (!Number.isSafeInteger(tick) || tick < 0) throw new RangeError('motion tick')
  const count = view.getUint16(4, true)
  if (count > MAX_ROWS) throw new RangeError('motion row count')
  const rows = []
  const ids = new Set()
  let offset = HEADER_SIZE
  for (let index = 0; index < count; index++) {
    if (offset + 1 > bytes.length) throw new Error('motion truncated id')
    const length = bytes[offset++]
    if (length < 1 || length > MAX_ID_BYTES) throw new RangeError('motion id length')
    if (offset + length + ROW_BYTES > bytes.length) throw new Error('motion truncated row')
    const id = decoder.decode(bytes.subarray(offset, offset + length))
    if (ids.has(id)) throw new Error('motion duplicate id')
    ids.add(id)
    offset += length
    const row = {id}
    for (const field of ['x', 'y', 'z', 'yaw', 'v']) {
      const value = view.getFloat32(offset, true)
      if (!Number.isFinite(value)) throw new TypeError(`motion row ${field}`)
      row[field] = value
      offset += 4
    }
    row.tick = tick
    rows.push(row)
  }
  if (offset !== bytes.length) throw new Error('motion trailing bytes')
  return {tick, keyframe: (bytes[2] & 1) === 1, rows}
}
