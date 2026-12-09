// IDOK-1164 — binary wire format for server-authoritative city traffic (rt → browser).
//
// One frame per player per tick (10 Hz). Little-endian.
//
//   header  u8 magic 0x54 ('T') · u8 version · u8 flags (bit0 = reset: forget every entity first)
//           · u8 reserved · f64 server time (ms, world time) · i32 originX · i32 originZ (m)
//           · u16 removed count · u16 record count · u32 network version
//   removed u32 id × count
//   record  u32 id · u8 bits · u16 x · u16 z · u16 yaw · u8 speed
//           [bits & HAS_INFO: u8 kind · u8 length (dm) · u8 width (dm) · u8 reserved]
//           [bits & HAS_LANE: u32 lane id]
//
// x / z are metres from (originX, originZ) × 32 (3.1 cm steps, 0…2047 m); yaw = atan2(hz, hx)
// (the core's convention) mapped to 0…65535; speed in 0.25 m/s steps. A record is sent when the
// entity is new to the player (with INFO and LANE), when its quantised state changed, or when
// its lane changed (with LANE). Entities that did not change are omitted; the client keeps them.
// Pedestrians and riders (bits & PED; kind 'person' / 'scooter') are dead-reckoned instead: an omitted
// one goes on at its last speed along its last heading, and a record is sent only when that guess is
// `PED_DRIFT_M` off, the speed, heading or state changed, or `PED_REFRESH_MS` passed. Header flags
// bit1 = the server hosts the pedestrians, bit2 = it hosts the riders (the client then spawns none of
// its own).
export const TRAFFIC_MAGIC = 0x54
export const TRAFFIC_WIRE_VERSION = 1
export const HEADER_BYTES = 28
export const POS_SCALE = 32
export const SPEED_SCALE = 4
/** A walker's record is re-sent when the dead-reckoned position is this far off (m)… */
export const PED_DRIFT_M = 0.12
/** …or its heading turned more than this (yaw units, ≈ 2°), or this long passed (ms). */
const PED_YAW_Q = 364
export const PED_REFRESH_MS = 3000
export const FLAGS = Object.freeze({RESET: 1, PEDS: 2, BIKES: 4})

export const BITS = Object.freeze({
  INDICATOR: 0b11, // 0 none · 1 left · 2 right · 3 hazard
  BRAKE: 1 << 2,
  CONN: 1 << 3, // on a junction connector (lane = the connector's entry lane)
  HAS_INFO: 1 << 4,
  HAS_LANE: 1 << 5,
  PED: 1 << 6, // pedestrian (reserved for the pedestrian core)
})

export const KINDS = Object.freeze(['car', 'taxi', 'bus', 'truck', 'person', 'scooter'])
const INDICATORS = ['none', 'left', 'right', 'hazard']
const TAU = Math.PI * 2

export const quantYaw = yaw => Math.round((((yaw % TAU) + TAU) % TAU) * (65536 / TAU)) & 0xffff
export const unquantYaw = q => (q * TAU) / 65536

/**
 * Per-player encoder state: what this player was last told about each entity.
 * `known` maps id → last quantised state + lane.
 */
export function createViewState() {
  return {
    known: new Map(),
    originX: NaN,
    originZ: NaN,
    reset: true,
    bytes: 0,
    frames: 0,
  }
}

/** Quantised state of one entity relative to an origin, packed for change detection. */
function quantise(e, ox, oz) {
  const qx = Math.max(0, Math.min(65535, Math.round((e.x - ox) * POS_SCALE)))
  const qz = Math.max(0, Math.min(65535, Math.round((e.z - oz) * POS_SCALE)))
  const qy = quantYaw(e.yaw)
  const qv = Math.max(0, Math.min(255, Math.round(e.v * SPEED_SCALE)))
  const ind = Math.max(0, INDICATORS.indexOf(e.indicator))
  const bits = ind | (e.brake ? BITS.BRAKE : 0) | (e.conn ? BITS.CONN : 0) | (e.ped ? BITS.PED : 0)
  return {qx, qz, qy, qv, bits}
}

/**
 * Encodes one frame for one player. `entities` = everything in the player's interest area:
 * `{id, x, z, yaw, v, indicator, brake, conn, lane, kind, length, width, ped}`.
 * Returns a Uint8Array (a view on a fresh buffer) or null when there is nothing to say.
 */
export function encodeFrame(
  view,
  entities,
  {time, originX, originZ, network = 0, keepAlive = false, peds = false, bikes = false},
) {
  if (originX !== view.originX || originZ !== view.originZ) {
    // Origin moved (player changed cell): everything is re-sent relative to the new origin.
    view.originX = originX
    view.originZ = originZ
    view.reset = true
  }
  const reset = view.reset
  if (reset) view.known.clear()
  const seen = new Set()
  const records = []
  let size = HEADER_BYTES
  for (const e of entities) {
    seen.add(e.id)
    const q = quantise(e, originX, originZ)
    const prev = view.known.get(e.id)
    const info = !prev
    const lane = !prev || prev.lane !== e.lane
    if (prev && !lane && (e.ped ? !pedDrifted(prev, q, time) : unchanged(prev, q))) continue
    q.lane = e.lane
    q.t = time
    view.known.set(e.id, q)
    records.push({e, q, info, lane})
    size += 12 + (info ? 4 : 0) + (lane ? 4 : 0)
  }
  const removed = []
  for (const id of view.known.keys()) if (!seen.has(id)) removed.push(id)
  for (const id of removed) view.known.delete(id)
  size += removed.length * 4
  if (!reset && !records.length && !removed.length && !keepAlive) return null
  const buf = new ArrayBuffer(size)
  const dv = new DataView(buf)
  dv.setUint8(0, TRAFFIC_MAGIC)
  dv.setUint8(1, TRAFFIC_WIRE_VERSION)
  dv.setUint8(2, (reset ? FLAGS.RESET : 0) | (peds ? FLAGS.PEDS : 0) | (bikes ? FLAGS.BIKES : 0))
  dv.setUint8(3, 0)
  dv.setFloat64(4, time, true)
  dv.setInt32(12, originX, true)
  dv.setInt32(16, originZ, true)
  dv.setUint16(20, removed.length, true)
  dv.setUint16(22, records.length, true)
  dv.setUint32(24, network >>> 0, true)
  let o = HEADER_BYTES
  for (const id of removed) {
    dv.setUint32(o, id, true)
    o += 4
  }
  for (const {e, q, info, lane} of records) {
    dv.setUint32(o, e.id, true)
    dv.setUint8(o + 4, q.bits | (info ? BITS.HAS_INFO : 0) | (lane ? BITS.HAS_LANE : 0))
    dv.setUint16(o + 5, q.qx, true)
    dv.setUint16(o + 7, q.qz, true)
    dv.setUint16(o + 9, q.qy, true)
    dv.setUint8(o + 11, q.qv)
    o += 12
    if (info) {
      dv.setUint8(o, Math.max(0, KINDS.indexOf(e.kind)))
      dv.setUint8(o + 1, Math.max(0, Math.min(255, Math.round((e.length ?? 4.6) * 10))))
      dv.setUint8(o + 2, Math.max(0, Math.min(255, Math.round((e.width ?? 1.8) * 10))))
      dv.setUint8(o + 3, 0)
      o += 4
    }
    if (lane) {
      dv.setUint32(o, (e.lane ?? 0) >>> 0, true)
      o += 4
    }
  }
  view.reset = false
  view.bytes += size
  view.frames++
  return new Uint8Array(buf)
}

const unchanged = (prev, q) =>
  prev.qx === q.qx && prev.qz === q.qz && prev.qy === q.qy && prev.qv === q.qv && prev.bits === q.bits

/** Has a walker left where the client guesses it is (last record carried on at its speed and heading)? */
function pedDrifted(prev, q, time) {
  if (prev.bits !== q.bits || prev.qv !== q.qv || time - prev.t >= PED_REFRESH_MS) return true
  let dy = Math.abs(prev.qy - q.qy)
  if (dy > 32768) dy = 65536 - dy
  if (dy > PED_YAW_Q) return true
  const ahead = (time - prev.t) / 1000
  const yaw = unquantYaw(prev.qy),
    v = prev.qv / SPEED_SCALE
  const gx = prev.qx / POS_SCALE + Math.cos(yaw) * v * ahead,
    gz = prev.qz / POS_SCALE + Math.sin(yaw) * v * ahead
  return Math.hypot(gx - q.qx / POS_SCALE, gz - q.qz / POS_SCALE) > PED_DRIFT_M
}

/** Forces the next frame for this player to be a full reset (e.g. after a dropped frame). */
export function resetView(view) {
  view.reset = true
}

/**
 * Decodes a frame. Returns `{time, reset, peds, bikes, originX, originZ, network, removed:number[], records:[…]}`
 * where each record is `{id, x, z, yaw, v, indicator, brake, conn, ped, kind?, length?, width?, lane?}`
 * (x / z absolute metres; `kind`… only when the record carries INFO, `lane` only with LANE).
 * Returns null for a buffer that is not a traffic frame.
 */
export function decodeFrame(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input)
  if (bytes.byteLength < HEADER_BYTES || bytes[0] !== TRAFFIC_MAGIC || bytes[1] !== TRAFFIC_WIRE_VERSION) return null
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const flags = dv.getUint8(2)
  const reset = (flags & FLAGS.RESET) !== 0
  const peds = (flags & FLAGS.PEDS) !== 0
  const bikes = (flags & FLAGS.BIKES) !== 0
  const time = dv.getFloat64(4, true)
  const originX = dv.getInt32(12, true)
  const originZ = dv.getInt32(16, true)
  const removedCount = dv.getUint16(20, true)
  const recordCount = dv.getUint16(22, true)
  const network = dv.getUint32(24, true)
  let o = HEADER_BYTES
  const removed = []
  for (let i = 0; i < removedCount; i++, o += 4) removed.push(dv.getUint32(o, true))
  const records = []
  for (let i = 0; i < recordCount; i++) {
    if (o + 12 > bytes.byteLength) return null
    const bits = dv.getUint8(o + 4)
    const r = {
      id: dv.getUint32(o, true),
      x: originX + dv.getUint16(o + 5, true) / POS_SCALE,
      z: originZ + dv.getUint16(o + 7, true) / POS_SCALE,
      yaw: unquantYaw(dv.getUint16(o + 9, true)),
      v: dv.getUint8(o + 11) / SPEED_SCALE,
      indicator: INDICATORS[bits & BITS.INDICATOR],
      brake: (bits & BITS.BRAKE) !== 0,
      conn: (bits & BITS.CONN) !== 0,
      ped: (bits & BITS.PED) !== 0,
    }
    o += 12
    if (bits & BITS.HAS_INFO) {
      r.kind = KINDS[dv.getUint8(o)] ?? 'car'
      r.length = dv.getUint8(o + 1) / 10
      r.width = dv.getUint8(o + 2) / 10
      o += 4
    }
    if (bits & BITS.HAS_LANE) {
      r.lane = dv.getUint32(o, true)
      o += 4
    }
    records.push(r)
  }
  return {time, reset, peds, bikes, originX, originZ, network, removed, records}
}
