// Going round a stopped blocker (vehicle core, lib/traffic-core/vehicles.mjs; docs/traffic-vehicles.md「绕行」).
//
// A vehicle stopped right behind something that is not about to move — a player or other foreign obstacle in
// the lane, a pulled-over taxi, a bus at its stop, a held or stuck vehicle — waits a few seconds, then:
//   1. changes to a neighbouring lane of the same road when the gap there is safe (also from standstill), or
//   2. otherwise swerves out round it — on whichever side needs the smaller sideways move (left into the next lane
//      or the oncoming half, right only into a same-way lane or a short nudge to the kerb), passes at walking pace
//      and swings back in front of it, but only when the stretch beyond the blocker is free, the whole manoeuvre
//      stays before the next stop line and the corridor (oncoming traffic included) is clear for the time it takes.
// A blocker that also sits across the neighbouring lane (a car parked askew over the lane line) does not count as
// a reason to change into that lane: the vehicle would only stop behind it again and swap back.
// Normal queues (red light, give way, crosswalk, full junction exit) are never bypassed.
// While swerving the vehicle is published as an obstacle (`swervers`) so oncoming and following traffic stop
// for it, and its own leader / obstacle checks use its lateral offset (the blocker drops out of its lane).

const WAIT_OBSTACLE = 3 // s stopped behind a foreign obstacle before going round
const WAIT_VEHICLE = 4 // s stopped behind a blocking vehicle
const NEAR = 12 // m: blocker must be this close (bumper to bumper)
const SIDE_MOVE = 1.6 // s to swing out / back in
const PASS_SPEED = 5 // m/s while out of the lane
const MAX_OFFSET = 4.2 // m: farthest swerve out to the left on a one-lane road / to the right into a same-way lane
const MAX_OFFSET_LANES = 5.6 // m: farthest swerve to the left when there is a same-way lane on that side
const KERB_NUDGE = 1.3 // m: farthest swerve to the right when there is no lane on that side (kerb lane)
const MARGIN = 0.5 // m clearance beside the blocker

const smooth = u => {
  const t = Math.min(1, Math.max(0, u))
  return t * t * (3 - 2 * t)
}

/** A stopped leader that is not part of a normal queue (it will not move off when the light / gap allows). */
export function isBlocker(l) {
  if (!l || l.v > 0.3) return false
  if (l.pullOver?.stage === 'stopped' || l.hold) return true
  if (l.waitKind === 'obstacle' || l.waitKind === 'route') return true
  if (l.bp?.wait > 0) return true // itself waiting to get round a blocker: the queue behind it may change lane
  return l.intent === 'stop' && !l.waitKind && l.stoppedFor > 10
}

/**
 * Bypass helpers bound to one simulation. `vehicles` is the sim's live list; `gapSafe(vehicle, lane)` the
 * MOBIL safety check; `R` the rule table (laneChangeSignal, laneChangeDuration, minGap).
 */
export function createBypass({vehicles, gapSafe, R}) {
  /** Vehicles currently out of their lane, as obstacles for everybody else (rebuilt each step). */
  const swervers = []

  const near = []
  /** Swerving vehicles within 70 m of `vehicle` (its look-ahead), or null: a cheap pre-filter for obstacleAhead. */
  function nearSwervers(vehicle) {
    if (!swervers.length) return null
    near.length = 0
    for (const o of swervers)
      if (o.vehicle !== vehicle && (o.x - vehicle.x) ** 2 + (o.z - vehicle.z) ** 2 < 4900) near.push(o)
    return near.length ? near : null
  }

  function collect() {
    swervers.length = 0
    for (const v of vehicles)
      if (v.bp?.stage) swervers.push({x: v.x, z: v.z, r: v.width / 2, half: v.length / 2, vehicle: v})
  }

  /** Half the sideways extent of a foreign obstacle across our lane: a car parked askew is wider than its width. */
  function sideHalf(vehicle, o) {
    const r = o.r ?? 0.5
    if (o.hx === undefined || o.hz === undefined) return r
    const cross = Math.abs(o.hx * vehicle.hz - o.hz * vehicle.hx)
    const dot = Math.abs(o.hx * vehicle.hx + o.hz * vehicle.hz)
    return Math.max(r, cross * (o.half ?? r) + dot * r)
  }

  /** Sideways offsets (m, + right) that clear the blocker, smallest move first; empty when neither side works. */
  function offsetsFor(vehicle, lane, blockerLat, blockerHalfWidth) {
    const need = vehicle.width / 2 + blockerHalfWidth + MARGIN
    const left = Math.min(blockerLat - need, -0.8)
    const right = Math.max(blockerLat + need, 0.8)
    const hasLeft = Boolean(lane.siblings?.[lane.idx - 1])
    const hasRight = Boolean(lane.siblings?.[lane.idx + 1])
    const out = []
    if (-left <= (hasLeft ? MAX_OFFSET_LANES : MAX_OFFSET)) out.push(left)
    if (right <= (hasRight ? MAX_OFFSET : KERB_NUDGE)) out.push(right)
    return out.sort((a, b) => Math.abs(a) - Math.abs(b))
  }

  /** The foreign blocker also stands in `target` (a lane of the same road): changing into it gets nowhere. */
  function blocksLane(vehicle, lane, target, blocker) {
    const dLat = (target.offset ?? 0) - (lane.offset ?? 0) // target centre, metres right of ours
    return Math.abs(blocker.lat - dLat) < vehicle.width / 2 + blocker.half + MARGIN
  }

  /** Nothing in the side corridor [0, len] at `off`, oncoming traffic included for `secs` seconds. */
  function corridorClear(vehicle, off, len, secs, skip = null) {
    const rx = -vehicle.hz,
      rz = vehicle.hx
    for (const o of vehicles) {
      if (o === vehicle || o === skip) continue
      const dx = o.x - vehicle.x,
        dz = o.z - vehicle.z
      if (dx * dx + dz * dz > 200 * 200) continue
      if (vehicle.y != null && o.y != null && Math.abs(vehicle.y - o.y) > 2.5) continue
      const along = dx * vehicle.hx + dz * vehicle.hz
      const lat = dx * rx + dz * rz
      const oncoming = o.v > 0.5 && o.hx * vehicle.hx + o.hz * vehicle.hz < -0.3
      const reach = len + (oncoming ? o.v * secs + 15 : 3) + o.length / 2
      if (along < -vehicle.length - o.length / 2 || along > reach) continue
      if (Math.abs(lat - off) < (o.width + vehicle.width) / 2 + (oncoming ? 1 : 0.3)) return false
    }
    return true
  }

  function startLaneChange(vehicle, lane, target) {
    vehicle.lc = {
      stage: 'signal',
      from: lane,
      to: target,
      dir: target.idx < lane.idx ? -1 : 1,
      t: 0,
      signal: R.laneChangeSignal,
      duration: (R.laneChangeDuration[0] + R.laneChangeDuration[1]) / 2,
      mandatory: true,
      bypass: true,
    }
  }

  /**
   * One tick for `vehicle`. `hit` = obstacleAhead() result ({dist, obstacle, lat}), `leader` = leaderOf() result.
   * Returns true while the vehicle is out of its lane (the caller caps speed and sets the indicator).
   */
  function step(vehicle, {hit, leader, dt, time}) {
    if (!vehicle.bp) vehicle.bp = {wait: 0, stage: null}
    const bp = vehicle.bp
    if (bp.stage) return advance(vehicle, bp, dt)
    const lane = vehicle.edge
    // Who is in the way, how far its front is (from our front, along our lane) and where it sits sideways.
    let blocker = null
    if (
      vehicle.v < 0.5 &&
      lane.type === 'lane' &&
      !vehicle.lc &&
      !(vehicle.curbOut > 0) &&
      !(vehicle.noOvertake > time)
    ) {
      const l = leader?.vehicle
      if (hit && hit.dist < NEAR && !(hit.obstacle.v > 0.5) && !hit.obstacle.vehicle) {
        const reach = hit.obstacle.half ?? hit.obstacle.r
        blocker = {
          wait: WAIT_OBSTACLE,
          front: hit.dist + 1 + 2 * reach,
          lat: hit.lat ?? 0,
          half: sideHalf(vehicle, hit.obstacle),
          foreign: true,
        }
      } else if (l && leader.gap < NEAR && l.edge === lane && isBlocker(l) && l.pullOver?.stage !== 'depart') {
        blocker = {wait: WAIT_VEHICLE, front: l.s - vehicle.s, lat: l.lateral ?? 0, half: l.width / 2, vehicle: l}
      }
    }
    // A bus / taxi heading for a stop just past the blocker keeps its place in the queue.
    const po = vehicle.pullOver
    if (blocker && po && (po.stage !== 'approach' || (po.dist(vehicle) ?? Infinity) < blocker.front + 25))
      blocker = null
    if (!blocker) {
      bp.wait = 0
      return false
    }
    bp.wait += dt
    if (bp.wait < blocker.wait) return false

    // 1. Another lane of the same road.
    if (lane.siblings?.length > 1 && lane.len - vehicle.s > 10 && vehicle.s > vehicle.length + 1) {
      for (const dir of [-1, 1]) {
        const target = lane.siblings[lane.idx + dir]
        if (!target || (target.busOnly && vehicle.kind !== 'bus') || !gapSafe(vehicle, target)) continue
        if (blocker.foreign && blocksLane(vehicle, lane, target, blocker)) continue
        startLaneChange(vehicle, lane, target)
        bp.wait = 0
        return false
      }
    }
    // 2. Swerve round it (smaller sideways move first), back in before the next stop line.
    if (blocker.vehicle?.bp?.wait > 0) return false // a queue of blockers: only lane changes get past that
    const end = vehicle.s + blocker.front + vehicle.length + 3
    const limit = lane.junction && lane.stopS != null ? lane.stopS : lane.len
    if (end + 5 > limit) return false
    for (const hitX of lane.crossings ?? []) if (hitX.s > vehicle.s && hitX.s < end + 3) return false
    for (const o of lane.occ)
      if (o !== vehicle && o !== blocker.vehicle && o.s > vehicle.s + blocker.front - 0.5 && o.s - o.length < end + 2)
        return false
    const len = end - vehicle.s
    const off = offsetsFor(vehicle, lane, blocker.lat, blocker.half).find(o =>
      corridorClear(vehicle, o, len, len / PASS_SPEED + 2 * SIDE_MOVE, blocker.vehicle),
    )
    if (off === undefined) return false
    Object.assign(bp, {stage: 'out', off, end, edge: lane, t: 0, rear: vehicle.s + blocker.front - vehicle.length})
    bp.blocker = blocker.vehicle ?? null
    return true
  }

  function advance(vehicle, bp, dt) {
    bp.t += dt
    if (bp.stage === 'out') {
      vehicle.lateral = bp.off * smooth(bp.t / SIDE_MOVE)
      // Something appeared in the corridor before we got alongside: go back in behind the blocker.
      if (vehicle.s < bp.rear && !corridorClear(vehicle, bp.off, bp.end - vehicle.s, 3, bp.blocker)) back(bp)
      else if (bp.t >= SIDE_MOVE) bp.stage = 'pass'
    } else if (bp.stage === 'pass') {
      vehicle.lateral = bp.off
      if (vehicle.edge !== bp.edge || vehicle.s >= bp.end) back(bp)
    } else {
      vehicle.lateral = bp.from * (1 - smooth(bp.t / SIDE_MOVE))
      if (bp.t >= SIDE_MOVE) {
        vehicle.lateral = 0
        vehicle.bp = {wait: 0, stage: null}
        return false
      }
    }
    return true

    function back(b) {
      b.stage = 'back'
      b.from = vehicle.lateral
      b.t = 0
    }
  }

  /** True when `other` (same lane) is far enough sideways from a swerving `vehicle` to be passed. */
  function beside(vehicle, other) {
    return (
      vehicle.bp?.stage != null &&
      Math.abs((other.lateral ?? 0) - vehicle.lateral) > (other.width + vehicle.width) / 2 + 0.2
    )
  }

  /** Indicator while out of the lane: towards the side we swerve to, the other way while swinging back in. */
  function indicator(vehicle) {
    const out = vehicle.bp.off < 0 ? 'left' : 'right'
    if (vehicle.bp.stage !== 'back') return out
    return out === 'left' ? 'right' : 'left'
  }

  return {swervers, nearSwervers, collect, step, beside, indicator, PASS_SPEED}
}
