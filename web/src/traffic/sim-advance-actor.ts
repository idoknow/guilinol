// biome-ignore-all lint/complexity/useMathMinMax: moved verbatim from sim.ts (IDOK-1128)
// biome-ignore-all lint/complexity/useOptionalChain: moved verbatim from sim.ts (IDOK-1128)
// biome-ignore-all lint/style/noNonNullAssertion: moved verbatim from sim.ts (IDOK-1128)
// biome-ignore-all lint/suspicious/noAssignInExpressions: moved verbatim from sim.ts (IDOK-1128)
import {segmentHitsShizijieNoPedZone} from '../shizijie-zone.ts'
import {simNowMs} from '../sim/clock.ts'
import {nearStatic, resolveContact, staticSolids} from './contact.ts'
import {cornerLean} from './corner-path.ts'
import {stepKnock} from './knock.ts'
import {canRoute, clearance, engaged, passage, retreatTrack} from './narrow.ts'
import {type Blocker, type Frame, SIDE_ROOM, WAIT_GAP} from './overtake.ts'
import {hitPlayer, reactToOfficer, stepPullingOver, updateTicketReceiveAnim} from './sim-actor-duty.ts'
import {clearBusPath, yieldToStepBuses} from './sim-bus-yield.ts'
import {previewDownstream, unsignalizedJunctionQueue} from './sim-junctions.ts'
import {CORNER_LEAN_RATE, WRONG_WAY_LATERAL_OFFSET, ensureActorId, turnBy} from './sim-shared.ts'
import {
  type Actor,
  type DutyCrossSectionZone,
  POST_TICKET_SLOW_MAX_SPEED_MS,
  type Position,
  type Track,
  VISIBLE_SPAWN_MIN,
  WALK_OFFSET,
} from './sim-types.ts'
import {backingUnstick, blockVehicleMove, vehicleTrackEnd} from './sim-vehicle-move.ts'
import type {Traffic} from './sim.ts'
import {actorHasAnyViolation, actorHasViolation} from './violations.ts'
export function advanceActor(
  this: Traffic,
  actor: Actor,
  dt: number,
  decay: number,
  camera: Position,
  visible?: (point: Position) => boolean,
) {
  const obstacles = this.obstacles
  const hl = this.dutyConfig.hiddenLifecycle
  let {track} = actor
  const person = actor.kind === 'person'
  const previousBlocker = actor.waitingFor
  actor.waitingFor = undefined
  actor.waitingForBus = false
  if (person) actor.waitingForSignal = false
  let waitingSignalYaw: number | undefined
  if (actor.pendingRecycle) {
    if (!hl && !this.isProtectedInView(actor, camera, visible)) {
      actor.leaving = true
      actor.pendingRecycle = false
      actor.scale = Math.max(0, actor.scale - dt / 0.4)
      return
    }
    const spd = Math.max(4.5, actor.recycleSpeed ?? 6)
    const hx = actor.recycleHeadingX ?? (actor.wrongWay ? -track.dx : track.dx)
    const hz = actor.recycleHeadingZ ?? (actor.wrongWay ? -track.dz : track.dz)
    actor.x += hx * spd * dt
    actor.z += hz * spd * dt
    actor.speed = spd
    actor.scale = 1
    return
  }
  if (actor.leaving) {
    if (
      actor.softRetiring &&
      visible?.(actor) &&
      (actor.x - camera.x) ** 2 + (actor.z - camera.z) ** 2 < VISIBLE_SPAWN_MIN ** 2
    ) {
      actor.leaving = false
      actor.softRetiring = false
    } else {
      actor.scale = Math.max(0, actor.scale - dt / 0.4)
      return
    }
  }
  // Thrown by the player's car: simulation drives `stepKnock` directly so off-screen / headless knocked riders always recover <= 10s.
  if (actor.knock) {
    actor.speed = 0
    const over = stepKnock(
      actor.knock,
      dt,
      this.sampleGround && ((x, z, y) => this.sampleGround!(x, z, y, false)),
      () => this.rejoin(actor),
    )
    const {bike} = actor.knock
    if (actor.knock.phase !== 'up') {
      actor.x = bike.x
      actor.z = bike.z
      actor.y = bike.ground
    }
    if (over) {
      actor.knock = undefined
      actor.holdUntil = 0
    }
    return
  }
  // `position` drops the encroachment of whoever is pulled over: move it into `dodge`, so that nobody jumps aside.
  const pulledAside = actor.dutyState === 'pulling_over' || actor.dutyState === 'pulled_over'
  if (!person && pulledAside !== Boolean(actor.encroachInDodge)) {
    actor.dodge += (pulledAside ? 1 : -1) * (actor.encroachOffset ?? 0)
    actor.encroachInDodge = pulledAside
  }
  if (person && this.isPedestrianExcluded(actor.x, actor.z, actor)) {
    actor.leaving = true
    actor.scale = Math.max(0, actor.scale - dt / 0.4)
    return
  }
  if (person && track.surfaceState === 'pending' && this.surfaceAt) {
    if (!this.resolveWalkSurface(track)) {
      actor.leaving = true
      return
    }
  }
  let pendingParkStopDist = Infinity
  if (!person && this.hasParkingHitInRange(track, actor.dist - 2, actor.dist + 30)) {
    const options = this.adjacent(track)
    let next: Track | undefined
    for (let oi = 0; oi < options.length; oi++) {
      const lane = options[oi]
      const candOff = lane.offset
      const tx = lane.start.x + lane.dx * actor.dist - lane.dz * candOff
      const tz = lane.start.z + lane.dz * actor.dist + lane.dx * candOff
      const lc = Math.floor(tx / 16),
        lr = Math.floor(tz / 16)
      let laneFree = true
      chkAdj: for (let ec = lc - 1; ec <= lc + 1; ec++)
        for (let er = lr - 1; er <= lr + 1; er++) {
          const bin = this.obstacles.get(ec * 65536 + er)
          if (!bin) continue
          for (let k = 0; k < bin.length; k++) {
            const other = bin[k]
            if (other === actor || !('kind' in other) || other.kind === 'person' || other.leaving) continue
            if (other.track === lane && Math.abs(other.dist - actor.dist) < 10) {
              laneFree = false
              break chkAdj
            }
            if (
              Math.abs(other.y - actor.y) <= 2.2 &&
              this.obbDepth(
                tx,
                tz,
                lane.yaw,
                actor.halfWidth + 0.1,
                actor.halfLength + 0.5,
                other.x,
                other.z,
                other.yaw,
                other.halfWidth,
                other.halfLength,
              ) > 0
            ) {
              laneFree = false
              break chkAdj
            }
          }
        }
      if (laneFree) {
        next = lane
        break
      }
    }
    if (next) {
      actor.dodge += track.offset - next.offset
      actor.track = track = next
    } else if (
      !options.length &&
      !this.isProtectedInView(actor, camera, visible) &&
      !visible?.(actor) &&
      !this.dutyConfig.hiddenLifecycle
    ) {
      actor.leaving = true
      return
    } else {
      const hits = this.parkingHits(track, false)
      for (let h = 0; h < hits.length; h++) {
        if (hits[h].dist >= actor.dist - 1) {
          pendingParkStopDist = hits[h].dist
          break
        }
      }
    }
  }
  actor.scale = Math.min(1, actor.scale + dt / 0.4)
  if (track.yaw === undefined) track.yaw = Math.atan2(track.dx, track.dz)
  const aHalfWid = actor.halfWidth ?? (actor.kind === 'car' ? 0.77 : 0.3)
  const aHalfLen = actor.halfLength ?? (actor.kind === 'car' ? 1.8 : 0.85)
  actor.halfWidth = aHalfWid
  actor.halfLength = aHalfLen
  ensureActorId(actor)
  // Update ticket-receive right-arm reach animation progress
  updateTicketReceiveAnim.call(this, actor)
  // Flag/whistle smooth pull-over state machine: blinker on -> decelerate -> steer to ±15.2m outer curb -> full stop
  if (stepPullingOver.call(this, actor, track, dt)) return
  if (
    (actor.holdUntil && actor.holdUntil > simNowMs()) ||
    (actor.stoppedUntil !== undefined && actor.stoppedUntil > this.time)
  ) {
    actor.speed = 0
    if (actor.dutyState === 'pulled_over' || actor.dutyState === 'halted') actor.lookAtOfficer = true
    return
  }
  if (actor.stoppedUntil !== undefined && actor.stoppedUntil <= this.time) {
    actor.stoppedUntil = undefined
    if (actor.pedDwellTurn) {
      actor.pedDwellTurn = false
      actor.arrived = false
      const rev = track.pairTrack
      if (rev && this.usable(rev) && !segmentHitsShizijieNoPedZone(rev.start.x, rev.start.z, rev.end.x, rev.end.z)) {
        actor.track = track = rev
        actor.dist = 0
        actor.dodge = -actor.dodge
        this.transitions++
      }
    }
    if (actor.haltedByDuty) {
      actor.haltedByDuty = false
      actor.blinker = 'none'
      actor.lookAtOfficer = false
      actor.pullOverTargetDodge = undefined
      actor.dutyState = 'normal'
    }
  }
  // Distant off-frustum pedestrian simulation decimation (5 Hz full obstacle/ground solve) keeps 168-actor step P95 < 1ms.
  if (
    this.cityFlowEnabled &&
    person &&
    !actor.down &&
    !actor.arrived &&
    !actor.backing &&
    !actor.waitingAtGate &&
    !actor.waitingForSignal &&
    !track.painted &&
    !track.nextLink?.painted &&
    visible &&
    !visible(actor) &&
    (actor.x - camera.x) ** 2 + (actor.z - camera.z) ** 2 > 85 ** 2
  ) {
    const phase = ((actor.farSkipPhase ?? 0) + 1) & 3
    actor.farSkipPhase = phase
    if (phase !== 0) {
      const spd = actor.speed > 0.2 ? actor.speed : (actor.pace ?? 1.3) * this.smoothedPedSpeedFactor
      const nextDist = actor.dist + spd * dt
      if (nextDist < track.length - 0.6) {
        actor.dist = nextDist
        actor.speed = spd
        actor.x = track.start.x + track.dx * nextDist - track.dz * (track.offset + actor.dodge)
        actor.z = track.start.z + track.dz * nextDist + track.dx * (track.offset + actor.dodge)
        return
      }
    }
  }
  const reverse = Boolean(actor.wrongWay)
  let dirX = reverse ? -track.dx : track.dx,
    dirZ = reverse ? -track.dz : track.dz
  let maxSpeed = person
    ? (actor.pace ??= (actor.encroachmentKind === 'pedestrian_jaywalk' ? 1.28 : 1.1) + 0.6 * this.random()) *
      (this.cityFlowEnabled ? this.smoothedPedSpeedFactor : 1)
    : Math.min(track.speedKmh / 3.6, actor.kind === 'car' ? 12 : 7)
  if (person && track.painted && track.pedSignal && this.pedestrianPhase(track) !== 'green')
    maxSpeed = Math.max(maxSpeed, 1.65)
  let accelRate = track.isJunctionInternal ? 3.2 : this.cityFlowEnabled && !person ? 2.5 : 2
  actor.brakingForOfficer = false
  actor.honkingForOfficer = false
  const officerCtx = this.dutyOfficer?.active ? this.dutyOfficer : undefined
  const officer = officerCtx?.pos
  const officerZone: DutyCrossSectionZone | undefined = officer
    ? (officerCtx?.zone ?? this.dutyConfig.classifyOfficerZone?.(officer))
    : undefined
  const officerInSafeZone = officerZone === 'sidewalk' || officerZone === 'nonmotor' || officerZone === 'off_bridge'
  const officerRunning = officerCtx?.running === true || (officerCtx?.running === undefined && this.officerSpeed >= 3.4)
  const officerWalkingCalmly =
    officerCtx?.running === false ||
    (officerCtx?.running === undefined && this.officerSpeed >= 0.25 && this.officerSpeed < 3.4)
  // Violator evasion: when spotting auxiliary police within 8..15m, accelerate to flee or change lane.
  if (
    !person &&
    officer &&
    actor.kind === 'scooter' &&
    !actor.cited &&
    !actor.haltedByDuty &&
    actorHasAnyViolation(actor)
  ) {
    const odx = officer.x - actor.x,
      odz = officer.z - actor.z,
      ody = Math.abs(officer.y - actor.y)
    const odist = Math.hypot(odx, odz)
    const oahead = odx * dirX + odz * dirZ
    const inSpottingBand = ody <= 3 && odist >= 4 && odist <= 15 && (odist >= 8 || oahead > -1.5)
    if (inSpottingBand && actor.dutyState !== 'fleeing' && actor.dutyState !== 'evading') {
      actor.fleeUntil = this.time + 6
      const options = this.adjacent(track).filter(
        lane =>
          !this.actors.some(other => other !== actor && other.track === lane && Math.abs(other.dist - actor.dist) < 8),
      )
      let switched = false
      if (options.length) {
        let bestLane: Track | undefined,
          bestDistSq = -1
        for (const lane of options) {
          const lx = lane.start.x + lane.dx * actor.dist - lane.dz * lane.offset
          const lz = lane.start.z + lane.dz * actor.dist + lane.dx * lane.offset
          const dSq = (lx - officer.x) ** 2 + (lz - officer.z) ** 2
          if (dSq > bestDistSq) {
            bestDistSq = dSq
            bestLane = lane
          }
        }
        if (bestLane) {
          actor.dodge += track.offset - bestLane.offset
          actor.track = track = bestLane
          dirX = reverse ? -track.dx : track.dx
          dirZ = reverse ? -track.dz : track.dz
          actor.dutyState = 'evading'
          switched = true
        }
      }
      if (!switched) {
        actor.dutyState = 'fleeing'
      }
    }
  }
  // Keep flee expiration outside the officer guard so cited/halted/off-duty scooters never stay stuck fleeing.
  if (actor.fleeUntil !== undefined) {
    if (!person && officer && !actor.cited && !actor.haltedByDuty && this.time < actor.fleeUntil) {
      maxSpeed *= 1.55
      accelRate = 5.5
    } else {
      actor.fleeUntil = undefined
      if (actor.dutyState === 'fleeing' || actor.dutyState === 'evading') actor.dutyState = 'normal'
    }
  }
  const escaping = actor.dutyState === 'fleeing' || actor.dutyState === 'evading'
  if (!escaping) actor.fleeSide = undefined
  // Post-ticket slow departure for 3 seconds before resuming normal speed
  if (actor.postTicketSlowUntil !== undefined) {
    if (this.time < actor.postTicketSlowUntil) {
      maxSpeed = Math.min(maxSpeed, POST_TICKET_SLOW_MAX_SPEED_MS)
      accelRate = 1.6
      actor.dutyState = 'leaving_with_ticket'
    } else {
      actor.postTicketSlowUntil = undefined
      if (actor.dutyState === 'leaving_with_ticket') actor.dutyState = 'normal'
    }
  }
  // Whistle warning slowdown for non-fleeing violators
  if (actor.whistleSlowUntil !== undefined) {
    if (this.time < actor.whistleSlowUntil) {
      maxSpeed *= 0.55
      actor.brakingForOfficer = true
    } else {
      actor.whistleSlowUntil = undefined
    }
  }
  // Duty-mode honk-first -> decelerate -> gentle-hit logic (and anti-clip yield for fleeing scooters).
  // IDOK-731: brake ahead of a corner and hold its speed through it, so turns are taken, not pivoted.
  if (!person && !reverse) maxSpeed = Math.min(maxSpeed, this.cornerSpeedCap(actor, track))
  let desiredSpeed = Math.min(maxSpeed, actor.speed + dt * accelRate)
  desiredSpeed = reactToOfficer.call(
    this,
    actor,
    track,
    person,
    officer,
    escaping,
    officerInSafeZone,
    officerRunning,
    officerWalkingCalmly,
    dirX,
    dirZ,
    dt,
    maxSpeed,
    accelRate,
    desiredSpeed,
  )
  const around =
    !person &&
    !this.dutyConfig.dutyOnly &&
    !this.dutyConfig.constrainActorPosition &&
    (actor.dutyState === undefined || actor.dutyState === 'normal')
  let frame: Frame | undefined
  if (around) {
    const sf = this.stepFrame
    sf.x = actor.x
    sf.z = actor.z
    sf.dx = track.dx
    sf.dz = track.dz
    sf.reverse = reverse
    frame = sf
  }
  const passing = frame && this.steerAround(actor, frame)
  if (passing && passing.along - passing.halfAlong - actor.halfLength < 14) {
    const slow = actor.kind === 'car' ? 3.6 : 3.2
    desiredSpeed = actor.speed > slow ? Math.max(slow, actor.speed - 4.1 * dt) : Math.min(slow, desiredSpeed)
  }
  let advance = desiredSpeed * dt
  if (actor.down > 0) {
    actor.down -= dt
    actor.waitingFor = previousBlocker
    return
  }
  if (actor.arrived) {
    if (!visible?.(actor)) actor.leaving = true
    return
  }
  let keepRight = false,
    passLeft = false
  const narrow =
    person && track.corridor && (track.corridor.profile[1].length || engaged(actor, this.actors))
      ? passage(actor, this.actors)
      : undefined
  if (person) actor.waitingAtGate = Boolean(narrow && narrow.limit <= 0.01)
  if (narrow) advance = Math.min(advance, narrow.limit)
  if (person) actor.backing = Boolean(narrow?.back && narrow.back > 1e-6)
  const squeeze = narrow?.squeeze ?? 0
  if (person) actor.squeeze = squeeze
  if (squeeze) advance = Math.min(advance, 0.5 * dt)
  const room =
    narrow && track.corridor ? clearance(track.corridor, actor.dist + advance, squeeze, narrow.atBay) : undefined
  const safeMinDodge = person ? Math.max(track.dodgeMin ?? -WALK_OFFSET, room?.[0] ?? -Infinity) : -WALK_OFFSET
  const safeMaxDodge = person
    ? Math.min(squeeze ? 2 * WALK_OFFSET : (track.dodgeMax ?? WALK_OFFSET), room?.[1] ?? Infinity)
    : WALK_OFFSET
  let minDodge = safeMinDodge,
    maxDodge = safeMaxDodge
  const previousX = actor.x,
    previousZ = actor.z
  const prevBinKey = Math.floor(previousX / 16) * 65536 + Math.floor(previousZ / 16)
  const vehEncroachLat = !person && actor.dutyState !== 'pulled_over' ? (actor.encroachOffset ?? 0) : 0
  let sideways = 0
  if (passing && actor.overtake) {
    const shift = passing.side + actor.overtake.side * (passing.halfSide + actor.halfWidth + SIDE_ROOM)
    const step = Math.min(1.9, 0.35 + 0.5 * actor.speed) * dt
    const rawSide = Math.max(-step, Math.min(step, shift))
    const candDodge = actor.dodge + rawSide
    const candOff = track.offset + candDodge + vehEncroachLat + (reverse ? WRONG_WAY_LATERAL_OFFSET : 0)
    const tx = track.start.x + track.dx * actor.dist - track.dz * candOff
    const tz = track.start.z + track.dz * actor.dist + track.dx * candOff
    let clearOvt = true
    const tc = Math.floor(tx / 16),
      tr = Math.floor(tz / 16)
    chkOvt: for (let ec = tc - 1; ec <= tc + 1; ec++)
      for (let er = tr - 1; er <= tr + 1; er++) {
        const bin = this.obstacles.get(ec * 65536 + er)
        if (!bin) continue
        for (let k = 0; k < bin.length; k++) {
          const o = bin[k]
          if (o === actor || !('kind' in o) || o.kind === 'person' || o.leaving || o.knock) continue
          if (
            this.obbDepth(
              tx,
              tz,
              actor.yaw,
              actor.halfWidth + 0.06,
              actor.halfLength + 0.15,
              o.x,
              o.z,
              o.yaw,
              o.halfWidth,
              o.halfLength,
            ) > 0
          ) {
            clearOvt = false
            break chkOvt
          }
        }
      }
    if (clearOvt) {
      for (let b = 0; b < this.stepBuses.length; b++) {
        const bus = this.stepBuses[b]
        if (actor.overtake.blocker === bus || Math.abs(bus.y - actor.y) > 2.8) continue
        if (
          this.obbDepth(
            tx,
            tz,
            actor.yaw,
            actor.halfWidth + 0.06,
            actor.halfLength + 0.15,
            bus.x,
            bus.z,
            bus.yaw,
            bus.halfWidth,
            bus.halfLength,
          ) > 0
        ) {
          clearOvt = false
          break
        }
      }
    }
    if (clearOvt) {
      sideways = rawSide
      actor.dodge = candDodge
    }
    // Not clear of it yet: creep/brake smoothly up to it, never into it.
    if (Math.abs(shift) > SIDE_ROOM - 0.1) {
      const ovtGap = Math.max(0, passing.along - passing.halfAlong - actor.halfLength - 0.6)
      const ovtLim = ovtGap <= 0.08 ? 0 : Math.min(ovtGap, Math.sqrt(2 * 3.4 * ovtGap) * dt)
      advance = Math.min(advance, ovtLim)
    }
  } else if (
    !person &&
    actor.dutyState !== 'fleeing' &&
    actor.dutyState !== 'halted' &&
    actor.dutyState !== 'pulled_over'
  ) {
    if (!this.cityFlowEnabled && this.dutyConfig.active && actor.kind === 'scooter') {
      if (actor.speed > 0.05) actor.dodge *= decay
    } else if (actor.speed > 0.25 && Math.abs(actor.dodge) > 1e-3) {
      const candDodge = actor.dodge * decay
      const candOff = track.offset + candDodge + vehEncroachLat + (reverse ? WRONG_WAY_LATERAL_OFFSET : 0)
      const tx = track.start.x + track.dx * actor.dist - track.dz * candOff
      const tz = track.start.z + track.dz * actor.dist + track.dx * candOff
      let clearDecay = true
      const tc = Math.floor(tx / 16),
        tr = Math.floor(tz / 16)
      chkDec: for (let ec = tc - 1; ec <= tc + 1; ec++)
        for (let er = tr - 1; er <= tr + 1; er++) {
          const bin = this.obstacles.get(ec * 65536 + er)
          if (!bin) continue
          for (let k = 0; k < bin.length; k++) {
            const o = bin[k]
            if (o === actor || !('kind' in o) || o.kind === 'person' || o.leaving || o.knock) continue
            if (
              this.obbDepth(
                tx,
                tz,
                actor.yaw,
                actor.halfWidth + 0.04,
                actor.halfLength,
                o.x,
                o.z,
                o.yaw,
                o.halfWidth,
                o.halfLength,
              ) > 0
            ) {
              clearDecay = false
              break chkDec
            }
          }
        }
      if (clearDecay) {
        for (let b = 0; b < this.stepBuses.length; b++) {
          const bus = this.stepBuses[b]
          if (Math.abs(bus.y - actor.y) > 2.8) continue
          if (
            this.obbDepth(
              tx,
              tz,
              actor.yaw,
              actor.halfWidth + 0.05,
              actor.halfLength,
              bus.x,
              bus.z,
              bus.yaw,
              bus.halfWidth,
              bus.halfLength,
            ) > 0
          ) {
            clearDecay = false
            break
          }
        }
      }
      if (clearDecay) actor.dodge = candDodge
    }
  }
  // Pre-select exit lane 32m before junction & maintain committed junction state
  if (!person && !reverse) {
    if (actor.junctionCommitted !== undefined) {
      const curGrp = track.junctionGroup ?? track.to
      if (!track.isJunctionInternal && (!track.signalControlled || curGrp !== actor.junctionCommitted)) {
        actor.junctionCommitted = undefined
      }
    }
    if (actor.plannedExitFrom !== track.id && track.length - actor.dist <= 32) {
      actor.plannedExit = this.selectExitTrack(actor, track)
      actor.plannedExitFrom = track.id
    }
  }
  const actorInJunction = !person && this.isActorInJunction(actor)
  const actorTurning =
    !person &&
    Boolean(
      actor.plannedExit &&
        actor.plannedExit.dx * track.dx + actor.plannedExit.dz * track.dz < 0.88 &&
        track.length - actor.dist < 18,
    )
  const protectedView = !person && this.isProtectedInView(actor, camera, visible)
  const priorityClearing = !person && actor.unstickPriorityUntil !== undefined && this.time < actor.unstickPriorityUntil
  if (actor.unstickPriorityUntil !== undefined && this.time >= actor.unstickPriorityUntil)
    actor.unstickPriorityUntil = undefined
  if (actor.unstickBackUntil !== undefined && this.time >= actor.unstickBackUntil) actor.unstickBackUntil = undefined

  let headOnDodgeDir: 0 | 1 | -1 = 0
  const previousPass = actor.headOnPass
  actor.headOnPass = undefined
  let minX: number, maxX: number, minZ: number, maxZ: number
  if (person) {
    minX = actor.x - 4.2
    maxX = actor.x + 4.2
    minZ = actor.z - 4.2
    maxZ = actor.z + 4.2
  } else {
    const lookAhead = actor.kind === 'car' ? 36 : 20
    const endX = actor.x + dirX * lookAhead,
      endZ = actor.z + dirZ * lookAhead
    minX = (actor.x < endX ? actor.x : endX) - 5.5
    maxX = (actor.x > endX ? actor.x : endX) + 5.5
    minZ = (actor.z < endZ ? actor.z : endZ) - 5.5
    maxZ = (actor.z > endZ ? actor.z : endZ) + 5.5
  }
  const left = Math.floor(minX / 16),
    right = Math.floor(maxX / 16),
    top = Math.floor(minZ / 16),
    bottom = Math.floor(maxZ / 16)
  const hasRedLightViol = !person && actorHasViolation(actor, 'red_light_run')
  let crossTrafficBlocked = false
  nearby: for (let col = left; col <= right; col++)
    for (let row = top; row <= bottom; row++) {
      const bin = obstacles.get(col * 65536 + row)
      if (!bin) continue
      for (let index = 0; index < bin.length; index++) {
        const other = bin[index]
        if (
          other === actor ||
          (actor.overtake && other === actor.overtake.blocker) ||
          other.x < minX ||
          other.x > maxX ||
          other.z < minZ ||
          other.z > maxZ ||
          Math.abs(other.y - actor.y) > 2.2
        )
          continue
        const dx = other.x - actor.x,
          dz = other.z - actor.z
        const ahead = dx * dirX + dz * dirZ,
          lateral = Math.abs(dx * dirZ - dz * dirX)
        if (person) {
          if ('kind' in other && other.kind === 'person') {
            const alignment = track.dx * other.track.dx + track.dz * other.track.dz
            if (lateral > 1 || Math.abs(alignment) < 0.8 || ahead > 4 || ahead < -4) continue
            // IDOK-807: two walkers meeting head-on in a pinch (no room to dodge) used to throttle each other to ~0 forever
            // (gap*.45 per step) while a queue piled up behind. After a short stall they walk through each other.
            // Ghosting (also set by the duty deadlock chain) only ever where no player looks (IDOK-1163).
            if (
              alignment < 0 &&
              actor.ghostPassUntil !== undefined &&
              this.time < actor.ghostPassUntil &&
              !this.isProtectedInView(actor, camera, visible)
            )
              continue
            if (alignment < 0) {
              if (ahead > -1) keepRight = true
            } else {
              const faster = maxSpeed > (other.pace ?? 1.4)
              if (faster && ahead > -1.2) passLeft = true
              if (!faster && ahead < 1.2) keepRight = true
            }
            if (
              ahead > 0 &&
              (lateral < 0.48 || (alignment > 0 && narrow?.singleFile)) &&
              !(squeeze && alignment < 0 && lateral >= 0.45)
            ) {
              if (alignment < 0 && actor.waitingSince !== undefined && this.time - actor.waitingSince >= 1.5) {
                // IDOK-1163: never through each other in view; there the later walker turns back instead.
                if (!this.isProtectedInView(actor, camera, visible)) actor.ghostPassUntil = this.time + 2.5
                else if ((actor.id ?? '') > (other.id ?? '') && track.pairTrack && this.usable(track.pairTrack)) {
                  actor.dist = Math.max(0, track.pairTrack.length - actor.dist)
                  actor.track = track = track.pairTrack
                  actor.dodge = -actor.dodge
                  actor.waitingSince = undefined
                  break nearby
                }
              }
              const gap = Math.max(0, ahead - 0.52)
              advance = Math.min(advance, alignment < 0 ? gap * 0.45 : gap)
            }
            if (Math.abs(ahead) < 0.5 && lateral > 0.12) {
              const side = dz * track.dx - dx * track.dz
              if (side > 0) maxDodge = Math.min(maxDodge, actor.dodge + side - 0.48)
              else minDodge = Math.max(minDodge, actor.dodge + side + 0.48)
            }
            continue
          }
          const distanceSq = dx * dx + dz * dz
          const otherNpcVeh = 'kind' in other && other.kind !== 'person'
          if (otherNpcVeh && other.speed <= 0.35) {
            // Pedestrians walk freely past stopped vehicles unless their next step enters the stopped vehicle's physical OBB!
            if (ahead > -0.2 && ahead < 2.0) {
              const stepPx = actor.x + track.dx * 0.42 - track.dz * actor.dodge
              const stepPz = actor.z + track.dz * 0.42 + track.dx * actor.dodge
              if (
                this.obbDepth(
                  stepPx,
                  stepPz,
                  track.yaw,
                  0.26,
                  0.26,
                  other.x,
                  other.z,
                  other.yaw,
                  other.halfWidth,
                  other.halfLength,
                ) > 0
              ) {
                advance = 0
                actor.waitingFor = other
                break nearby
              }
            }
            continue
          }
          if (distanceSq < 1.44) {
            actor.down = 2
            advance = 0
            if ('kind' in other) actor.waitingFor = other
            break nearby
          }
          if (distanceSq < 16) {
            if (otherNpcVeh) {
              const oVx = Math.sin(other.yaw),
                oVz = Math.cos(other.yaw)
              // Only pause when pedestrian is ahead of a moving vehicle, never behind its tail!
              if (-dx * oVx - dz * oVz < -0.4 || ahead < -0.4) continue
            }
            advance = 0
            if ('kind' in other) actor.waitingFor = other
            break nearby
          }
        } else {
          const otherIsNpc = 'kind' in other
          if (otherIsNpc && other.kind === 'person') {
            if (
              !other.track.painted &&
              (other.waitingForSignal ||
                other.waitingAtGate ||
                other.arrived ||
                (other.speed < 0.05 && other.encroachmentKind !== 'pedestrian_jaywalk'))
            )
              continue
            // Yield smoothly to pedestrians on crosswalk or directly in carriageway
            const pedLat = actor.halfWidth + 0.65
            if (ahead > 0 && ahead < 18 && lateral < pedLat) {
              const net = Math.max(0, ahead - actor.halfLength - 1.2)
              const pedLimit = net <= 0.1 ? 0 : Math.min(net, Math.sqrt(2 * 3.4 * net) * dt)
              advance = Math.min(advance, pedLimit)
              if (advance < 1e-6) actor.waitingFor = other
              if (!advance) break nearby
            }
            continue
          }
          const otherIsCar = otherIsNpc && other.kind === 'car'
          const oHW = otherIsNpc ? other.halfWidth : ((other as Blocker).halfWidth ?? 0.85)
          const oHL = otherIsNpc ? other.halfLength : ((other as Blocker).halfLength ?? 2.0)
          const oYaw = otherIsNpc ? other.yaw : ((other as Blocker).yaw ?? track.yaw)
          const oUx = otherIsNpc ? (other.wrongWay ? -other.track.dx : other.track.dx) : Math.sin(oYaw)
          const oUz = otherIsNpc ? (other.wrongWay ? -other.track.dz : other.track.dz) : Math.cos(oYaw)
          const oSpd = otherIsNpc ? other.speed : 0
          const align = oUx * dirX + oUz * dirZ
          const absC = Math.abs(align),
            absS = Math.sqrt(Math.max(0, 1 - absC * absC))
          const oHalfAlong = oHL * absC + oHW * absS
          const oHalfSide = oHW * absC + oHL * absS

          if (
            hasRedLightViol &&
            ahead > -2 &&
            ahead < 22 &&
            (lateral < actor.halfWidth + oHalfSide + 2.5 || (oSpd > 1 && Math.abs(align) < 0.75))
          ) {
            crossTrafficBlocked = true
          }

          let ghostActive = !protectedView && actor.ghostPassUntil !== undefined && this.time < actor.ghostPassUntil
          const opposingRiders = actor.kind === 'scooter' && otherIsNpc && other.kind === 'scooter' && align < -0.5
          const oppositeScooters =
            opposingRiders &&
            actor.track === other.track &&
            Boolean(actor.wrongWay) !== Boolean(other.wrongWay) &&
            (!this.dutyConfig.constrainActorPosition ||
              (actor.dutyState === 'normal' &&
                other.dutyState === 'normal' &&
                (lateral < 0.35 || previousPass?.other === other)))
          if (oppositeScooters) ghostActive = false
          const latCorridor = oppositeScooters
            ? actor.halfWidth + oHalfSide + 0.08
            : opposingRiders && !this.cityFlowEnabled
              ? 0.42
              : align < -0.5
                ? actor.halfWidth + oHalfSide + 0.08
                : actor.halfWidth +
                  oHalfSide +
                  (actor.kind === 'scooter' && otherIsNpc && other.kind === 'scooter' ? 0.16 : 0.28)

          if (!ghostActive && align < -0.6) {
            // Head-on encounter: in cityFlow steer AWAY physically; outside cityFlow preserve legacy ghostPassUntil fallback
            if (
              ahead > -(oppositeScooters ? actor.halfLength + oHalfAlong : 1.5) &&
              ahead < 22 &&
              ((oppositeScooters && previousPass?.other === other) ||
                lateral <
                  (opposingRiders && !this.cityFlowEnabled && !oppositeScooters
                    ? 0.42
                    : actor.halfWidth + oHalfSide + 0.25))
            ) {
              if (this.cityFlowEnabled || oppositeScooters) {
                const sSide = dz * dirX - dx * dirZ // >0 means other is to our right in travel frame
                const awayInTravel: 1 | -1 = Math.abs(sSide) <= 0.25 ? 1 : sSide > 0 ? -1 : 1
                // Convert travel-frame right (+1)/left (-1) to track-frame `dodge` (track right is +1; when reverse, travel right is track -1)
                headOnDodgeDir = reverse ? (-awayInTravel as 1 | -1) : awayInTravel
                if (oppositeScooters) {
                  if (previousPass?.other === other) headOnDodgeDir = previousPass.dir
                  actor.headOnPass = {other, dir: headOnDodgeDir}
                }
                if (
                  !oppositeScooters &&
                  !protectedView &&
                  otherIsNpc &&
                  actor.waitingSince !== undefined &&
                  this.time - actor.waitingSince >= 4.0
                ) {
                  actor.ghostPassUntil = Math.max(actor.ghostPassUntil ?? 0, this.time + 2.4)
                  actor.waitingFor = undefined
                  actor.waitingSince = undefined
                  ghostActive = true
                }
              } else if (otherIsNpc && actor.waitingSince !== undefined && this.time - actor.waitingSince >= 1.1) {
                actor.ghostPassUntil = Math.max(actor.ghostPassUntil ?? 0, this.time + 2.4)
                actor.waitingFor = undefined
                actor.waitingSince = undefined
                ghostActive = true
              }
            }
          }
          if (
            !oppositeScooters &&
            !this.cityFlowEnabled &&
            !ghostActive &&
            otherIsNpc &&
            actor.laneCompliant === false &&
            ahead > 0 &&
            lateral < latCorridor &&
            actor.waitingSince !== undefined &&
            this.time - actor.waitingSince >= 3.0 &&
            (align < -0.2 || !this.signal.has(track.to) || this.phase(track) === 'green')
          ) {
            actor.ghostPassUntil = Math.max(actor.ghostPassUntil ?? 0, this.time + 2.4)
            actor.waitingFor = undefined
            actor.waitingSince = undefined
            ghostActive = true
          }

          if (!ghostActive && ahead > 0) {
            if (align >= 0.25 && lateral < latCorridor) {
              // Same-direction car-following by exact kinematics sqrt(v_lead^2 + 2*a*margin)
              const minNetClear =
                other === this.standing
                  ? Math.max(1.5, WAIT_GAP - actor.halfLength - oHalfAlong)
                  : actor.kind === 'scooter' && !otherIsCar && otherIsNpc
                    ? 0.95
                    : this.cityFlowEnabled
                      ? 1.35
                      : 0.85
              const stopGap = Math.max(
                actor.kind === 'scooter' && !otherIsCar && otherIsNpc ? 2.8 : 5.0,
                actor.halfLength + oHalfAlong + minNetClear,
              )
              const queued = actor.speed < 0.05 && other === previousBlocker && otherIsNpc && oSpd < 0.3
              const margin = queued && ahead - stopGap < 0.2 ? 0 : Math.max(0, ahead - stopGap)
              let limit = margin
              if (margin > 0 && ahead <= 36) {
                const brakeA = this.cityFlowEnabled ? 3.4 : 4.8
                const vLead = Math.max(0, oSpd * align)
                const smoothLimit = Math.sqrt(vLead * vLead + 2 * brakeA * margin) * dt
                if (smoothLimit < limit) limit = smoothLimit
              }
              advance = Math.min(advance, limit)
              if (advance < 1e-6 && otherIsNpc) actor.waitingFor = other
              if (!advance) break nearby
            } else if (align < 0.25) {
              // Crossing / turning / shared-lane head-on conflict check (OBB + TTC + Right-of-Way priority)
              const signedSide = dz * dirX - dx * dirZ
              const vOtherLat = (oUz * dirX - oUx * dirZ) * oSpd
              const vOtherAlong = (oUx * dirX + oUz * dirZ) * oSpd
              const closingLat = signedSide > 0 ? -vOtherLat : vOtherLat
              let conflictAlong = -1
              if (lateral < latCorridor) {
                if (align < -0.6 && headOnDodgeDir !== 0 && ahead > actor.halfLength + oHalfAlong + 1.2) {
                  advance = Math.min(advance, 1.4 * dt)
                } else {
                  conflictAlong = ahead
                }
              } else if (align >= -0.6 && oSpd > 0.4 && closingLat > 0.38 && lateral < latCorridor + 9.5) {
                const tEnter = (lateral - latCorridor) / closingLat
                if (tEnter <= 2.8) {
                  const cAlong = ahead + vOtherAlong * tEnter
                  const myReach = Math.max(4.5, actor.speed * (tEnter + 1.4))
                  if (cAlong > -0.2 && cAlong <= myReach + actor.halfLength + oHalfAlong) {
                    conflictAlong = cAlong
                  }
                }
              }
              if (conflictAlong >= 0) {
                const otherInJct = otherIsNpc && this.isActorInJunction(other)
                const otherTurning =
                  otherIsNpc &&
                  Boolean(
                    other.plannedExit &&
                      other.plannedExit.dx * other.track.dx + other.plannedExit.dz * other.track.dz < 0.88,
                  )
                const otherAheadOfMe = -(dx * oUx + dz * oUz)
                let mustYield = false
                if (!otherIsNpc) {
                  mustYield = true
                } else if (
                  priorityClearing &&
                  !(other.unstickPriorityUntil !== undefined && this.time < other.unstickPriorityUntil)
                ) {
                  mustYield = lateral < latCorridor && conflictAlong - actor.halfLength - oHalfAlong < 0.35
                } else if (track.isJunctionInternal && !other.track.isJunctionInternal) {
                  mustYield = lateral < latCorridor && conflictAlong - actor.halfLength - oHalfAlong < 0.25
                } else if (!track.isJunctionInternal && other.track.isJunctionInternal) {
                  mustYield = true
                } else if (!actorInJunction && otherInJct) {
                  mustYield = true
                } else if (actorInJunction && !otherInJct) {
                  mustYield = lateral < latCorridor && conflictAlong - actor.halfLength - oHalfAlong < 0.3
                } else if (reverse || actor.laneCompliant === false || hasRedLightViol) {
                  mustYield = true
                } else if (actorTurning && !otherTurning) {
                  mustYield = true
                } else if (!actorTurning && otherTurning) {
                  mustYield = lateral < latCorridor && conflictAlong - actor.halfLength - oHalfAlong < 0.35
                } else if (conflictAlong > otherAheadOfMe + 0.35) {
                  mustYield = true
                } else if (
                  Math.abs(conflictAlong - otherAheadOfMe) <= 0.35 &&
                  ensureActorId(actor) > ensureActorId(other)
                ) {
                  mustYield = true
                }

                if (mustYield) {
                  const net = Math.max(0, conflictAlong - actor.halfLength - oHalfAlong - 0.85)
                  const yieldLimit = net <= 0.08 ? 0 : Math.min(net, Math.sqrt(2 * 3.4 * net) * dt)
                  advance = Math.min(advance, yieldLimit)
                  if (advance < 1e-6 && otherIsNpc) {
                    actor.waitingFor = other
                    if (
                      !this.dutyConfig.active &&
                      reverse &&
                      (this.cityFlowEnabled
                        ? align < -0.4 || actor.dist < 6
                        : other.kind === 'car' && actor.dist < 6) &&
                      actor.waitingSince !== undefined &&
                      this.time - actor.waitingSince >= 0.6
                    ) {
                      if (!this.stepPoseBlocked(actor, track, track.dx, track.dz, false, 0, 0, 0, 0, 0.01)) {
                        actor.wrongWay = false
                        actor.yaw = track.yaw
                        actor.plannedExit = undefined
                        actor.plannedExitFrom = undefined
                      }
                    }
                  }
                  if (!advance) break nearby
                }
              }
            }
          }
        }
      }
    }

  // Check all active buses (cruising, approaching, traffic_wait, signal_wait, dwelling) via exact OBB + TTC!
  const busYield = yieldToStepBuses.call(
    this,
    actor,
    track,
    person,
    reverse,
    dirX,
    dirZ,
    hasRedLightViol,
    vehEncroachLat,
    obstacles,
    dt,
    advance,
    sideways,
  )
  advance = busYield.advance
  sideways = busYield.sideways
  if (busYield.crossTrafficBlocked) crossTrafficBlocked = true

  // Apply physical away-from-oncoming steering during head-on encounters (even while stopped nose-to-nose so both separate!)
  if (!person && headOnDodgeDir !== 0 && !passing) {
    const targetDodge = headOnDodgeDir * 1.15
    const stepLat = (this.dutyConfig.active ? 0.36 : 2.0) * dt
    const diff = targetDodge - actor.dodge
    const moveLat = Math.max(-stepLat, Math.min(stepLat, diff))
    const candDodge = actor.dodge + moveLat
    const candOff = track.offset + candDodge + vehEncroachLat + (reverse ? WRONG_WAY_LATERAL_OFFSET : 0)
    const tx = track.start.x + track.dx * actor.dist - track.dz * candOff
    const tz = track.start.z + track.dz * actor.dist + track.dx * candOff
    let clearLat = true
    const tc = Math.floor(tx / 16),
      tr = Math.floor(tz / 16)
    chkHo: for (let ec = tc - 1; ec <= tc + 1; ec++)
      for (let er = tr - 1; er <= tr + 1; er++) {
        const bin = obstacles.get(ec * 65536 + er)
        if (!bin) continue
        for (let k = 0; k < bin.length; k++) {
          const o = bin[k]
          if (o === actor || !('kind' in o) || o.kind === 'person' || o.leaving || o.knock) continue
          if (
            this.obbDepth(
              tx,
              tz,
              actor.yaw,
              actor.halfWidth + 0.04,
              actor.halfLength,
              o.x,
              o.z,
              o.yaw,
              o.halfWidth,
              o.halfLength,
            ) > 0
          ) {
            clearLat = false
            break chkHo
          }
        }
      }
    if (clearLat) {
      for (let b = 0; b < this.stepBuses.length; b++) {
        const bus = this.stepBuses[b]
        if (Math.abs(bus.y - actor.y) > 2.8) continue
        if (
          this.obbDepth(
            tx,
            tz,
            actor.yaw,
            actor.halfWidth + 0.05,
            actor.halfLength,
            bus.x,
            bus.z,
            bus.yaw,
            bus.halfWidth,
            bus.halfLength,
          ) > 0
        ) {
          clearLat = false
          break
        }
      }
    }
    if (clearLat) {
      actor.dodge = candDodge
      sideways += moveLat
    }
  }

  // Smooth braking before un-passed roadside parked solid when adjacent lane is busy
  if (!person && !passing && pendingParkStopDist < Infinity) {
    const gap = Math.max(0, pendingParkStopDist - actor.dist - actor.halfLength - 2.6)
    const parkLim = gap <= 0.08 ? 0 : Math.min(gap, Math.sqrt(2 * 3.3 * gap) * dt)
    if (parkLim < advance) advance = parkLim
  }

  // Preview up to 2 hops downstream along `plannedExit` (within 32m) AND merging sibling approaches (zero closure allocs)
  advance = previewDownstream.call(this, actor, track, person, reverse, dt, advance)

  if (person) {
    const curbBias =
      actor.encroachmentKind === 'pedestrian_jaywalk' && track.outwardSign ? -track.outwardSign * WALK_OFFSET * 0.65 : 0
    let target = keepRight ? WALK_OFFSET : passLeft ? -WALK_OFFSET : curbBias
    if (room && target !== 0) {
      const spacing = Math.min(2 * WALK_OFFSET, safeMaxDodge - safeMinDodge)
      const leftLane = Math.max(safeMinDodge, Math.min(-spacing / 2, safeMaxDodge - spacing))
      target = target > 0 ? leftLane + spacing : leftLane
    } else if (target > safeMaxDodge && safeMinDodge < 0) target = safeMinDodge
    else if (target < safeMinDodge && safeMaxDodge > 0) target = safeMaxDodge
    const clampedLow = Math.max(safeMinDodge, Math.min(safeMaxDodge, minDodge))
    const clampedHigh = Math.max(clampedLow, Math.min(safeMaxDodge, maxDodge))
    const goal = squeeze
      ? safeMaxDodge * squeeze
      : narrow?.singleFile
        ? 0
        : Math.max(safeMinDodge, Math.min(safeMaxDodge, Math.max(clampedLow, Math.min(clampedHigh, target))))
    actor.dodge += (goal - actor.dodge) * (1 - Math.exp(-dt * (goal ? 3.5 : 1.2)))
    if (room) actor.dodge = Math.max(safeMinDodge, Math.min(safeMaxDodge, actor.dodge))
  }

  // Unsignalized junction queue + front-bumper stop line + Don't Block the Box
  advance = unsignalizedJunctionQueue.call(this, actor, track, person, reverse, dt, advance)

  // Signalized junction: unified group entry only, real front-bumper stop line, committed clearance, yellow dilemma zone, Don't Block the Box
  const sigTrack = !person && !reverse ? (track.signalControlled ? track : track.downstreamSignalTrack) : undefined
  const sigPhase = sigTrack ? this.phase(sigTrack) : 'green'
  const distToLine = sigTrack
    ? sigTrack === track
      ? (sigTrack.stopLineDist ?? Math.max(0, sigTrack.length - 4)) - (actor.dist + actor.halfLength)
      : track.length - actor.dist + (sigTrack.stopLineDist ?? Math.max(0, sigTrack.length - 4)) - actor.halfLength
    : Math.max(0, track.length - actor.dist)
  const hasRedLight = actorHasViolation(actor, 'red_light_run')
  const runningRed =
    actor.kind === 'scooter' &&
    !reverse &&
    hasRedLight &&
    !actor.cited &&
    Boolean(sigTrack) &&
    sigPhase === 'red' &&
    !crossTrafficBlocked

  let mustHoldAtStopLine = false
  if (sigTrack && !person && !reverse) {
    const grpId = sigTrack.junctionGroup ?? sigTrack.to
    if (sigTrack === track && distToLine < -0.05) {
      // Already crossed stop line -> committed to clear junction without stopping on yellow/red!
      actor.junctionCommitted = grpId
    }
    if (actor.junctionCommitted !== grpId) {
      let exitBlocker: Actor | undefined
      if (sigPhase === 'red') {
        if (runningRed) {
          if (distToLine <= 6) actor.redLightActive = true
        } else {
          mustHoldAtStopLine = true
        }
      } else if (sigPhase === 'yellow') {
        // Physical yellow dilemma zone (decel <= 3.8 m/s²): stop if achievable, else commit and clear during yellow + 2s all-red!
        const minStopDist = (actor.speed * actor.speed) / (2 * 3.8) + 0.35
        if (sigTrack === track && distToLine < minStopDist && actor.speed > 1.8) {
          actor.junctionCommitted = grpId
        } else {
          mustHoldAtStopLine = true
        }
      } else if (sigPhase === 'green' && sigTrack === track && distToLine <= 28) {
        // Step 5 Don't Block the Box: hold behind stop line on green when exit is full and car can comfortably stop behind line
        const minBoxStopDist = (actor.speed * actor.speed) / (2 * 3.8) + 0.25
        if (distToLine >= minBoxStopDist || actor.speed <= 2.2) {
          exitBlocker = this.findExitQueueBlocker(actor, actor.plannedExit)
          if (exitBlocker) mustHoldAtStopLine = true
        }
      }

      if (mustHoldAtStopLine && distToLine <= 34) {
        const gap = Math.max(0, distToLine - 0.35)
        const limit = gap <= 0.06 ? 0 : Math.min(gap, Math.sqrt(2 * 3.4 * gap) * dt)
        if (advance > gap && sigPhase !== 'green') this.stopped++
        if (limit < 1e-6 && exitBlocker) actor.waitingFor = exitBlocker
        advance = Math.min(advance, limit)
      }
    }
  }
  if (hasRedLight) {
    if (actor.cited) {
      actor.redLightActive = false
      actor.redLightTrailDist = undefined
    } else if (actor.redLightTrailDist !== undefined) {
      actor.redLightTrailDist += advance
      if (actor.redLightTrailDist > 14) {
        actor.redLightActive = false
        actor.redLightTrailDist = undefined
      }
    } else if (!runningRed || distToLine > 6) {
      actor.redLightActive = false
    }
  }
  if (person && !track.painted && track.nextLink?.painted && track.nextLink.pedSignal) {
    const nextPedPhase = this.pedestrianPhase(track.nextLink)
    if (nextPedPhase && nextPedPhase !== 'green') {
      const gap = Math.max(0, track.length - actor.dist - 0.15)
      const limit = gap <= 1.8 ? Math.min(gap, Math.sqrt(3.2 * gap) * dt) : gap
      if (gap <= 0.05) {
        advance = 0
        actor.waitingForSignal = true
        waitingSignalYaw = track.nextLink.yaw
        this.pedStopped++
      } else if (advance > limit) {
        advance = limit
      }
    }
  }
  // Physical low-speed backing unstick (only when space behind is clear, zero clipping)
  advance = backingUnstick.call(this, actor, person, reverse, dirX, dirZ, obstacles, dt, advance)

  const prevWaitingSince = actor.waitingSince
  if (Math.abs(advance) >= dt * 0.05) actor.waitingSince = undefined
  else actor.waitingSince ??= this.time
  if (actor.backing && narrow?.back) advance = -Math.min(0.6 * dt, narrow.back)

  // Step 1: Smooth comfortable deceleration floor (<= 4.45 m/s² for cars in cityFlow) while preserving G3 (depth <= 0.16m < 0.20m)
  let usedSmoothCushion = false
  const prevLongSpeed = actor.speed
  if (!person && this.cityFlowEnabled && actor.kind === 'car' && advance >= 0 && !officer) {
    const minSmoothAdv = Math.max(0, actor.speed - 4.45 * dt) * dt
    if (advance < minSmoothAdv) {
      const candDist = actor.dist + (reverse ? -minSmoothAdv : minSmoothAdv)
      const crossesRed = Boolean(
        sigTrack === track &&
          actor.junctionCommitted === undefined &&
          (sigPhase !== 'green' || mustHoldAtStopLine) &&
          candDist + actor.halfLength > track.stopLineDist - 0.08,
      )
      if (!crossesRed) {
        const pullingOver = actor.dutyState === 'pulled_over'
        const encroachLat = pullingOver ? 0 : (actor.encroachOffset ?? 0)
        let checkTrack = track
        let projDist = candDist
        let crossing = false
        if (!reverse && candDist >= track.length) {
          if (actor.plannedExitFrom !== track.id) {
            actor.plannedExit = this.selectExitTrack(actor, track)
            actor.plannedExitFrom = track.id
          }
          if (actor.plannedExit) {
            checkTrack = actor.plannedExit
            projDist = candDist - track.length
            crossing = true
          }
        }
        const off = checkTrack.offset + actor.dodge + encroachLat + (reverse ? WRONG_WAY_LATERAL_OFFSET : 0)
        const cx = checkTrack.start.x + checkTrack.dx * projDist - checkTrack.dz * off
        const cz = checkTrack.start.z + checkTrack.dz * projDist + checkTrack.dx * off
        const cyaw = this.computeStepYaw(checkTrack, dirX, dirZ, reverse, minSmoothAdv, sideways, crossing)
        let hitsPhys = false
        if (nearStatic(cx, cz)) {
          const probePt = this.staticProbePt
          probePt.x = cx
          probePt.y = actor.y
          probePt.z = cz
          if (resolveContact(probePt, probePt.y, cyaw, actor.halfWidth, actor.halfLength, staticSolids)) hitsPhys = true
        }
        if (!hitsPhys) {
          if (
            !this.stepPoseBlocked(
              actor,
              track,
              dirX,
              dirZ,
              reverse,
              encroachLat,
              sideways,
              minSmoothAdv,
              sideways,
              0.16,
            )
          ) {
            advance = minSmoothAdv
            usedSmoothCushion = true
          } else {
            const swStep = 2.2 * dt
            for (let sgn = 1; sgn >= -1; sgn -= 2) {
              const trySw = sideways + sgn * swStep
              if (
                Math.abs(actor.dodge + sgn * swStep) <= 1.1 &&
                !this.stepPoseBlocked(
                  actor,
                  track,
                  dirX,
                  dirZ,
                  reverse,
                  encroachLat,
                  sideways,
                  minSmoothAdv,
                  trySw,
                  0.16,
                )
              ) {
                actor.dodge += sgn * swStep
                sideways = trySw
                advance = minSmoothAdv
                usedSmoothCushion = true
                break
              }
            }
          }
        }
      }
    }
  }

  // IDOK-753: a bus that cannot steer is standing behind this vehicle while this vehicle waits for the bus. Make room:
  // the smallest collision-free move (aside, back, or on) that takes it further out of the lane the bus will sweep.
  const busClear = clearBusPath.call(this, actor, track, person, reverse, dirX, dirZ, dt, advance, sideways)
  advance = busClear.advance
  sideways = busClear.sideways

  // Step 2: Post-step hard 2D OBB anti-overlap guard (including backing `advance < 0` & exact post-swerve yaw -> G3 = 0)
  if (
    !person &&
    !(!this.cityFlowEnabled && this.dutyConfig.active && actor.kind === 'scooter') &&
    (advance !== 0 || sideways !== 0) &&
    !(actor.ghostPassUntil !== undefined && this.time < actor.ghostPassUntil)
  ) {
    const guardMaxDepth = usedSmoothCushion ? 0.16 : 0.03
    const pullingOver = actor.dutyState === 'pulled_over'
    const encroachLat = pullingOver ? 0 : (actor.encroachOffset ?? 0)
    const origSw = sideways
    let blocked = this.stepPoseBlocked(
      actor,
      track,
      dirX,
      dirZ,
      reverse,
      encroachLat,
      origSw,
      advance,
      sideways,
      guardMaxDepth,
    )
    if (blocked && sideways !== 0) {
      // First drop lateral swerve yaw (`31°` nose swing) so straight advance can proceed without clipping neighbors!
      actor.dodge -= sideways
      sideways = 0
      blocked = this.stepPoseBlocked(actor, track, dirX, dirZ, reverse, encroachLat, 0, advance, 0, guardMaxDepth)
    }
    if (blocked && advance > 0) {
      const blocker = this.guardBlocker
      if (
        advance <= 0.025 ||
        this.stepPoseBlocked(actor, track, dirX, dirZ, reverse, encroachLat, sideways, 0.005, sideways, guardMaxDepth)
      ) {
        advance = 0
      } else {
        let lo = 0.005,
          hi = advance
        for (let it = 0; it < 3; it++) {
          const mid = (lo + hi) * 0.5
          if (
            this.stepPoseBlocked(actor, track, dirX, dirZ, reverse, encroachLat, sideways, mid, sideways, guardMaxDepth)
          )
            hi = mid
          else lo = mid
        }
        advance = lo
      }
      if (blocker) actor.waitingFor = blocker
      if (advance < 1e-5) actor.waitingSince = prevWaitingSince ?? this.time
    } else if (blocked && advance < 0) {
      advance = 0
      actor.unstickBackUntil = undefined
      actor.waitingSince = prevWaitingSince ?? this.time
    }
  }

  const rawSpeed = Math.abs(advance) / dt
  actor.speed =
    !person && this.cityFlowEnabled && actor.kind === 'car' && advance >= 0 && !officer
      ? Math.max(rawSpeed, prevLongSpeed - 4.45 * dt)
      : rawSpeed
  if (reverse) actor.dist -= advance
  else actor.dist += advance
  if (blockVehicleMove.call(this, actor, track, person, reverse, advance, prevWaitingSince, camera, visible)) return
  if (person && actor.dist >= track.length) {
    const onward = track.walkGraph
      ? (this.onwardWalkGraph(track) ?? this.onwardWalk(track))
      : (this.onwardWalk(track) ?? this.shizijieTurnOrReverse(track))
    if (onward && onward.track.painted && onward.track.pedSignal && this.pedestrianPhase(onward.track) !== 'green') {
      actor.dist = track.length
      actor.speed = 0
      actor.waitingForSignal = true
      waitingSignalYaw = onward.track.yaw
      this.pedStopped++
    } else if (onward && !canRoute(onward.track.corridor, onward.dist, this.actors, actor)) {
      actor.dist = track.length
      actor.speed = 0
      actor.waitingAtGate = true
    } else if (onward) {
      const enteringCrossing = Boolean(!track.painted && onward.track.painted)
      actor.track = onward.track
      actor.dist = onward.dist
      this.transitions++
      if (enteringCrossing) {
        this.pedCrossed++
        this.onPedCross?.(onward.track, this.time)
      }
    } else if (
      this.cityFlowEnabled &&
      track.pairTrack &&
      this.usable(track.pairTrack) &&
      !segmentHitsShizijieNoPedZone(
        track.pairTrack.start.x,
        track.pairTrack.start.z,
        track.pairTrack.end.x,
        track.pairTrack.end.z,
      )
    ) {
      // Natural dead-end pause (1.8-4.2s) before turning back instead of freezing like a statue.
      actor.dist = track.length
      actor.speed = 0
      actor.pedDwellTurn = true
      actor.stoppedUntil = this.time + 1.8 + this.random() * 2.4
    } else {
      actor.dist = track.length
      actor.speed = 0
      actor.arrived = true
    }
  } else if (person && actor.dist < 0) {
    // Backing out of a pinch past this track's start continues onto the track behind, still facing forward.
    const behind = retreatTrack(actor) as Track | undefined
    if (behind) {
      actor.track = behind
      actor.dist = Math.max(0, behind.length + actor.dist)
      actor.yaw = behind.yaw
      this.transitions++
    } else actor.dist = 0
  } else if (
    vehicleTrackEnd.call(this, actor, track, reverse, obstacles, prevWaitingSince, runningRed, camera, visible)
  )
    return
  this.position(actor)
  const nextBinKey = Math.floor(actor.x / 16) * 65536 + Math.floor(actor.z / 16)
  if (nextBinKey !== prevBinKey) this.insertObstacle(actor)
  // Point the nose where it is going while it swerves.
  if (sideways && advance > 1e-4 && actor.track === track) {
    const swerve = Math.atan2(
      dirX * advance - track.dz * Math.max(-0.6 * advance, Math.min(0.6 * advance, sideways)),
      dirZ * advance + track.dx * Math.max(-0.6 * advance, Math.min(0.6 * advance, sideways)),
    )
    // On a rounded corner the swerve turns the nose away from the curve, not from the straight lane.
    actor.yaw = actor.cornerKappa !== undefined ? actor.yaw + turnBy(track.yaw, swerve) : swerve
  }
  if (!person) {
    // IDOK-731: sideways acceleration of the turn rolls cars slightly outwards and leans riders in; eased, never snapped.
    const target = cornerLean(actor.speed * actor.speed * (actor.cornerKappa ?? 0), actor.kind === 'scooter')
    const lean = actor.lean ?? 0
    actor.lean = lean + (target - lean) * (1 - Math.exp(-CORNER_LEAN_RATE * dt))
  }
  if (person && actor.waitingForSignal && waitingSignalYaw !== undefined) actor.yaw = waitingSignalYaw
  else if (
    person &&
    !actor.backing &&
    actor.track === track &&
    Math.hypot(actor.x - previousX, actor.z - previousZ) > 1e-5
  )
    actor.yaw = Math.atan2(actor.x - previousX, actor.z - previousZ)
  // Player collision check: sidewalk & nonmotor lane are 100% car-hit-free; walking calmly rarely gets hit;
  // motor-lane impacts only occur when running or ignoring horn, with impact speed strictly capped <= 25 km/h.
  hitPlayer.call(this, actor, officer, officerInSafeZone, officerRunning, officerWalkingCalmly, dirX, dirZ, advance)
}
