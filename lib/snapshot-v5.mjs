const MAGIC = 0x53
const VERSION = 5
const HEADER_SIZE = 24
const MAX_FRAME_BYTES = 16384
const MAX_PLAYERS = 256
const MAX_ID_BYTES = 64
const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', {fatal: true})

function validVersion(value) {
  return Number.isSafeInteger(value) && value >= 0
}

function encodeId(value) {
  if (typeof value !== 'string' || value.length === 0) throw new TypeError('snapshot player id')
  const id = encoder.encode(value)
  if (id.length > MAX_ID_BYTES) throw new RangeError('snapshot player id length')
  if (decoder.decode(id) !== value) throw new Error('snapshot player id Unicode')
  return {id: value, bytes: id}
}

function addUniqueId(seen, id) {
  if (seen.has(id)) throw new Error('snapshot duplicate player id')
  seen.add(id)
}

export function encodeSnapshot(snapshot) {
  if (!validVersion(snapshot.tick) || !validVersion(snapshot.base)) throw new RangeError('snapshot tick/base')
  if (
    snapshot.ackSeq !== -1 &&
    (!Number.isInteger(snapshot.ackSeq) || snapshot.ackSeq < 0 || snapshot.ackSeq > 65535)
  ) throw new RangeError('snapshot ackSeq')
  if (typeof snapshot.full !== 'boolean') throw new TypeError('snapshot full')
  if (!Array.isArray(snapshot.players)) throw new TypeError('snapshot players')
  if (snapshot.players.length > MAX_PLAYERS) throw new RangeError('snapshot player count')
  if (snapshot.removed !== undefined && !Array.isArray(snapshot.removed)) throw new TypeError('snapshot removals')
  if (snapshot.removed?.length > MAX_PLAYERS) throw new RangeError('snapshot removal count')
  const ids = new Set()
  const rows = snapshot.players.map(player => {
    for (const field of ['x', 'y', 'z', 'yaw', 'v']) {
      if (typeof player[field] !== 'number' || !Number.isFinite(player[field]))
        throw new TypeError(`snapshot player ${field}`)
    }
    if (typeof player.grounded !== 'boolean') throw new TypeError('snapshot player grounded')
    if (player.mode !== 'foot' && player.mode !== 'vehicle') throw new RangeError('snapshot player mode')
    const {id, bytes} = encodeId(player.id)
    addUniqueId(ids, id)
    return {player, id: bytes}
  })
  const removals = snapshot.removed === undefined ? null : snapshot.removed.map(value => {
    const {id, bytes} = encodeId(value)
    addUniqueId(ids, id)
    return bytes
  })
  const removedBytes = removals?.reduce((size, id) => size + 1 + id.length, 2) ?? 0
  const size = HEADER_SIZE + rows.reduce((total, {id}) => total + id.length + 43, 0) + removedBytes
  if (size > MAX_FRAME_BYTES) throw new RangeError('snapshot frame length')
  const bytes = new Uint8Array(size)
  const view = new DataView(bytes.buffer)
  bytes[0] = MAGIC
  bytes[1] = VERSION
  bytes[2] = (snapshot.full ? 1 : 0) | (snapshot.ackSeq === -1 ? 2 : 0) | (removals ? 4 : 0)
  view.setUint16(4, snapshot.ackSeq === -1 ? 0 : snapshot.ackSeq, true)
  view.setUint16(6, rows.length, true)
  view.setFloat64(8, snapshot.tick, true)
  view.setFloat64(16, snapshot.base, true)
  let offset = HEADER_SIZE
  for (const {player, id} of rows) {
    bytes[offset++] = id.length
    bytes.set(id, offset)
    offset += id.length
    for (const field of ['x', 'y', 'z', 'yaw', 'v']) {
      view.setFloat64(offset, player[field], true)
      offset += 8
    }
    bytes[offset++] = player.grounded ? 1 : 0
    bytes[offset++] = player.mode === 'vehicle' ? 1 : 0
  }
  if (removals) {
    view.setUint16(offset, removals.length, true)
    offset += 2
    for (const id of removals) {
      bytes[offset++] = id.length
      bytes.set(id, offset)
      offset += id.length
    }
  }
  return bytes
}

export function decodeSnapshot(input) {
  let bytes
  if (ArrayBuffer.isView(input)) bytes = new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
  else if (input instanceof ArrayBuffer) bytes = new Uint8Array(input)
  else throw new TypeError('snapshot bytes must be an ArrayBuffer or ArrayBufferView')
  if (bytes.length < HEADER_SIZE || bytes.length > MAX_FRAME_BYTES) throw new RangeError('snapshot frame length')
  if (bytes[0] !== MAGIC) throw new Error('snapshot magic')
  if (bytes[1] !== VERSION) throw new Error('snapshot version')
  if ((bytes[2] & ~7) !== 0 || bytes[3] !== 0) throw new Error('snapshot header flags')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const tick = view.getFloat64(8, true)
  const base = view.getFloat64(16, true)
  if (!validVersion(tick) || !validVersion(base)) throw new RangeError('snapshot tick/base')
  if ((bytes[2] & 2) === 2 && view.getUint16(4, true) !== 0) throw new Error('snapshot noAck field')
  const players = []
  const ids = new Set()
  let offset = HEADER_SIZE
  const count = view.getUint16(6, true)
  if (count > MAX_PLAYERS) throw new RangeError('snapshot player count')
  function requireBytes(size) {
    if (offset + size > bytes.length) throw new Error('snapshot truncated frame')
  }
  function readId() {
    requireBytes(1)
    const length = bytes[offset++]
    if (length < 1 || length > MAX_ID_BYTES) throw new RangeError('snapshot player id length')
    requireBytes(length)
    const id = decoder.decode(bytes.subarray(offset, offset + length))
    offset += length
    addUniqueId(ids, id)
    return id
  }
  for (let index = 0; index < count; index++) {
    const id = readId()
    requireBytes(42)
    const player = {id}
    for (const field of ['x', 'y', 'z', 'yaw', 'v']) {
      const value = view.getFloat64(offset, true)
      if (!Number.isFinite(value)) throw new TypeError(`snapshot player ${field}`)
      player[field] = value
      offset += 8
    }
    const grounded = bytes[offset++]
    if (grounded > 1) throw new Error('snapshot player grounded')
    player.grounded = grounded === 1
    const mode = bytes[offset++]
    if (mode > 1) throw new RangeError('snapshot player mode')
    player.mode = mode === 1 ? 'vehicle' : 'foot'
    players.push(player)
  }
  let removed
  if (bytes[2] & 4) {
    requireBytes(2)
    const removalCount = view.getUint16(offset, true)
    offset += 2
    if (removalCount > MAX_PLAYERS) throw new RangeError('snapshot removal count')
    removed = []
    for (let index = 0; index < removalCount; index++) removed.push(readId())
  }
  if (offset !== bytes.length) throw new Error('snapshot trailing bytes')
  return {
    tick,
    ackSeq: (bytes[2] & 2) === 2 ? -1 : view.getUint16(4, true),
    base,
    full: (bytes[2] & 1) === 1,
    players,
    ...(removed ? {removed} : {}),
  }
}
