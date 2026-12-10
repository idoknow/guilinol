// IDOK-1164 — receive side of server-authoritative city traffic.
//
// net.ts hands every binary WebSocket frame whose first byte is 0x54 to `rtTraffic.receive`. This
// module keeps the decoded entities with a short pose history so the street sim (rt-cars.ts) can
// show them ~100 ms in the past, interpolated between server ticks (10 Hz). No three.js, no sim
// imports: net.ts loads it on the critical path.
import {PED_REFRESH_MS, TRAFFIC_MAGIC, decodeFrame} from '../../../lib/traffic-core/wire.mjs'

/** Render this far behind the newest server tick (one tick at 10 Hz + jitter). */
export const RT_TRAFFIC_DELAY_MS = 110
/** No frame for this long (rt sends at least one a second) = rt traffic is gone (the street shows no cars until it is back; only the local test harness runs its own). */
export const RT_TRAFFIC_STALE_MS = 1600

export interface RtSample {
  t: number
  x: number
  z: number
  /** Core convention: atan2(hz, hx). */
  yaw: number
  v: number
  indicator: 'none' | 'left' | 'right' | 'hazard'
  brake: boolean
}

export interface RtEntity {
  id: number
  kind: string
  length: number
  width: number
  lane: number
  conn: boolean
  /** A walker: dead-reckoned (an omitted one goes on at its speed and heading), not held still. */
  ped: boolean
  /** Oldest first; at most `HISTORY` entries. */
  samples: RtSample[]
}

const HISTORY = 8

class RtTrafficFeed {
  readonly entities = new Map<number, RtEntity>()
  /** Ids removed by rt since the street sim last looked. */
  readonly removed: number[] = []
  /** performance.now() of the last frame. */
  lastFrameAt = -Infinity
  /** Estimate of (server time − performance.now()), tracking the least-delayed frames. */
  private offset = Number.NaN
  connected = false
  frames = 0
  bytes = 0
  network = 0
  lastTick = 0
  /** The latest frame said the server hosts the pedestrians (rt-peds.ts shows them; no local walkers). */
  pedsHosted = false
  /** The latest frame said the server hosts the riders (e-bikes, bicycles; rt-peds.ts shows them). */
  bikesHosted = false

  /** Capability string the client announces in `join` (rt only sends traffic to clients that ask). */
  get capability() {
    return 'traffic1'
  }

  /** True while rt traffic is flowing. Street cars only ever come from rt (ui/mp-pref.ts `localSimAllowed`). */
  get active() {
    return this.connected && performance.now() - this.lastFrameAt < RT_TRAFFIC_STALE_MS
  }

  /** Server time to render now (ms). */
  renderTime(now = performance.now()) {
    return now + this.offset - RT_TRAFFIC_DELAY_MS
  }

  /** Is this a traffic frame? (first byte 0x54; pose frames use 0x51). */
  accepts(data: ArrayBuffer) {
    return data.byteLength > 0 && new Uint8Array(data, 0, 1)[0] === TRAFFIC_MAGIC
  }

  receive(data: ArrayBuffer, now = performance.now()) {
    const frame = decodeFrame(data)
    if (!frame) return
    this.connected = true
    this.lastFrameAt = now
    this.frames++
    this.bytes += data.byteLength
    this.network = frame.network
    this.lastTick = frame.time
    this.pedsHosted = frame.peds
    this.bikesHosted = frame.bikes
    const sample = frame.time - now
    if (!(sample <= this.offset) || !Number.isFinite(this.offset)) this.offset = sample
    else this.offset += (sample - this.offset) * 0.02
    if (frame.reset) {
      // Origin moved or a frame was dropped: everything is re-sent. Keep the history of entities that
      // are still there (no pop), drop the rest.
      const kept = new Map(frame.records.map(record => [record.id, record]))
      for (const [id, entity] of this.entities) {
        const record = kept.get(id)
        const last = entity.samples.at(-1)
        if (!record) {
          this.entities.delete(id)
          this.removed.push(id)
        } else if (!last || Math.hypot(last.x - record.x, last.z - record.z) > 5 || frame.time - last.t > 1000)
          entity.samples.length = 0 // rt restarted (ids reused) or we were away: no history across the gap
      }
    }
    for (const id of frame.removed) {
      if (this.entities.delete(id)) this.removed.push(id)
    }
    for (const record of frame.records) {
      let entity = this.entities.get(record.id)
      if (!entity) {
        if (record.kind === undefined) continue // a delta for an entity we never saw: wait for the reset
        entity = {
          id: record.id,
          kind: record.kind,
          length: record.length ?? 4.6,
          width: record.width ?? 1.8,
          lane: record.lane ?? 0,
          conn: record.conn,
          ped: record.ped,
          samples: [],
        }
        this.entities.set(record.id, entity)
      }
      if (record.lane !== undefined) entity.lane = record.lane
      entity.conn = record.conn
      const last = entity.samples.at(-1)
      // Unchanged entities are omitted from frames: an old last sample means "stood still until the
      // previous tick", so repeat it there before the new one (no creeping interpolation).
      // Walkers are dead-reckoned instead: the line from the last record to this one is the walk in between.
      if (last && !entity.ped && !frame.reset && frame.time - last.t > 150)
        entity.samples.push({...last, t: frame.time - 100})
      entity.samples.push({
        t: frame.time,
        x: record.x,
        z: record.z,
        yaw: record.yaw,
        v: record.v,
        indicator: record.indicator,
        brake: record.brake,
      })
      if (entity.samples.length > HISTORY) entity.samples.splice(0, entity.samples.length - HISTORY)
    }
  }

  /** The socket closed: rt traffic stops at once (the street sim takes the cars over). */
  disconnect() {
    this.connected = false
  }
}

export const rtTraffic = new RtTrafficFeed()

/**
 * Pose of an entity at server time `t`: interpolated between the samples around it, or extrapolated
 * along the heading for up to 250 ms past the newest frame. Writes into `out`.
 */
export function rtPose(entity: RtEntity, t: number, out: RtSample, lastTick = rtTraffic.lastTick): RtSample {
  const samples = entity.samples
  const newest = samples[samples.length - 1]
  if (!newest) return out
  if (t >= newest.t) {
    // Frames after the newest sample left this entity out: a vehicle did not change until `lastTick`; a
    // walker went on at its speed and heading (the server re-sends it before that guess is 12 cm off).
    const ahead = entity.ped
      ? Math.min(PED_REFRESH_MS + 500, Math.max(0, t - newest.t)) / 1000
      : Math.min(0.25, Math.max(0, t - Math.max(newest.t, lastTick)) / 1000)
    Object.assign(out, newest)
    out.x = newest.x + Math.cos(newest.yaw) * newest.v * ahead
    out.z = newest.z + Math.sin(newest.yaw) * newest.v * ahead
    out.t = t
    return out
  }
  let i = samples.length - 1
  while (i > 0 && samples[i - 1].t > t) i--
  const b = samples[i]
  const a = samples[i - 1]
  if (!a) {
    Object.assign(out, b)
    return out
  }
  const k = (t - a.t) / Math.max(1, b.t - a.t)
  let dy = b.yaw - a.yaw
  if (dy > Math.PI) dy -= Math.PI * 2
  else if (dy < -Math.PI) dy += Math.PI * 2
  out.t = t
  out.x = a.x + (b.x - a.x) * k
  out.z = a.z + (b.z - a.z) * k
  out.yaw = a.yaw + dy * k
  out.v = a.v + (b.v - a.v) * k
  out.indicator = b.indicator
  out.brake = b.brake
  return out
}
