import {
  BRAKE_START_DIST_M,
  HORN_IGNORE_GRACE_S,
  HORN_WARN_DIST_M,
  MAX_PLAYER_HIT_SPEED_MS,
  ensureActorId,
} from './sim-shared.ts'
import type {Actor, HitSeverity, Position, Track} from './sim-types.ts'
import type {Traffic} from './sim.ts'
/** Ticket-receive arm reach progress. */
export function updateTicketReceiveAnim(this: Traffic, actor: Actor) {
  if (actor.ticketReceiveAnimUntil !== undefined) {
    const dur = actor.ticketReceiveAnimDuration ?? 1.15
    const startAt = actor.ticketReceiveAnimUntil - dur
    if (this.time < actor.ticketReceiveAnimUntil) {
      actor.ticketReceiveAnimActive = true
      actor.ticketReceiveAnimElapsed = Math.max(0, this.time - startAt)
    } else {
      actor.ticketReceiveAnimActive = false
      actor.ticketReceiveAnimElapsed = dur
      actor.ticketReceiveAnimUntil = undefined
    }
  }
}
/** Flag/whistle pull-over: blinker, slow down, steer to the curb, stop. True while pulling over (`advanceActor` stops here). */
export function stepPullingOver(this: Traffic, actor: Actor, track: Track, dt: number) {
  if (actor.dutyState === 'pulling_over') {
    actor.blinker = 'right'
    actor.brakingForOfficer = true
    const targetDodge = actor.pullOverTargetDodge ?? 1.1
    const diff = targetDodge - actor.dodge
    const maxLateralStep = 2.8 * dt
    actor.dodge += Math.abs(diff) <= maxLateralStep ? diff : Math.sign(diff) * maxLateralStep
    const nextSpeed = Math.max(0, actor.speed - 4.8 * dt)
    const stepDist = nextSpeed * dt
    const rev = Boolean(actor.wrongWay)
    if (rev) actor.dist = Math.max(0, actor.dist - stepDist)
    else actor.dist = Math.min(track.length, actor.dist + stepDist)
    actor.speed = nextSpeed
    this.position(actor)
    if (actor.speed <= 0.08 && Math.abs(targetDodge - actor.dodge) <= 0.06) {
      actor.dodge = targetDodge
      actor.speed = 0
      this.position(actor)
      actor.dutyState = 'pulled_over'
      actor.haltedByDuty = true
      actor.brakingForOfficer = false
      actor.lookAtOfficer = true
      this.stopActor(actor, actor.pullOverStopDurationSec ?? 45)
      if (!actor.pullOverNotified) {
        actor.pullOverNotified = true
        const localZ = actor.pullOverTargetLocalZ ?? null
        this.onViolatorPulledOver?.({
          actor,
          actorId: ensureActorId(actor),
          pos: {x: actor.x, y: actor.y, z: actor.z},
          localZ,
          side: localZ === null ? 'unknown' : localZ < 0 ? 'north' : 'south',
          time: this.time,
        })
      }
    }
    return true
  }
  return false
}
/** Vehicles near the on-foot officer: fleeing riders swerve, others honk, brake or stand; returns the new `desiredSpeed`. */
export function reactToOfficer(
  this: Traffic,
  actor: Actor,
  track: Track,
  person: boolean,
  officer: Position | undefined,
  escaping: boolean,
  officerInSafeZone: boolean,
  officerRunning: boolean,
  officerWalkingCalmly: boolean,
  dirX: number,
  dirZ: number,
  dt: number,
  maxSpeed: number,
  accelRate: number,
  desiredSpeed: number,
) {
  if (!person && officer && actor.kind === 'scooter' && escaping) {
    const odx = officer.x - actor.x,
      odz = officer.z - actor.z,
      ody = Math.abs(officer.y - actor.y)
    const oahead = odx * dirX + odz * dirZ,
      olateral = Math.abs(odx * dirZ - odz * dirX)
    // Swerve away from the officer, in the lane frame so that wrong-way riders do too. The side is kept:
    // picking it anew each tick made riders hop from side to side, standing ones most of all.
    const laneSide = odz * track.dx - odx * track.dz
    if (actor.fleeSide === undefined || laneSide * actor.fleeSide > 0.6) actor.fleeSide = laneSide > 0 ? -1 : 1
    const inWay = ody <= 2.5 && oahead > 0 && oahead < 7.5 && olateral < actor.halfWidth + 0.85
    if (inWay || actor.dutyState === 'fleeing') {
      const bound = track.gradeSeparated === 'jiefang' ? 0.6 : 0.85
      const step = Math.min(2.2, 0.25 + 0.5 * actor.speed) * dt
      const gap = actor.fleeSide * bound - actor.dodge
      actor.dodge += Math.max(-step, Math.min(step, gap))
    }
    if (inWay) {
      if (oahead < 4.2 && olateral < actor.halfWidth + 0.62) {
        const yieldCap = oahead <= 1.8 ? 0 : maxSpeed * Math.max(0, (oahead - 1.8) / 2.4)
        actor.brakingForOfficer = true
        desiredSpeed =
          actor.speed > yieldCap ? Math.max(yieldCap, actor.speed - 9.5 * dt) : Math.min(yieldCap, desiredSpeed)
      }
    }
  }
  let officerHold = false
  if (!person && officer && !escaping) {
    const odx = officer.x - actor.x,
      odz = officer.z - actor.z,
      ody = Math.abs(officer.y - actor.y)
    const oahead = odx * dirX + odz * dirZ,
      olateral = Math.abs(odx * dirZ - odz * dirX)
    const inCarLane =
      actor.kind === 'car' &&
      !officerInSafeZone &&
      ody <= 2.5 &&
      oahead > -1 &&
      oahead <= HORN_WARN_DIST_M &&
      olateral < actor.halfWidth + 1.1
    if (inCarLane) {
      // Stage 1: Honk warning before braking hard
      if (oahead > 0 && oahead <= HORN_WARN_DIST_M) {
        actor.honkingForOfficer = true
        if (actor.officerWarningSince === undefined) actor.officerWarningSince = this.time
        if (actor.lastHornAt === undefined || this.time - actor.lastHornAt >= 1.5) {
          actor.lastHornAt = this.time
          actor.hornCount = (actor.hornCount ?? 0) + 1
          this.onPlayerHorn?.({actor, dist: oahead, speed: actor.speed, time: this.time})
        }
      }
      // Stage 2: Decelerate aggressively after horn; full-stop for calm walking, cap <= 25 km/h if ignoring horn / running
      if (oahead > 0 && oahead <= BRAKE_START_DIST_M) {
        actor.brakingForOfficer = true
        const warnElapsed = actor.officerWarningSince !== undefined ? this.time - actor.officerWarningSince : 0
        const ignoringHorn = warnElapsed >= HORN_IGNORE_GRACE_S || oahead <= 5.5
        const vulnerable = officerRunning || (!officerWalkingCalmly && ignoringHorn)
        let cautionCap: number
        let brakeRate: number
        if (!vulnerable) {
          cautionCap = oahead <= 3.6 ? 0 : Math.min(MAX_PLAYER_HIT_SPEED_MS, (oahead - 3.5) * 0.8)
          brakeRate = 9.0
        } else {
          const hitCap = Math.min(maxSpeed, MAX_PLAYER_HIT_SPEED_MS)
          const t = Math.min(1, Math.max(0, (oahead - 4) / (BRAKE_START_DIST_M - 4)))
          cautionCap = Math.min(hitCap, 4.6 + (hitCap - 4.6) * t)
          brakeRate = oahead <= 6 ? 14.0 : 8.0
        }
        desiredSpeed =
          actor.speed > cautionCap
            ? Math.max(cautionCap, actor.speed - brakeRate * dt)
            : Math.min(cautionCap, actor.speed + dt * accelRate)
      }
    } else {
      if (oahead <= -2 || olateral > actor.halfWidth + 1.8) actor.officerWarningSince = undefined
      if (ody <= 2.5 && oahead > -1 && oahead < 26 && olateral < 6.5) {
        let cautionCap = maxSpeed
        // Whoever stands for the officer moves off only once the way is clearly open again.
        const held = actor.officerHold === true
        if (actor.kind === 'scooter' && olateral < actor.halfWidth + (held ? 1.3 : 1.0) && oahead > 0 && oahead < 10) {
          officerHold = held || oahead <= 2.4
          if (held && oahead > 2.9) officerHold = false
          cautionCap = officerHold ? 0 : maxSpeed * Math.max(0, (oahead - 2.2) / 8)
        } else if (olateral < actor.halfWidth + 1.1 && oahead > 0 && oahead < 14) {
          cautionCap = maxSpeed * Math.max(0, (oahead - 2.5) / 14)
        } else {
          const t = Math.min(1, Math.max(0, (oahead - 2) / 24))
          cautionCap = maxSpeed * (0.42 + 0.58 * t)
        }
        if (cautionCap < maxSpeed) {
          actor.brakingForOfficer = true
          const brakeRate = actor.kind === 'car' ? 5.5 : 7.5
          desiredSpeed =
            actor.speed > cautionCap
              ? Math.max(cautionCap, actor.speed - brakeRate * dt)
              : Math.min(cautionCap, actor.speed + dt * accelRate)
        }
      }
    }
  }
  actor.officerHold = officerHold
  return desiredSpeed
}
/** Car hits the on-foot officer (player) at a capped speed; called last in `advanceActor`. */
export function hitPlayer(
  this: Traffic,
  actor: Actor,
  officer: Position | undefined,
  officerInSafeZone: boolean,
  officerRunning: boolean,
  officerWalkingCalmly: boolean,
  dirX: number,
  dirZ: number,
  advance: number,
) {
  if (
    actor.kind === 'car' &&
    officer &&
    !officerInSafeZone &&
    this.onPlayerHit &&
    !actor.leaving &&
    actor.scale >= 0.5 &&
    actor.speed > 1.2
  ) {
    const warnElapsed = actor.officerWarningSince !== undefined ? this.time - actor.officerWarningSince : 0
    const ignoringHorn = warnElapsed >= HORN_IGNORE_GRACE_S || actor.lastHornAt !== undefined
    const canHit = (officerRunning || !officerWalkingCalmly) && ignoringHorn
    if (canHit && this.time - this.lastHitAt >= 1.2 && this.time - (actor.lastPlayerHitAt ?? -Infinity) >= 6) {
      const hdx = officer.x - actor.x,
        hdz = officer.z - actor.z,
        hdy = Math.abs(officer.y - actor.y)
      if (hdy <= 2.2) {
        const along = hdx * dirX + hdz * dirZ
        const across = Math.abs(hdx * dirZ - hdz * dirX)
        const playerR = 0.45
        if (
          along >= -(actor.halfLength + playerR + advance) &&
          along <= actor.halfLength + playerR &&
          across <= actor.halfWidth + playerR
        ) {
          if (actor.lastHornAt === undefined) {
            actor.lastHornAt = this.time
            actor.hornCount = (actor.hornCount ?? 0) + 1
            this.onPlayerHorn?.({actor, dist: Math.max(0, along), speed: actor.speed, time: this.time})
          }
          const impactSpeed = Math.min(actor.speed, MAX_PLAYER_HIT_SPEED_MS)
          actor.speed = impactSpeed
          const speedKmh = impactSpeed * 3.6
          const severity: HitSeverity = this.dutyConfig.active
            ? 'light'
            : impactSpeed >= 6.2
              ? 'heavy'
              : impactSpeed >= 3.8
                ? 'medium'
                : 'light'
          const severityScore = this.dutyConfig.active
            ? Math.min(0.45, Math.max(0.25, 0.25 + (impactSpeed / MAX_PLAYER_HIT_SPEED_MS) * 0.2))
            : Math.min(1, Math.max(0.25, impactSpeed / 10))
          const len = Math.hypot(dirX, dirZ) || 1
          const dir = {x: dirX / len, z: dirZ / len}
          this.lastHitAt = this.time
          actor.lastPlayerHitAt = this.time
          this.stopActor(actor, 4.5)
          this.onPlayerHit(severity, dir, {
            severity,
            severityScore,
            dir,
            speed: impactSpeed,
            speedKmh,
            honkedBeforeHit: (actor.hornCount ?? 0) > 0,
            actor,
          })
        }
      }
    }
  }
}
