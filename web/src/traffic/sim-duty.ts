// biome-ignore-all lint/complexity/useOptionalChain: moved verbatim from sim.ts (IDOK-1128)
import {ensureActorId} from './sim-shared.ts'
import {
  type Actor,
  POST_TICKET_SLOW_DURATION_S,
  type Position,
  type ReceiveTicketOptions,
  type ReceiveTicketResult,
  WHISTLE_FLEE_SURRENDER_PROB,
  type WhistleFlagHaltResult,
} from './sim-types.ts'
import type {Traffic} from './sim.ts'
import {
  type ActorViolationSnapshot,
  actorHasAnyViolation,
  encodeViolationMask,
  getActorViolations,
  pickPrimaryViolation,
} from './violations.ts'
export function getViolatorSnapshots(this: Traffic, opts?: {includeCited?: boolean}): ActorViolationSnapshot[] {
  const includeCited = Boolean(opts?.includeCited)
  const out: ActorViolationSnapshot[] = []
  for (const a of this.actors) {
    if (a.leaving || a.pendingRecycle || a.kind !== 'scooter') continue
    if (!includeCited && a.cited) continue
    const violations = getActorViolations(a)
    if (!violations.length) continue
    const rev = Boolean(a.wrongWay)
    out.push({
      actor: a,
      actorId: ensureActorId(a),
      kind: a.kind,
      vehicleSubtype: a.vehicleSubtype,
      violation: pickPrimaryViolation(violations),
      violations,
      violationMask: encodeViolationMask(violations),
      hasNoHelmet: violations.includes('no_helmet'),
      hasSidewalkRiding: violations.includes('sidewalk_riding'),
      laneCompliant: a.laneCompliant !== false,
      encroachmentKind: a.encroachmentKind ?? 'none',
      cited: Boolean(a.cited),
      dutyState: a.dutyState ?? 'normal',
      x: a.x,
      y: a.y,
      z: a.z,
      yaw: a.yaw,
      speed: a.speed,
      headingX: rev ? -a.track.dx : a.track.dx,
      headingZ: rev ? -a.track.dz : a.track.dz,
    })
  }
  return out
}
export function notifyViolatorCited(this: Traffic, actor?: Actor) {
  if (actor) {
    actor.cited = true
    this.countedCitedActors.add(actor)
  }
  this.lastViolatorCitedAt = this.time
}
export function syncCitedViolatorCooldown(this: Traffic) {
  for (const actor of this.actors) {
    if (actor.cited && actorHasAnyViolation(actor) && !this.countedCitedActors.has(actor)) {
      this.countedCitedActors.add(actor)
      this.lastViolatorCitedAt = this.time
    }
  }
}
export function getViolatorCooldownRemaining(this: Traffic): number {
  const ov = this.getStoryOverride()
  const cd = ov?.violatorCooldownSec ?? this.dutyConfig.violatorCooldownSec ?? 0
  if (cd <= 0 || !Number.isFinite(this.lastViolatorCitedAt)) return 0
  return Math.max(0, cd - (this.time - this.lastViolatorCitedAt))
}
export function canSpawnViolator(this: Traffic): boolean {
  const cfg = this.dutyConfig
  const ov = this.getStoryOverride()
  const cooldownSec = ov?.violatorCooldownSec ?? cfg.violatorCooldownSec
  if (cooldownSec !== undefined && cooldownSec > 0 && this.time - this.lastViolatorCitedAt < cooldownSec) {
    return false
  }
  let activeVehicles = 0,
    activeViolators = 0
  for (const a of this.actors) {
    if (a.leaving || a.pendingRecycle || a.kind === 'person') continue
    activeVehicles++
    if (a.kind === 'scooter' && !a.cited && actorHasAnyViolation(a)) {
      activeViolators++
    }
  }
  const maxConcurrent = ov?.maxConcurrentViolators ?? cfg.maxConcurrentViolators
  if (maxConcurrent !== undefined && activeViolators >= maxConcurrent) {
    return false
  }
  const maxRatio = ov?.maxViolatorRatio ?? cfg.maxViolatorRatio
  if (maxRatio !== undefined && maxRatio < 1) {
    // Enforce strict ratio cap with 2-vehicle exit headroom so normal vehicles leaving bridge never spike share > maxViolatorRatio.
    const projectedTotal = activeVehicles + 1
    const projectedViolators = activeViolators + 1
    const effectiveTotal = Math.max(1, projectedTotal - 2)
    if (projectedViolators / projectedTotal > maxRatio || projectedViolators / effectiveTotal > maxRatio) {
      return false
    }
  }
  return true
}
export function findActor(this: Traffic, actorOrId: string | number | Actor | null | undefined): Actor | undefined {
  if (!actorOrId) return undefined
  if (typeof actorOrId === 'object') {
    return this.actors.includes(actorOrId) ? actorOrId : undefined
  }
  const key = String(actorOrId)
  return this.actors.find(a => ensureActorId(a) === key)
}
export function beginPullOver(this: Traffic, actor: Actor, stopDurationSec: number) {
  ensureActorId(actor)
  const target = this.dutyConfig.computePullOverTarget?.(actor)
  actor.dutyState = 'pulling_over'
  actor.blinker = 'right'
  actor.fleeUntil = undefined
  actor.whistleSlowUntil = undefined
  actor.haltedByDuty = false
  actor.stoppedUntil = undefined
  actor.holdUntil = undefined
  actor.pullOverTargetDodge = target ? target.targetDodge : 1.1
  actor.pullOverTargetLocalZ = target ? target.targetLocalZ : undefined
  actor.pullOverStopDurationSec = Math.max(4, stopDurationSec)
  actor.pullOverNotified = false
  actor.lookAtOfficer = false
}
export function pullOverViolator(this: Traffic, actorOrId: string | number | Actor, stopDurationSec = 45): boolean {
  const actor = this.findActor(actorOrId)
  if (!actor || actor.kind !== 'scooter' || actor.leaving) return false
  if (actor.dutyState === 'pulled_over' || actor.dutyState === 'halted') {
    actor.lookAtOfficer = true
    this.stopActor(actor, Math.max(4, stopDurationSec))
    return true
  }
  this.beginPullOver(actor, stopDurationSec)
  return true
}
export function releaseViolator(this: Traffic, actorOrId: string | number | Actor): boolean {
  const actor = this.findActor(actorOrId)
  if (!actor) return false
  actor.haltedByDuty = false
  actor.stoppedUntil = undefined
  actor.holdUntil = undefined
  actor.blinker = 'none'
  actor.lookAtOfficer = false
  actor.pullOverTargetDodge = undefined
  actor.pullOverNotified = false
  if (actor.dutyState === 'pulling_over' || actor.dutyState === 'pulled_over' || actor.dutyState === 'halted') {
    actor.dutyState = 'normal'
  }
  return true
}
export function commandRelease(this: Traffic, origin: Position, rangeM = 10): Actor[] {
  const released: Actor[] = []
  for (const actor of this.actors) {
    if (actor.kind !== 'scooter' || actor.leaving) continue
    if (
      actor.dutyState !== 'pulled_over' &&
      actor.dutyState !== 'pulling_over' &&
      actor.dutyState !== 'halted' &&
      !actor.haltedByDuty
    )
      continue
    if (Math.abs(actor.y - origin.y) > 3) continue
    if (Math.hypot(actor.x - origin.x, actor.z - origin.z) > rangeM) continue
    if (this.releaseViolator(actor)) released.push(actor)
  }
  return released
}
export function receiveTicket(
  this: Traffic,
  actorOrId: string | number | Actor,
  opts?: ReceiveTicketOptions,
): ReceiveTicketResult {
  const actor = this.findActor(actorOrId)
  if (!actor) return {ok: false, reason: 'not_found'}
  const actorId = ensureActorId(actor)
  if (actor.ticketReceived || (!opts?.allowAlreadyCited && actor.cited)) {
    return {ok: false, reason: 'already_cited', actor, actorId, ticketId: actor.heldTicketId}
  }
  const ticketId = opts?.ticketId ?? `TKT-${actorId}`
  const slowDurationSec = Math.max(0.5, opts?.slowDurationSec ?? POST_TICKET_SLOW_DURATION_S)
  actor.cited = true
  actor.ticketReceived = true
  actor.holdingReceipt = true
  actor.heldTicketId = ticketId
  actor.heldTicketHandSide = opts?.handSide ?? actor.heldTicketHandSide ?? 'right'
  actor.ticketReceivedAt = this.time
  actor.ticketReceiveAnimDuration = 1.15
  actor.ticketReceiveAnimUntil = this.time + actor.ticketReceiveAnimDuration
  actor.ticketReceiveAnimActive = true
  actor.ticketReceiveAnimElapsed = 0
  actor.postTicketSlowUntil = this.time + slowDurationSec
  actor.haltedByDuty = false
  actor.stoppedUntil = undefined
  actor.holdUntil = undefined
  actor.blinker = 'none'
  actor.lookAtOfficer = false
  actor.fleeUntil = undefined
  actor.whistleSlowUntil = undefined
  actor.pullOverTargetDodge = undefined
  actor.dutyState = 'leaving_with_ticket'
  this.notifyViolatorCited(actor)
  this.onTicketReceived?.({
    actor,
    actorId,
    ticketId,
    handBone: opts?.handBone,
    ticketObject: opts?.ticketObject,
    time: this.time,
  })
  return {ok: true, actor, actorId, ticketId}
}
export function commandHalt(
  this: Traffic,
  origin: Position,
  opts?: {
    kind?: 'whistle' | 'flag'
    rangeM?: number
    haltProbability?: number
    stopDurationSec?: number
    pullOver?: boolean
    random?: () => number
  },
): WhistleFlagHaltResult {
  const kind = opts?.kind ?? 'whistle'
  const rangeM = Math.max(4, opts?.rangeM ?? (kind === 'flag' ? 10 : 12))
  const stopDurationSec = Math.max(2, opts?.stopDurationSec ?? (kind === 'flag' ? 45 : 14))
  const rng = opts?.random ?? this.random
  const halted: Actor[] = []
  const fled: Actor[] = []
  for (const actor of this.actors) {
    if (actor.kind !== 'scooter' || actor.leaving || actor.cited || actor.ticketReceived || actor.scale < 0.5) continue
    if (!actorHasAnyViolation(actor)) continue
    if (Math.abs(actor.y - origin.y) > 3) continue
    const dist = Math.hypot(actor.x - origin.x, actor.z - origin.z)
    if (dist > rangeM) continue
    ensureActorId(actor)
    const isFleeing = actor.dutyState === 'fleeing' || actor.dutyState === 'evading'
    if (kind === 'flag') {
      const prob = opts?.haltProbability !== undefined ? Math.min(1, Math.max(0, opts.haltProbability)) : 1
      if (rng() < prob) {
        if (opts?.pullOver === false) {
          actor.dutyState = 'halted'
          actor.haltedByDuty = true
          actor.fleeUntil = undefined
          actor.brakingForOfficer = false
          actor.lookAtOfficer = true
          this.stopActor(actor, stopDurationSec)
        } else {
          this.beginPullOver(actor, stopDurationSec)
        }
        halted.push(actor)
      } else {
        actor.dutyState = 'fleeing'
        actor.haltedByDuty = false
        actor.fleeUntil = this.time + 7
        const dirX = actor.wrongWay ? -actor.track.dx : actor.track.dx
        const dirZ = actor.wrongWay ? -actor.track.dz : actor.track.dz
        const side = (origin.z - actor.z) * dirX - (origin.x - actor.x) * dirZ
        const maxDodgeBound = actor.track.gradeSeparated === 'jiefang' ? 0.6 : 0.85
        actor.dodge = Math.max(-maxDodgeBound, Math.min(maxDodgeBound, actor.dodge - Math.sign(side || 1) * 0.45))
        fled.push(actor)
      }
      continue
    }
    // Whistle ('whistle'): fleeing violators abandon escape with 40% default probability; non-fleeing violators slow down
    if (isFleeing) {
      const prob =
        opts?.haltProbability !== undefined
          ? Math.min(1, Math.max(0, opts.haltProbability))
          : WHISTLE_FLEE_SURRENDER_PROB
      if (rng() < prob) {
        if (opts?.haltProbability !== undefined && opts?.pullOver !== true) {
          actor.dutyState = 'halted'
          actor.haltedByDuty = true
          actor.fleeUntil = undefined
          actor.brakingForOfficer = false
          actor.lookAtOfficer = true
          if (actor.track.kind === 'nonmotor') actor.dodge = 0.35
          this.stopActor(actor, stopDurationSec)
        } else {
          this.beginPullOver(actor, stopDurationSec)
        }
        halted.push(actor)
      } else {
        actor.dutyState = 'fleeing'
        actor.haltedByDuty = false
        actor.fleeUntil = this.time + 7
        fled.push(actor)
      }
    } else if (opts?.haltProbability !== undefined) {
      const prob = Math.min(1, Math.max(0, opts.haltProbability))
      if (rng() < prob) {
        if (opts.pullOver === true) {
          this.beginPullOver(actor, stopDurationSec)
        } else {
          actor.dutyState = 'halted'
          actor.haltedByDuty = true
          actor.fleeUntil = undefined
          actor.brakingForOfficer = false
          actor.lookAtOfficer = true
          if (actor.track.kind === 'nonmotor') actor.dodge = 0.35
          this.stopActor(actor, stopDurationSec)
        }
        halted.push(actor)
      } else {
        actor.dutyState = 'fleeing'
        actor.haltedByDuty = false
        actor.fleeUntil = this.time + 7
        const dirX = actor.wrongWay ? -actor.track.dx : actor.track.dx
        const dirZ = actor.wrongWay ? -actor.track.dz : actor.track.dz
        const side = (origin.z - actor.z) * dirX - (origin.x - actor.x) * dirZ
        const maxDodgeBound = actor.track.gradeSeparated === 'jiefang' ? 0.6 : 0.85
        actor.dodge = Math.max(-maxDodgeBound, Math.min(maxDodgeBound, actor.dodge - Math.sign(side || 1) * 0.45))
        fled.push(actor)
      }
    } else {
      // Default Q whistle on non-fleeing violator within 12m: audible warning slowdown
      actor.whistleSlowUntil = this.time + 3.5
      actor.brakingForOfficer = true
    }
  }
  return {affected: halted.length + fled.length, halted, fled}
}
