import {createTrack, type VehiclePose} from './carpool/seats'
import {createPoseBuffer, createSyncClock, type PoseBuffer, type PosePoint} from './net-smooth'
import {createCorrection, type Correction} from './net-correction'
import type {Player, Pose} from './net-players'

export const kindOf = (p: Pose) =>
  p.vk || (p.bike && p.bike !== 'heli' ? (p.bike === 'bicycle' ? 'bicycle' : 'bike') : '')

type Source = {
  player: Player
  lastTick?: number
  buffer?: PoseBuffer
  legacy?: ReturnType<typeof createTrack>
  kind: string
  crew?: string
  seat: number
  sampledAt: number
  sample: PosePoint | null
  vehicleAt: number
  vehicle?: VehiclePose
  correction?: Correction
}

// 入包时维护成员关系。模型名额只决定谁画车，不决定谁提供车身轨迹。
function preferred(members: Set<Source>, visible?: ReadonlyMap<string, unknown>) {
  let best: Source | undefined
  for (const s of members) {
    if (visible && !visible.has(s.player.id)) continue
    if (!best || s.seat < best.seat) best = s
    if (best.seat === 0) break
  }
  return best
}

/** One room clock, one render cursor per actor. No per-frame pass over the roster. */
export function createRemoteFrame(visible: ReadonlyMap<string, unknown>) {
  const clock = createSyncClock()
  const sources = new Map<string, Source>()
  const crews = new Map<string, Set<Source>>()
  let frame = 0,
    now = 0,
    dt = 0,
    estimate = 0,
    jitter = 0

  function detach(s: Source) {
    if (!s.crew) return
    const group = crews.get(s.crew)
    group?.delete(s)
    if (!group?.size) crews.delete(s.crew)
    s.crew = undefined
  }
  function remove(id: string) {
    const s = sources.get(id)
    if (s) detach(s)
    sources.delete(id)
  }
  // 无 tick 的兼容包可更新位置，但不能抹掉本次入场的乱序水位。
  function accepts(id: string, k?: number) {
    return k === undefined || (Number.isFinite(k) && k >= (sources.get(id)?.lastTick ?? 0))
  }
  function receive(player: Player, at: number, reset = false) {
    const id = player.id,
      kind = kindOf(player),
      crew = kind ? player.vh : undefined
    let s = sources.get(id)
    if (!s) {
      s = {player, kind, seat: 0, sampledAt: -1, sample: null, vehicleAt: -1}
      sources.set(id, s)
    }
    if (reset || s.kind !== kind || s.crew !== crew || !!s.buffer !== (player.k !== undefined)) {
      // Do not blend parked/foot coordinates into a newly mounted vehicle.
      s.buffer?.clear()
      s.legacy = undefined
      s.vehicle = undefined
      s.correction = undefined
      s.sampledAt = s.vehicleAt = -1
    }
    if (s.crew !== crew) {
      detach(s)
      if (crew) {
        let group = crews.get(crew)
        if (!group) {
          group = new Set()
          crews.set(crew, group)
        }
        group.add(s)
        s.crew = crew
      }
    }
    s.seat = player.vs ?? 0
    s.kind = kind
    const k = player.k
    if (k !== undefined) {
      s.lastTick = k
      clock.receive(k, at)
      s.legacy = undefined
      s.buffer ??= createPoseBuffer()
      const buffer = s.buffer
      buffer.receive(
        k,
        {
          x: player.x,
          y: player.y,
          z: player.z,
          yaw: player.yaw,
          v: player.v,
          bx: player.bx,
          bz: player.bz,
          byaw: player.byaw,
          vo: player.vo,
          riding: !!kind,
        },
        at,
      )
    } else {
      s.buffer = undefined
      if (kind) {
        // Pre-tick servers: the track is in local milliseconds, never server epoch time.
        s.legacy ??= createTrack()
        const track = s.legacy
        track.push(at, {x: player.bx, y: player.y + (player.vo ?? 0), z: player.bz, yaw: player.byaw})
      }
    }
  }
  function begin(time: number, seconds: number) {
    frame++
    now = time
    dt = seconds
    estimate = clock.estimate(now)
    jitter = clock.jitterTicks()
  }
  function sample(s: Source) {
    if (s.sampledAt === frame) return s.sample
    const b = s.buffer
    // A reappearing model has history but no continuity with its old render cursor.
    if (b && s.sampledAt >= 0 && s.sampledAt !== frame - 1) b.resetPlayback()
    s.sampledAt = frame
    const head = b?.advance(now, estimate, jitter)
    s.sample = b && head !== undefined ? b.at(head) : null
    return s.sample
  }
  function vehicleOf(s: Source) {
    if (s.vehicleAt === frame && s.vehicle) return s.vehicle
    const p = s.player,
      fresh = !s.vehicle || s.vehicleAt !== frame - 1
    s.vehicle ??= {x: p.bx, y: p.y + (p.vo ?? 0), z: p.bz, yaw: p.byaw, pitch: 0, lean: 0, speed: p.v}
    const v = s.vehicle
    const x = v.x,
      y = v.y,
      z = v.z
    const point = sample(s)
    if (point) {
      s.correction ??= createCorrection()
      const correction = s.correction
      if (fresh) correction.clear()
      correction.apply(dt, {x: point.bx, y: point.y + point.vo, z: point.bz, yaw: point.byaw, v: point.v}, v)
    } else if (!s.legacy?.sample(now, v)) return undefined
    const dx = v.x - x,
      dz = v.z - z,
      run = Math.hypot(dx, dz)
    if (!fresh && run > 0.01 && run < 5) {
      const ahead = -Math.sin(v.yaw) * dx - Math.cos(v.yaw) * dz
      const slope = Math.atan2((v.y - y) * Math.sign(ahead || 1), run)
      v.pitch += (Math.max(-0.4, Math.min(0.4, slope)) - v.pitch) * (1 - Math.exp(-6 * dt))
    }
    if (fresh) {
      v.pitch = 0
      v.lean = p.vl ?? 0
    } else v.lean += ((p.vl ?? 0) - v.lean) * (1 - Math.exp(-12 * dt))
    v.speed = point?.v ?? p.v
    s.vehicleAt = frame
    return v
  }
  function owner(vh: string) {
    const group = crews.get(vh)
    return group && preferred(group)
  }
  function vehicle(vh: string) {
    const s = owner(vh)
    return s && vehicleOf(s)
  }
  function craft(p: Player) {
    const s = p.vh ? owner(p.vh) : sources.get(p.id)
    return s?.kind ? vehicleOf(s) : undefined
  }
  function draws(p: Player) {
    if (!p.vh) return true
    const members = crews.get(p.vh)
    return !!members && preferred(members, visible)?.player === p
  }
  function vehicles() {
    const list = []
    for (const members of crews.values()) {
      const s = preferred(members)
      if (!s) continue
      const p = s.player,
        v = s.vehicleAt === frame ? s.vehicle : undefined
      list.push({
        to: p.id,
        name: p.name,
        seats: p.vk === 'car' ? 4 : 2,
        taken: members.size,
        speed: p.v,
        x: v?.x ?? p.bx,
        y: v?.y ?? p.y + (p.vo ?? 0),
        z: v?.z ?? p.bz,
      })
    }
    return list
  }
  return {
    begin,
    accepts,
    receive,
    remove,
    craft,
    draws,
    vehicle,
    vehicles,
    sourceId: (vh: string) => owner(vh)?.player.id,
    pose(id: string) {
      const s = sources.get(id)
      return s ? sample(s) : null
    },
    clear() {
      sources.clear()
      crews.clear()
      clock.reset()
      frame = 0
    },
  }
}

// Stable bounded insertion: keep only K nearest candidates, preserving roster order on ties.
// This also avoids allocating/sorting an N-element array whenever a player joins or leaves.
export function createVisibleSelection(limit: number) {
  const ids: string[] = [],
    dist = new Float64Array(limit),
    selected = new Set<string>()
  return (records: ReadonlyMap<string, Player>, local: Pose, pin?: string) => {
    let n = 0
    for (const p of records.values()) {
      const dx = p.x - local.x,
        dz = p.z - local.z
      const d = p.id === pin ? -1 : dx * dx + dz * dz
      if (n === limit && d >= dist[limit - 1]) continue
      let i = n < limit ? n++ : limit - 1
      while (i > 0 && d < dist[i - 1]) {
        dist[i] = dist[i - 1]
        ids[i] = ids[i - 1]
        i--
      }
      dist[i] = d
      ids[i] = p.id
    }
    selected.clear()
    for (let i = 0; i < n; i++) selected.add(ids[i])
    ids.length = n
    return selected
  }
}
