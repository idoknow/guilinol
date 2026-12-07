import {nearStatic, resolveContact, staticSolids} from './contact.ts'
import {WRONG_WAY_LATERAL_OFFSET} from './sim-shared.ts'
import type {Actor, Position, Track} from './sim-types.ts'
import type {Traffic} from './sim.ts'
/** Physical low-speed backing to get unstuck; returns the new `advance`. */
export function backingUnstick(
  this: Traffic,
  actor: Actor,
  person: boolean,
  reverse: boolean,
  dirX: number,
  dirZ: number,
  obstacles: Traffic['obstacles'],
  dt: number,
  advance: number,
) {
  if (
    !person &&
    !reverse &&
    advance < 1e-5 &&
    actor.unstickBackUntil !== undefined &&
    this.time < actor.unstickBackUntil &&
    actor.dist > 2.5
  ) {
    let clearBehind = true
    const backDist = 0.75 * dt
    const bx = actor.x - dirX * 1.2,
      bz = actor.z - dirZ * 1.2
    const bc = Math.floor(bx / 16),
      br = Math.floor(bz / 16)
    outerBack: for (let ec = bc - 1; ec <= bc + 1; ec++)
      for (let er = br - 1; er <= br + 1; er++) {
        const bin = obstacles.get(ec * 65536 + er)
        if (!bin) continue
        for (let k = 0; k < bin.length; k++) {
          const o = bin[k]
          if (o === actor || !('kind' in o) || o.kind === 'person') continue
          const odx = o.x - actor.x,
            odz = o.z - actor.z
          const behind = -(odx * dirX + odz * dirZ)
          const lat = Math.abs(odx * dirZ - odz * dirX)
          if (
            behind > 0 &&
            behind < actor.halfLength + o.halfLength + 1.5 &&
            lat < actor.halfWidth + o.halfWidth + 0.4
          ) {
            clearBehind = false
            break outerBack
          }
        }
      }
    if (clearBehind) advance = -backDist
    else actor.unstickBackUntil = undefined
  }
  return advance
}
/** Undo a vehicle step into a quiet zone or a static solid. True when `advanceActor` must stop here. */
export function blockVehicleMove(
  this: Traffic,
  actor: Actor,
  track: Track,
  person: boolean,
  reverse: boolean,
  advance: number,
  prevWaitingSince: number | undefined,
  camera: Position,
  visible: ((point: Position) => boolean) | undefined,
) {
  if (!person && advance > 0) {
    const pullingOver = actor.dutyState === 'pulled_over'
    const encroachLat = pullingOver ? 0 : (actor.encroachOffset ?? 0)
    const offset = track.offset + actor.dodge + encroachLat + (reverse ? WRONG_WAY_LATERAL_OFFSET : 0)
    let nextX = track.start.x + track.dx * actor.dist - track.dz * offset
    let nextZ = track.start.z + track.dz * actor.dist + track.dx * offset
    if (this.dutyConfig.constrainActorPosition) {
      const prevX = actor.x,
        prevZ = actor.z
      actor.x = nextX
      actor.z = nextZ
      this.dutyConfig.constrainActorPosition(actor)
      nextX = actor.x
      nextZ = actor.z
      actor.x = prevX
      actor.z = prevZ
    }
    if (track.nearQuietZone && !this.isPointQuiet(actor.x, actor.z) && this.isPointQuiet(nextX, nextZ)) {
      // Never allow a vehicle to cross into a campus quiet zone even if placed on a boundary-straddling track.
      const baseOff = track.offset + (reverse ? WRONG_WAY_LATERAL_OFFSET : 0)
      let cX = track.start.x + track.dx * actor.dist - track.dz * baseOff
      let cZ = track.start.z + track.dz * actor.dist + track.dx * baseOff
      if (reverse && this.isPointQuiet(cX, cZ)) {
        cX = track.start.x + track.dx * actor.dist - track.dz * track.offset
        cZ = track.start.z + track.dz * actor.dist + track.dx * track.offset
      }
      if (!this.isPointQuiet(cX, cZ)) {
        actor.dodge = 0
        if (actor.encroachOffset) actor.encroachOffset = 0
        nextX = cX
        nextZ = cZ
      } else {
        actor.speed = 0
        actor.dist += reverse ? advance : -advance
        actor.waitingSince = prevWaitingSince ?? this.time
        if (!this.dutyConfig.hiddenLifecycle && !visible?.(actor)) actor.leaving = true
        return true
      }
    }
    if (nearStatic(nextX, nextZ)) {
      const next = this.staticProbePt
      next.x = nextX
      next.y = actor.y
      next.z = nextZ
      const yaw = reverse ? Math.atan2(-track.dx, -track.dz) : track.yaw
      if (resolveContact(next, next.y, yaw, actor.halfWidth, actor.halfLength, staticSolids)) {
        actor.speed = 0
        actor.dist += reverse ? advance : -advance
        actor.waitingSince = prevWaitingSince ?? this.time
        if (
          !this.dutyConfig.hiddenLifecycle &&
          !this.isProtectedInView(actor, camera, visible) &&
          !visible?.(actor) &&
          this.time - actor.waitingSince >= 8
        ) {
          actor.leaving = true
        }
        return true
      }
    }
  }
  return false
}
/** End of its lane for a vehicle: wrong-way rider at the start, or the exit choice at the far end. True when `advanceActor` must stop here. */
export function vehicleTrackEnd(
  this: Traffic,
  actor: Actor,
  track: Track,
  reverse: boolean,
  obstacles: Traffic['obstacles'],
  prevWaitingSince: number | undefined,
  runningRed: boolean,
  camera: Position,
  visible: ((point: Position) => boolean) | undefined,
) {
  if (reverse && actor.dist <= 0) {
    const incoming = (this.entries.get(track.from) ?? []).filter(
      prev =>
        !prev.walk &&
        !prev.isJunctionInternal &&
        prev.kind === 'nonmotor' &&
        this.usable(prev) &&
        prev.from !== track.to &&
        !this.hasParkingHitInRange(prev, prev.length - 12, Infinity),
    )
    if (!incoming.length) {
      actor.dist = 0
      this.position(actor)
      if (this.dutyConfig.hiddenLifecycle) {
        actor.pendingRecycle = true
        actor.recycleHeadingX = -track.dx
        actor.recycleHeadingZ = -track.dz
        actor.recycleSpeed = Math.max(5.2, actor.speed || 6)
        return true
      }
      if (this.cityFlowEnabled && this.isProtectedInView(actor, camera, visible)) {
        actor.pendingRecycle = true
        actor.recycleHeadingX = -track.dx
        actor.recycleHeadingZ = -track.dz
        actor.recycleSpeed = Math.max(4.5, actor.speed || 5)
        return true
      }
      actor.speed = 0
      actor.leaving = !visible?.(actor)
      return true
    }
    const sameStreetIn = track.street ? incoming.filter(prev => prev.street === track.street) : incoming
    const inBase = sameStreetIn.length ? sameStreetIn : incoming
    const straight = inBase.filter(prev => prev.dx * track.dx + prev.dz * track.dz > 0.7)
    const pool = straight.length ? straight : inBase
    const candPrev = pool[Math.floor(this.random() * pool.length)]
    // Guard reverse node transition against OBB overlap with vehicles near candPrev.end!
    const revOff = candPrev.offset + actor.dodge + WRONG_WAY_LATERAL_OFFSET
    const rx = candPrev.start.x + candPrev.dx * candPrev.length - candPrev.dz * revOff
    const rz = candPrev.start.z + candPrev.dz * candPrev.length + candPrev.dx * revOff
    const ryaw = Math.atan2(-candPrev.dx, -candPrev.dz)
    let revBlocked = false
    const rc = Math.floor(rx / 16),
      rr = Math.floor(rz / 16)
    chkRev: for (let ec = rc - 1; ec <= rc + 1; ec++)
      for (let er = rr - 1; er <= rr + 1; er++) {
        const bin = obstacles.get(ec * 65536 + er)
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
          if (
            this.obbDepth(
              rx,
              rz,
              ryaw,
              actor.halfWidth + 0.05,
              actor.halfLength + 0.2,
              o.x,
              o.z,
              o.yaw,
              o.halfWidth,
              o.halfLength,
            ) > 0
          ) {
            revBlocked = true
            actor.waitingFor = o
            break chkRev
          }
        }
      }
    if (revBlocked) {
      // Wrong-way scooter blocked at junction entry: U-turn back into compliant forward flow if OBB-clear, else hold!
      const fwdOff = track.offset + actor.dodge
      const fx = track.start.x + track.dx * 0.15 - track.dz * fwdOff
      const fz = track.start.z + track.dz * 0.15 + track.dx * fwdOff
      let uTurnBlocked = false
      const fc = Math.floor(fx / 16),
        fr = Math.floor(fz / 16)
      chkUt: for (let ec = fc - 1; ec <= fc + 1; ec++)
        for (let er = fr - 1; er <= fr + 1; er++) {
          const bin = obstacles.get(ec * 65536 + er)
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
            if (
              this.obbDepth(
                fx,
                fz,
                track.yaw,
                actor.halfWidth + 0.04,
                actor.halfLength + 0.08,
                o.x,
                o.z,
                o.yaw,
                o.halfWidth,
                o.halfLength,
              ) > 0
            ) {
              uTurnBlocked = true
              break chkUt
            }
          }
        }
      if (!uTurnBlocked) {
        actor.wrongWay = false
        actor.dist = 0.15
        actor.speed = 0
        actor.yaw = track.yaw
        actor.plannedExit = undefined
        actor.plannedExitFrom = undefined
      } else {
        actor.dist = 0
        actor.speed = 0
        actor.waitingSince = prevWaitingSince ?? this.time
      }
    } else {
      actor.track = candPrev
      actor.dist = candPrev.length
      this.transitions++
    }
  } else if (!reverse && actor.dist >= track.length) {
    let chosen: Track | undefined =
      actor.plannedExitFrom === track.id &&
      actor.plannedExit &&
      this.usable(actor.plannedExit) &&
      !this.hasParkingHitInRange(actor.plannedExit, -Infinity, 12)
        ? actor.plannedExit
        : this.selectExitTrack(actor, track)
    actor.plannedExit = undefined
    actor.plannedExitFrom = undefined
    if (!chosen) {
      // In protected view at a dead-end, U-turn onto reverse motor lane if available, else coast out of view smoothly
      const uTurn = (this.exits.get(track.to) ?? []).find(
        next => !next.walk && next.kind === track.kind && !next.inQuietZone && this.usable(next),
      )
      if (uTurn && this.isProtectedInView(actor, camera, visible)) {
        chosen = uTurn
      } else if (this.cityFlowEnabled && this.isProtectedInView(actor, camera, visible)) {
        // Tile/cul-de-sac sink edge: let vehicle roll forward out of view instead of freezing forever at 0 m/s
        actor.pendingRecycle = true
        actor.recycleHeadingX = track.dx
        actor.recycleHeadingZ = track.dz
        actor.recycleSpeed = Math.max(4.5, actor.speed || 6)
        return true
      } else {
        actor.dist = track.length
        this.position(actor)
        if (this.dutyConfig.hiddenLifecycle) {
          actor.pendingRecycle = true
          actor.recycleHeadingX = track.dx
          actor.recycleHeadingZ = track.dz
          actor.recycleSpeed = Math.max(5.5, actor.speed || 7)
          return true
        }
        actor.speed = 0
        if (!this.isProtectedInView(actor, camera, visible) && !visible?.(actor)) actor.leaving = true
        return true
      }
    }
    if (track.signalControlled) {
      this.crossed++
      if (!runningRed) this.onCross?.(track, this.time)
      if (runningRed) {
        actor.redLightActive = true
        actor.redLightTrailDist = 0
      }
    }
    const prevTrack = track
    if (!prevTrack.isJunctionInternal && chosen.isJunctionInternal) {
      actor.junctionEntryTrack = prevTrack
    } else if (!chosen.isJunctionInternal) {
      actor.junctionEntryTrack = undefined
    }
    actor.track = chosen
    actor.dist = Math.max(0, actor.dist - prevTrack.length)
    actor.cornerFrom = prevTrack
    actor.cornerInto = chosen
    this.transitions++
    // Clear junctionCommitted once exiting out of the signal group
    if (
      actor.junctionCommitted !== undefined &&
      !chosen.isJunctionInternal &&
      chosen.junctionGroup !== actor.junctionCommitted
    ) {
      actor.junctionCommitted = undefined
    }
    // Mid-swerve: the next lane may sit further aside, the vehicle must not jump with it.
    if (actor.overtake) actor.dodge = Math.max(-4.2, Math.min(4.2, actor.dodge + prevTrack.offset - actor.track.offset))
    if (!this.occupiedJunctions.has(actor.track.from)) this.occupiedJunctions.set(actor.track.from, actor)
  }
  return false
}
