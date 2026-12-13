import {CAR_SCALE} from '../drive/scale.ts'
import {clampOutsideShizijieNoPedZone, isInShizijieNoPedZone} from '../shizijie-zone.ts'
import {type Solid, nearStatic, pickups, staticSolids} from './contact.ts'
import {type CornerPose, approachSpeed, cornerLeg, cornerPose, cornerSpeed} from './corner-path.ts'
import type {Pose} from './knock.ts'
import {contactPose} from './lane-surface.ts'
import {
  type Blocker,
  type Frame,
  NOTICE,
  SIDE_ROOM,
  SLOW_BUS_RESUME,
  SLOW_BUS_SPEED,
  STANDING_FOR,
  STANDING_SPEED,
  type Span,
  spanOf,
  wayFree,
  waysPast,
} from './overtake.ts'
import {
  CORNER_BRAKE,
  CORNER_LATERAL,
  CORNER_MAX_LEG,
  CORNER_MIN_SPEED,
  CORNER_RADIUS,
  CORNER_RECHECK_S,
  CORNER_SHRINK,
  type CornerLegs,
  WRONG_WAY_LATERAL_OFFSET,
  isSafeWalkSurface,
  offRoad,
  trackHeight,
  turnBy,
} from './sim-shared.ts'
import {type Actor, type Track, WALK_OFFSET} from './sim-types.ts'
import type {Traffic} from './sim.ts'
export function parkingHits(this: Traffic, track: Track, swept = true) {
  const cache = swept ? this.clearance : this.parked,
    cached = cache.get(track)
  if (cached?.revision === pickups.revision) return cached.hits
  const hits: {solid: Solid; dist: number}[] = [],
    seen = new Set<Solid>(),
    half = (track.width ?? 3) / 2
  const inspect = (solid: Solid) => {
    if (seen.has(solid)) return
    seen.add(solid)
    const east = solid.x - track.start.x,
      south = solid.z - track.start.z
    const dist = east * track.dx + south * track.dz,
      side = south * track.dx - east * track.dz - track.offset
    const cosine = Math.cos(solid.yaw - track.yaw),
      sine = Math.sin(solid.yaw - track.yaw)
    const middle = dist - track.length / 2
    const reach = track.length / 2 + (swept ? 2.12 * CAR_SCALE : 0)
    if (
      Math.abs(middle) > reach + solid.halfLength * Math.abs(cosine) + solid.halfWidth * Math.abs(sine) ||
      Math.abs(side) > half + solid.halfLength * Math.abs(sine) + solid.halfWidth * Math.abs(cosine) ||
      Math.abs(middle * cosine - side * sine) > solid.halfLength + reach * Math.abs(cosine) + half * Math.abs(sine) ||
      Math.abs(middle * sine + side * cosine) > solid.halfWidth + reach * Math.abs(sine) + half * Math.abs(cosine) ||
      Math.abs(solid.y - trackHeight(track, dist)) > 1.5
    )
      return
    hits.push({solid, dist})
  }
  const steps = Math.ceil(track.length / 6)
  for (let step = 0; step <= steps; step++) {
    const along = (track.length * step) / steps
    pickups.near(
      track.start.x + track.dx * along - track.dz * track.offset,
      track.start.z + track.dz * along + track.dx * track.offset,
      inspect,
    )
  }
  hits.sort((a, b) => a.dist - b.dist)
  cache.set(track, {revision: pickups.revision, hits})
  return hits
}
export function hasParkingHitInRange(this: Traffic, track: Track, minDist: number, maxDist: number) {
  const hits = this.parkingHits(track)
  for (let i = 0; i < hits.length; i++) {
    const d = hits[i].dist
    if (d >= minDist && d < maxDist) return true
    if (d >= maxDist) break
  }
  return false
}
export function cornerLegsFor(this: Traffic, a: Track, b: Track, kind: 'car' | 'scooter'): CornerLegs {
  let byNext = this.cornerLegs.get(a)
  if (!byNext) {
    byNext = new Map()
    this.cornerLegs.set(a, byNext)
  }
  const both = byNext.get(b)
  const known = both?.[kind]
  if (known && this.time < known.checkAt) return known
  const leg = cornerLeg(a, b, CORNER_RADIUS[kind], CORNER_MAX_LEG[kind])
  let legA = 0,
    legB = 0,
    unknown = false
  // A rounded corner cuts inside the old one: keep it only where it stays on road the lanes already use.
  const probe = this.cornerProbe
  const nearQuiet = Boolean(a.nearQuietZone || b.nearQuietZone)
  shrink: for (const share of CORNER_SHRINK) {
    if (leg * share < 0.4) break
    const la = leg * share,
      lb = leg * share
    for (let i = 1; i <= 5; i++) {
      const along = -la + ((la + lb) * i) / 6
      if (!cornerPose(a, a.offset, la, b, b.offset, lb, along, probe)) continue
      if (nearQuiet && this.isPointQuiet(probe.x, probe.z)) continue shrink
      if (!this.surfaceAt) continue
      const kinds = this.surfaceAt(probe.x, probe.z)
      if (!kinds) {
        unknown = true
        continue
      }
      if (!offRoad(kinds)) continue
      const lane = along < 0 ? a : b,
        d = along < 0 ? a.length + along : along
      const before = this.surfaceAt(
        lane.start.x + lane.dx * d - lane.dz * lane.offset,
        lane.start.z + lane.dz * d + lane.dx * lane.offset,
      )
      if (!offRoad(before)) continue shrink
    }
    legA = la
    legB = lb
    break
  }
  // Where the first lane ends at a stop line the curve starts at the line, so nobody waits half turned.
  if (legA > 0 && (a.signalControlled || (!a.isJunctionInternal && b.isJunctionInternal))) legA = Math.min(legA, 1.2)
  // Tightest bend of the curve as drawn: the speed through it is set by this, not by the nominal radius.
  let bend = 0
  if (legA > 0)
    for (let i = 0; i <= 8; i++)
      if (cornerPose(a, a.offset, legA, b, b.offset, legB, -legA + ((legA + legB) * i) / 8, probe))
        bend = Math.max(bend, Math.abs(probe.kappa))
  const out = {
    legA,
    legB,
    radius: bend > 1e-6 ? 1 / bend : Infinity,
    checkAt: unknown || !this.surfaceAt ? this.time + CORNER_RECHECK_S : Infinity,
  }
  if (both) both[kind] = out
  else byNext.set(b, kind === 'car' ? {car: out} : {scooter: out})
  return out
}
/** IDOK-731: pose on the rounded corner around `dist` on `track` from `prev` or into `next`; false on the straight. */
export function cornerPoseFor(
  this: Traffic,
  kind: Actor['kind'],
  track: Track,
  dist: number,
  extra: number,
  prev: Track | undefined,
  next: Track | undefined,
  out: CornerPose,
) {
  if (kind === 'person' || track.walk) return false
  if (next && next !== track && !next.walk && next.from === track.to && dist > track.length - CORNER_MAX_LEG[kind]) {
    const legs = this.cornerLegsFor(track, next, kind)
    if (
      cornerPose(track, track.offset + extra, legs.legA, next, next.offset + extra, legs.legB, dist - track.length, out)
    )
      return true
  }
  if (prev && prev !== track && !prev.walk && prev.to === track.from && dist < CORNER_MAX_LEG[kind]) {
    const legs = this.cornerLegsFor(prev, track, kind)
    if (cornerPose(prev, prev.offset + extra, legs.legA, track, track.offset + extra, legs.legB, dist, out)) return true
  }
  return false
}
/** IDOK-731: speed this vehicle may still carry here so that the next corner stays within its sideways grip. */
export function cornerSpeedCap(this: Traffic, actor: Actor, track: Track) {
  if (actor.kind === 'person') return Infinity
  const kind = actor.kind
  let cap = Infinity
  const next = this.cornerNext(actor, track)
  if (next && next.from === track.to && !next.walk) {
    const legs = this.cornerLegsFor(track, next, kind)
    if (legs.legA > 0) {
      const corner = Math.max(CORNER_MIN_SPEED, cornerSpeed(legs.radius, CORNER_LATERAL[kind]))
      cap = approachSpeed(corner, track.length - legs.legA - actor.dist, CORNER_BRAKE)
    }
  }
  const prev = this.cornerPrev(actor, track)
  if (prev && prev.to === track.from && !prev.walk) {
    const legs = this.cornerLegsFor(prev, track, kind)
    if (legs.legB > 0 && actor.dist < legs.legB)
      cap = Math.min(cap, Math.max(CORNER_MIN_SPEED, cornerSpeed(legs.radius, CORNER_LATERAL[kind])))
  }
  return cap
}
export function watchVehicle(this: Traffic, vehicle: Blocker | undefined, dt: number) {
  const moved = vehicle ? Math.hypot(vehicle.x - this.lastVehicle.x, vehicle.z - this.lastVehicle.z) : NaN
  if (!(moved <= STANDING_SPEED * dt)) this.standingSince = vehicle ? this.time : Infinity
  this.lastVehicle.x = vehicle?.x ?? NaN
  this.lastVehicle.z = vehicle?.z ?? NaN
  this.standing = vehicle && this.time - this.standingSince >= STANDING_FOR ? vehicle : undefined
}
/** Road beside the lane that may be used to get past something: the drawn carriageway, or the lanes of this street where that has not loaded. */
export function openRoad(this: Traffic, track: Track, x: number, z: number) {
  if (track.nearQuietZone && this.isPointQuiet(x, z)) return false
  const kinds = this.surfaceAt?.(x, z)
  if (kinds?.length) return kinds.includes(0) && !kinds.includes(1) && !kinds.includes(4) && !kinds.includes(6)
  const side = (z - track.start.z) * track.dx - (x - track.start.x) * track.dz
  const within = (offset: number, width?: number) => Math.abs(side - offset) <= (width ?? 3) / 2
  if (within(track.offset, track.width)) return true
  for (const lane of this.exits.get(track.from) ?? [])
    if (!lane.walk && lane.to === track.to && within(lane.offset, lane.width)) return true
  for (const lane of this.exits.get(track.to) ?? [])
    if (!lane.walk && lane.to === track.from && within(-lane.offset, lane.width)) return true
  return false
}
/** A bus in the way: dwelling, standing, or (IDOK-900) crawling on its own along our heading; never one held by a light. */
export function busBlocks(this: Traffic, bus: Solid, actor: Actor, frame: Frame) {
  if ((bus.x - actor.x) ** 2 + (bus.z - actor.z) ** 2 > 30 * 30) return false
  if (bus.isDwelling) return true
  if (actor.track.signalControlled) return false
  const along =
    (frame.reverse ? -1 : 1) * ((bus.ux ?? Math.sin(bus.yaw)) * frame.dx + (bus.uz ?? Math.cos(bus.yaw)) * frame.dz)
  return (bus.speed ?? 0) < (bus.crawling && along > 0.93 ? SLOW_BUS_SPEED : 0.2)
}
/** What stands in this actor's way: the player's vehicle, or one left on its lane. */
export function findStanding(this: Traffic, actor: Actor, frame: Frame): {blocker: Blocker; span: Span} | undefined {
  const {track} = actor
  const hasPickup =
    pickups.hasNearby(actor.x, actor.z) || pickups.hasNearby(actor.x + frame.dx * 16, actor.z + frame.dz * 16)
  let hasStoppedBus = false
  for (let b = 0; b < this.stepBuses.length; b++) {
    const bus = this.stepBuses[b]
    if (this.busBlocks(bus, actor, frame)) {
      hasStoppedBus = true
      break
    }
  }
  if (!this.standing && !hasStoppedBus && !hasPickup) return undefined
  let found: {blocker: Blocker; span: Span} | undefined
  const consider = (blocker: Blocker) => {
    if (Math.abs(blocker.y - actor.y) > 2) return
    const span = spanOf(blocker, actor.x, actor.z, frame)
    const gap = span.along - span.halfAlong - actor.halfLength
    if (span.along < 0 || gap > NOTICE || gap < -0.5 || Math.abs(span.side) >= span.halfSide + actor.halfWidth + 0.15)
      return
    if (!found || span.along < found.span.along) found = {blocker, span}
  }
  if (this.standing) consider(this.standing)
  if (hasStoppedBus) {
    for (let b = 0; b < this.stepBuses.length; b++) {
      const bus = this.stepBuses[b]
      if (this.busBlocks(bus, actor, frame)) consider(bus)
    }
  }
  if (hasPickup) for (const {solid} of this.parkingHits(track, false)) consider(solid)
  return found
}
/** Looks for a free way around a standing vehicle and returns the span to steer by while one is being passed. */
export function steerAround(this: Traffic, actor: Actor, frame: Frame): Span | undefined {
  const pass = actor.overtake
  if (pass) {
    const span = spanOf(pass.blocker, actor.x, actor.z, frame)
    const busBlocker = (pass.blocker as Solid).isBus === true
    const gone = busBlocker
      ? !(pass.blocker as Solid).isDwelling &&
        ((pass.blocker as Solid).speed ?? 0) > SLOW_BUS_RESUME &&
        span.along - span.halfAlong - actor.halfLength > 1.5
      : pass.blocker !== this.standing && !pickups.hasNearby(pass.blocker.x, pass.blocker.z)
    let keep = !gone && span.along > -(span.halfAlong + actor.halfLength + 1) && span.along < NOTICE + 10
    // Still behind it: give up when the way closes, say for someone coming the other way.
    if (keep && span.along - span.halfAlong - actor.halfLength > 1.5 && this.time >= (actor.overtakeCheckAt ?? 0)) {
      actor.overtakeCheckAt = this.time + 0.4
      keep = this.canPass(
        actor,
        frame,
        pass.blocker,
        span,
        span.side + pass.side * (span.halfSide + actor.halfWidth + SIDE_ROOM),
      )
    }
    if (keep) return span
    actor.overtake = undefined
  }
  if (actor.overtakeCheckAt !== undefined && this.time < actor.overtakeCheckAt) return
  const found = this.findStanding(actor, frame)
  if (!found) return
  actor.overtakeCheckAt = this.time + 0.4
  // Whoever stands in front of a red light is queueing, not blocking the road.
  const track = actor.track
  if (!actor.wrongWay && this.signal.has(track.to) && this.phase(track) !== 'green' && track.length - actor.dist < 40)
    return
  for (const {side, shift} of waysPast(found.span, actor.halfWidth))
    if (this.canPass(actor, frame, found.blocker, found.span, shift)) {
      actor.overtake = {blocker: found.blocker, side}
      return found.span
    }
}
export function canPass(this: Traffic, actor: Actor, frame: Frame, blocker: Blocker, span: Span, shift: number) {
  if (Math.abs(shift) > 4.2) return false
  const {track} = actor,
    way = frame.reverse ? -1 : 1
  const open = (along: number, side: number) => {
    const x = actor.x + way * along * frame.dx - side * frame.dz,
      z = actor.z + way * along * frame.dz + side * frame.dx
    let clear = true
    if (nearStatic(x, z))
      staticSolids(x, z, solid => {
        if (solid === blocker || Math.abs(solid.y - actor.y) > 2) return
        const dx = x - solid.x,
          dz = z - solid.z,
          cosine = Math.cos(solid.yaw),
          sine = Math.sin(solid.yaw)
        if (
          Math.abs(dx * cosine - dz * sine) < solid.halfWidth + 0.25 &&
          Math.abs(dx * sine + dz * cosine) < solid.halfLength + 0.25
        )
          clear = false
      })
    return clear && this.openRoad(track, x, z)
  }
  return wayFree(span, shift, actor.halfWidth, actor.halfLength, open, visit => {
    for (const other of this.actors) {
      if (
        other === actor ||
        other.leaving ||
        Math.abs(other.y - actor.y) > 2 ||
        Math.abs(other.x - actor.x) > 90 ||
        Math.abs(other.z - actor.z) > 90
      )
        continue
      const at = spanOf(other, actor.x, actor.z, frame)
      visit(
        at.along,
        at.side,
        at.halfAlong,
        at.halfSide,
        other.speed * way * (Math.sin(other.yaw) * frame.dx + Math.cos(other.yaw) * frame.dz),
      )
    }
    for (let b = 0; b < this.stepBuses.length; b++) {
      const bus = this.stepBuses[b]
      if (
        bus === blocker ||
        Math.abs(bus.y - actor.y) > 2.5 ||
        Math.abs(bus.x - actor.x) > 90 ||
        Math.abs(bus.z - actor.z) > 90
      )
        continue
      const at = spanOf(bus, actor.x, actor.z, frame)
      const bSpd = bus.speed ?? 0
      visit(
        at.along,
        at.side,
        at.halfAlong,
        at.halfSide,
        bSpd * way * (Math.sin(bus.yaw) * frame.dx + Math.cos(bus.yaw) * frame.dz),
      )
    }
  })
}
/** Where a thrown rider rides on from: the nearest place of its lane, off-centre by as much as it was thrown aside. */
export function rejoin(this: Traffic, actor: Actor): Pose {
  const {x, z} = actor
  for (let hop = 0; hop < 4; hop++) {
    const track = actor.track,
      along = (x - track.start.x) * track.dx + (z - track.start.z) * track.dz
    const next =
      !actor.wrongWay && along > track.length
        ? (this.exits.get(track.to) ?? []).find(
            lane =>
              !lane.walk &&
              lane.kind === track.kind &&
              lane.to !== track.from &&
              lane.street === track.street &&
              lane.dx * track.dx + lane.dz * track.dz > 0.7 &&
              this.usable(lane),
          )
        : undefined
    if (next) {
      actor.track = next
      continue
    }
    actor.dist = Math.max(0.01, Math.min(track.length - 0.01, along))
    break
  }
  const track = actor.track
  actor.dodge = 0
  const side = (z - track.start.z) * track.dx - (x - track.start.x) * track.dz - this.laneSide(actor)
  actor.dodge = Math.max(-3.2, Math.min(3.2, side))
  const px = track.start.x + track.dx * actor.dist - track.dz * this.laneSide(actor),
    pz = track.start.z + track.dz * actor.dist + track.dx * this.laneSide(actor)
  if (!this.openRoad(track, px, pz)) actor.dodge = 0
  actor.speed = 0
  actor.waitingFor = undefined
  actor.waitingSince = undefined
  actor.overtake = undefined
  this.position(actor)
  return {x: actor.x, y: actor.y, z: actor.z, yaw: actor.yaw}
}
/** perf: the ground under a lane actor is re-cast once it has moved this far (m, |dx|+|dz|) or after this many steps. */
const GROUND_RESAMPLE_M = 0.75
const GROUND_RESAMPLE_STEPS = 20
// Inside this radius of the player every step samples the ground exactly (curbs and steps stay crisp where people look).
const GROUND_EXACT_M = 40
const groundMemo = new WeakMap<Actor, {x: number; z: number; ref: number; off: number; n: number}>()
export function position(this: Traffic, actor: Actor) {
  const {track, dist} = actor
  if (actor.kind === 'person' && actor.dodge !== 0 && !actor.squeeze) {
    const lo = track.dodgeMin ?? -WALK_OFFSET,
      hi = track.dodgeMax ?? WALK_OFFSET
    actor.dodge = Math.max(lo, Math.min(hi, actor.dodge))
  }
  const pullingOver = actor.dutyState === 'pulling_over' || actor.dutyState === 'pulled_over'
  const encroachLat = actor.kind === 'person' || pullingOver ? 0 : (actor.encroachOffset ?? 0)
  const totalOffset = track.offset + actor.dodge + encroachLat + (actor.wrongWay ? WRONG_WAY_LATERAL_OFFSET : 0)
  const corner = this.cornerScratch
  const cornering =
    !actor.wrongWay &&
    this.cornerPoseFor(
      actor.kind,
      track,
      dist,
      totalOffset - track.offset,
      this.cornerPrev(actor, track),
      this.cornerNext(actor, track),
      corner,
    )
  actor.cornerKappa = cornering ? corner.kappa : undefined
  actor.x = cornering ? corner.x : track.start.x + track.dx * dist - track.dz * totalOffset
  actor.z = cornering ? corner.z : track.start.z + track.dz * dist + track.dx * totalOffset
  if (actor.kind !== 'person' && track.nearQuietZone && !track.inQuietZone && this.isPointQuiet(actor.x, actor.z)) {
    actor.dodge = 0
    if (actor.encroachOffset) actor.encroachOffset = 0
    const baseOff = track.offset + (actor.wrongWay ? WRONG_WAY_LATERAL_OFFSET : 0)
    actor.x = track.start.x + track.dx * dist - track.dz * baseOff
    actor.z = track.start.z + track.dz * dist + track.dx * baseOff
    actor.cornerKappa = undefined
    if (actor.wrongWay && this.isPointQuiet(actor.x, actor.z)) {
      actor.x = track.start.x + track.dx * dist - track.dz * track.offset
      actor.z = track.start.z + track.dz * dist + track.dx * track.offset
    }
  }
  if (actor.kind !== 'person') this.dutyConfig.constrainActorPosition?.(actor)
  if (
    actor.kind === 'person' &&
    ((actor.dodge !== 0 && (track.tightEdge || track.walkGraph || this.surfaceAt)) ||
      isInShizijieNoPedZone(actor.x, actor.z))
  ) {
    const ks = this.surfaceAt?.(actor.x, actor.z)
    const badSurface = track.walkGraph
      ? this.hitsMotorLane(actor.x, actor.z, 0.35) ||
        (ks !== undefined && !this.isWalkGraphPointSafe(actor.x, actor.z, ks, Boolean(track.alleySynth)))
      : (track.tightEdge && !actor.squeeze && this.hitsMotorLane(actor.x, actor.z, 0.35)) ||
        (ks !== undefined && !track.painted && !isSafeWalkSurface(ks))
    if (badSurface || isInShizijieNoPedZone(actor.x, actor.z)) {
      actor.dodge = 0
      actor.x = track.start.x + track.dx * dist - track.dz * track.offset
      actor.z = track.start.z + track.dz * dist + track.dx * track.offset
      if (isInShizijieNoPedZone(actor.x, actor.z)) {
        const [cx, cz] = clampOutsideShizijieNoPedZone(actor.x, actor.z)
        actor.x = cx
        actor.z = cz
      }
    }
  }
  const pose = track.floor
    ? contactPose(
        track,
        dist,
        undefined,
        undefined,
        undefined,
        actor.dodge + encroachLat + (actor.wrongWay ? WRONG_WAY_LATERAL_OFFSET : 0),
        this.poseScratch,
      )
    : undefined
  actor.pitch = pose ? (actor.wrongWay ? -pose.pitch : pose.pitch) : 0
  actor.roll = pose ? (actor.wrongWay ? -pose.roll : pose.roll) : 0
  const reference = pose?.y ?? trackHeight(track, dist)
  const car = actor.kind === 'car'
  const memo = this.sampleGround ? groundMemo.get(actor) : undefined
  const focus = this.groundFocus
  const far =
    focus !== undefined && (actor.x - focus.x) ** 2 + (actor.z - focus.z) ** 2 > GROUND_EXACT_M * GROUND_EXACT_M
  if (
    far &&
    memo &&
    ++memo.n < GROUND_RESAMPLE_STEPS &&
    Math.abs(actor.x - memo.x) + Math.abs(actor.z - memo.z) < GROUND_RESAMPLE_M &&
    Math.abs(reference - memo.ref) < 0.5
  ) {
    // Same patch of ground: keep the sampled offset over the baked lane height (it follows slopes between casts).
    actor.y = reference + memo.off
  } else {
    actor.y = this.sampleGround?.(actor.x, actor.z, reference, car) ?? reference
    if (actor.y !== reference && this.sampleGround) {
      // The baked reference may be below a ramp. Recheck deck eligibility at the placed height.
      for (let pass = 0; pass < 3; pass++) {
        const support = this.sampleGround(actor.x, actor.z, actor.y, car)
        if (support === undefined || support === actor.y) break
        actor.y = support
      }
    }
    if (this.sampleGround) {
      if (memo) {
        memo.x = actor.x
        memo.z = actor.z
        memo.ref = reference
        memo.off = actor.y - reference
        memo.n = 0
      } else groundMemo.set(actor, {x: actor.x, z: actor.z, ref: reference, off: actor.y - reference, n: 0})
    }
  }
  actor.yaw = actor.wrongWay
    ? Math.atan2(-track.dx, -track.dz)
    : actor.cornerKappa !== undefined
      ? corner.yaw
      : track.yaw
}
export function obbDepth(
  this: Traffic,
  ax: number,
  az: number,
  ayaw: number,
  ahw: number,
  ahl: number,
  bx: number,
  bz: number,
  byaw: number,
  bhw: number,
  bhl: number,
): number {
  const dx = ax - bx,
    dz = az - bz
  const reach = ahw + ahl + bhw + bhl
  if (dx * dx + dz * dz >= reach * reach) return 0
  const ca = Math.cos(ayaw),
    sa = Math.sin(ayaw),
    cb = Math.cos(byaw),
    sb = Math.sin(byaw)
  let minD = Infinity
  let ux = ca,
    uz = -sa
  let d =
    ahw * Math.abs(ca * ux - sa * uz) +
    ahl * Math.abs(sa * ux + ca * uz) +
    bhw * Math.abs(cb * ux - sb * uz) +
    bhl * Math.abs(sb * ux + cb * uz) -
    Math.abs(dx * ux + dz * uz)
  if (d <= 0) return 0
  if (d < minD) minD = d
  ux = sa
  uz = ca
  d =
    ahw * Math.abs(ca * ux - sa * uz) +
    ahl * Math.abs(sa * ux + ca * uz) +
    bhw * Math.abs(cb * ux - sb * uz) +
    bhl * Math.abs(sb * ux + cb * uz) -
    Math.abs(dx * ux + dz * uz)
  if (d <= 0) return 0
  if (d < minD) minD = d
  ux = cb
  uz = -sb
  d =
    ahw * Math.abs(ca * ux - sa * uz) +
    ahl * Math.abs(sa * ux + ca * uz) +
    bhw * Math.abs(cb * ux - sb * uz) +
    bhl * Math.abs(sb * ux + cb * uz) -
    Math.abs(dx * ux + dz * uz)
  if (d <= 0) return 0
  if (d < minD) minD = d
  ux = sb
  uz = cb
  d =
    ahw * Math.abs(ca * ux - sa * uz) +
    ahl * Math.abs(sa * ux + ca * uz) +
    bhw * Math.abs(cb * ux - sb * uz) +
    bhl * Math.abs(sb * ux + cb * uz) -
    Math.abs(dx * ux + dz * uz)
  if (d <= 0) return 0
  if (d < minD) minD = d
  return minD
}
export function computeStepYaw(
  this: Traffic,
  chkTrack: Track,
  dirX: number,
  dirZ: number,
  reverse: boolean,
  adv: number,
  sw: number,
  crossing: boolean,
): number {
  if (sw && adv > 1e-4 && !crossing) {
    const clampedSw = Math.max(-0.6 * adv, Math.min(0.6 * adv, sw))
    return Math.atan2(dirX * adv - chkTrack.dz * clampedSw, dirZ * adv + chkTrack.dx * clampedSw)
  }
  return reverse ? Math.atan2(-chkTrack.dx, -chkTrack.dz) : chkTrack.yaw
}
export function stepPoseBlocked(
  this: Traffic,
  actor: Actor,
  track: Track,
  dirX: number,
  dirZ: number,
  reverse: boolean,
  encroachLat: number,
  origSideways: number,
  testAdv: number,
  testSw: number,
  maxDepth = 0.03,
): boolean {
  this.guardBlocker = undefined
  const cDist = actor.dist + (reverse ? -testAdv : testAdv)
  let cTrack = track
  let pDist = cDist
  let crossing = false
  if (!reverse && cDist >= track.length) {
    if (actor.plannedExitFrom !== track.id) {
      actor.plannedExit = this.selectExitTrack(actor, track)
      actor.plannedExitFrom = track.id
    }
    if (actor.plannedExit) {
      cTrack = actor.plannedExit
      pDist = cDist - track.length
      crossing = true
    }
  } else if (!reverse && cDist < 0) {
    pDist = 0
  } else if (reverse && cDist <= 0) {
    pDist = 0
    crossing = true
  }
  const off =
    cTrack.offset + actor.dodge + (testSw - origSideways) + encroachLat + (reverse ? WRONG_WAY_LATERAL_OFFSET : 0)
  let nx = cTrack.start.x + cTrack.dx * pDist - cTrack.dz * off
  let nz = cTrack.start.z + cTrack.dz * pDist + cTrack.dx * off
  let nyaw = this.computeStepYaw(cTrack, dirX, dirZ, reverse, Math.max(0, testAdv), testSw, crossing)
  // IDOK-731: test the pose the vehicle will really take on a rounded corner.
  const corner = this.cornerScratch
  if (
    !reverse &&
    this.cornerPoseFor(
      actor.kind,
      cTrack,
      pDist,
      off - cTrack.offset,
      cTrack === track ? this.cornerPrev(actor, track) : track,
      cTrack === track ? this.cornerNext(actor, track) : undefined,
      corner,
    )
  ) {
    nyaw = corner.yaw + turnBy(cTrack.yaw, nyaw)
    nx = corner.x
    nz = corner.z
  }
  const nc = Math.floor(nx / 16),
    nr = Math.floor(nz / 16)
  const ahw = actor.halfWidth ?? (actor.kind === 'car' ? 0.77 : 0.3)
  const ahl = actor.halfLength ?? (actor.kind === 'car' ? 1.8 : 0.85)
  for (let ec = nc - 1; ec <= nc + 1; ec++)
    for (let er = nr - 1; er <= nr + 1; er++) {
      const bin = this.obstacles.get(ec * 65536 + er)
      if (!bin) continue
      for (let k = 0; k < bin.length; k++) {
        const o = bin[k]
        if (
          o === actor ||
          !('kind' in o) ||
          o.kind === 'person' ||
          o.leaving ||
          o.knock ||
          Math.abs(o.y - actor.y) > 2.2
        )
          continue
        const ohw = o.halfWidth ?? (o.kind === 'car' ? 0.77 : 0.3)
        const ohl = o.halfLength ?? (o.kind === 'car' ? 1.8 : 0.85)
        const nextDepth = this.obbDepth(nx, nz, nyaw, ahw, ahl, o.x, o.z, o.yaw, ohw, ohl)
        if (nextDepth > maxDepth) {
          const curDepth = this.obbDepth(actor.x, actor.z, actor.yaw, ahw, ahl, o.x, o.z, o.yaw, ohw, ohl)
          if (crossing || nextDepth > curDepth + 1e-4) {
            this.guardBlocker = o
            return true
          }
        }
      }
    }
  for (let b = 0; b < this.stepBuses.length; b++) {
    const bus = this.stepBuses[b]
    if (Math.abs(bus.y - actor.y) > 2.8) continue
    const nextDepth = this.obbDepth(nx, nz, nyaw, ahw, ahl, bus.x, bus.z, bus.yaw, bus.halfWidth, bus.halfLength)
    if (nextDepth > maxDepth) {
      const curDepth = this.obbDepth(
        actor.x,
        actor.z,
        actor.yaw,
        ahw,
        ahl,
        bus.x,
        bus.z,
        bus.yaw,
        bus.halfWidth,
        bus.halfLength,
      )
      if (crossing || nextDepth > curDepth + 1e-4) return true
    }
  }
  return false
}
