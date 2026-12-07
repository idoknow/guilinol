import {busPathIntrusion} from './contact.ts'
import {WRONG_WAY_LATERAL_OFFSET, YIELD_GIVE_UP_S, YIELD_MOVES, YIELD_PROGRESS_M, YIELD_STALL_S} from './sim-shared.ts'
import type {Actor, Track} from './sim-types.ts'
import type {Traffic} from './sim.ts'
/** What `advanceActor` reads back after a bus block: its `advance` / `sideways` (and the red-light cross-traffic flag). One reused object, no per-call allocation. */
const busYieldOut = {advance: 0, sideways: 0, crossTrafficBlocked: false}
/** Exact OBB + TTC check against the step's active buses; returns the new `advance` / `sideways` and whether cross traffic is blocked. */
export function yieldToStepBuses(
  this: Traffic,
  actor: Actor,
  track: Track,
  person: boolean,
  reverse: boolean,
  dirX: number,
  dirZ: number,
  hasRedLightViol: boolean,
  vehEncroachLat: number,
  obstacles: Traffic['obstacles'],
  dt: number,
  advance: number,
  sideways: number,
) {
  let crossTrafficBlocked = false
  if (!person && this.stepBuses.length > 0) {
    for (let b = 0; b < this.stepBuses.length; b++) {
      const bus = this.stepBuses[b]
      if (actor.overtake && actor.overtake.blocker === bus) continue
      if (Math.abs(bus.y - actor.y) > 2.8) continue
      const dx = bus.x - actor.x,
        dz = bus.z - actor.z
      if (dx * dx + dz * dz > 40 * 40) continue
      const ahead = dx * dirX + dz * dirZ
      const signedSide = dz * dirX - dx * dirZ
      const lateral = Math.abs(signedSide)
      const bUx = bus.ux ?? Math.sin(bus.yaw),
        bUz = bus.uz ?? Math.cos(bus.yaw)
      const bSpd = bus.speed ?? 0
      const align = bUx * dirX + bUz * dirZ
      const absC = Math.abs(align),
        absS = Math.sqrt(Math.max(0, 1 - absC * absC))
      const bHalfAlong = bus.halfLength * absC + bus.halfWidth * absS
      const bHalfSide = bus.halfWidth * absC + bus.halfLength * absS
      // Separate-lane oncoming traffic vs Bus uses tight 5cm hull margin so 2.2m undivided roads never deadlock
      const busCorridor = actor.halfWidth + bHalfSide + (align < -0.5 ? 0.05 : 0.18)

      if (hasRedLightViol && ahead > -2 && ahead < 24 && lateral < busCorridor + 3.0) {
        crossTrafficBlocked = true
      }
      // Both cars and scooters yield gently away from a close/oncoming bus hull toward their own outer curb!
      const maxBusDodge = actor.kind === 'scooter' ? 2.0 : 0.85
      if (ahead > -18.0 && ahead < bHalfAlong + 14.0 && lateral < actor.halfWidth + bHalfSide + 0.38) {
        const pushInTravel = signedSide >= 0 ? -1 : 1
        const pushInTrack = reverse ? -pushInTravel : pushInTravel
        const candDodge = Math.max(-maxBusDodge, Math.min(maxBusDodge, actor.dodge + pushInTrack * 2.2 * dt))
        const candOff = track.offset + candDodge + vehEncroachLat + (reverse ? WRONG_WAY_LATERAL_OFFSET : 0)
        const tx = track.start.x + track.dx * actor.dist - track.dz * candOff
        const tz = track.start.z + track.dz * actor.dist + track.dx * candOff
        let clearSide = true
        const tc = Math.floor(tx / 16),
          tr = Math.floor(tz / 16)
        chkLat: for (let ec = tc - 1; ec <= tc + 1; ec++)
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
                  actor.halfWidth + 0.05,
                  actor.halfLength,
                  o.x,
                  o.z,
                  o.yaw,
                  o.halfWidth,
                  o.halfLength,
                ) > 0
              ) {
                clearSide = false
                break chkLat
              }
            }
          }
        const curBusDepth = this.obbDepth(
          actor.x,
          actor.z,
          actor.yaw,
          actor.halfWidth + 0.04,
          actor.halfLength,
          bus.x,
          bus.z,
          bus.yaw,
          bus.halfWidth,
          bus.halfLength,
        )
        const newBusDepth = this.obbDepth(
          tx,
          tz,
          actor.yaw,
          actor.halfWidth + 0.04,
          actor.halfLength,
          bus.x,
          bus.z,
          bus.yaw,
          bus.halfWidth,
          bus.halfLength,
        )
        if (clearSide && (newBusDepth === 0 || newBusDepth < curBusDepth - 1e-4)) {
          sideways += candDodge - actor.dodge
          actor.dodge = candDodge
        }
      }
      if (ahead <= -0.4 || advance <= 0) continue

      let conflictAlong = -1
      if (lateral < busCorridor) {
        conflictAlong = ahead
      } else if (bSpd > 0.3 && lateral < busCorridor + 11.0) {
        const vLat = (bUz * dirX - bUx * dirZ) * bSpd
        const vAlong = (bUx * dirX + bUz * dirZ) * bSpd
        const closingLat = signedSide > 0 ? -vLat : vLat
        if (closingLat > 0.28) {
          const tEnter = (lateral - busCorridor) / closingLat
          if (tEnter <= 3.4) {
            const cAlong = ahead + vAlong * tEnter
            if (
              cAlong > -0.4 &&
              cAlong <= Math.max(6.0, actor.speed * (tEnter + 1.8)) + actor.halfLength + bHalfAlong
            ) {
              conflictAlong = cAlong
            }
          }
        }
      }
      if (conflictAlong >= 0) {
        const stopClear = align >= 0.3 ? 2.0 : 1.3
        const net = Math.max(0, conflictAlong - actor.halfLength - bHalfAlong - stopClear)
        const busLeadSpd = align >= 0.3 ? Math.max(0, bSpd * align) : 0
        const busLimit = net <= 0.08 ? 0 : Math.min(net, Math.sqrt(busLeadSpd * busLeadSpd + 2 * 3.4 * net) * dt)
        if (busLimit < 1e-6) {
          actor.waitingForBus = true
          // A wrong-way scooter confronting an oncoming bus yields by ending its wrong-way ride if OBB-clear after 1.2s
          if (
            !this.dutyConfig.active &&
            reverse &&
            align < -0.3 &&
            actor.waitingSince !== undefined &&
            this.time - actor.waitingSince >= 1.2
          ) {
            if (!this.stepPoseBlocked(actor, track, track.dx, track.dz, false, 0, 0, 0, 0, 0.02)) {
              actor.wrongWay = false
              actor.yaw = track.yaw
              actor.plannedExit = undefined
              actor.plannedExitFrom = undefined
            }
          }
        }
        advance = Math.min(advance, busLimit)
        if (advance < 1e-6) break
      }
    }
  }
  busYieldOut.advance = advance
  busYieldOut.sideways = sideways
  busYieldOut.crossTrafficBlocked = crossTrafficBlocked
  return busYieldOut
}
/** IDOK-753 room for a bus that cannot steer; returns the new `advance` / `sideways`. */
export function clearBusPath(
  this: Traffic,
  actor: Actor,
  track: Track,
  person: boolean,
  reverse: boolean,
  dirX: number,
  dirZ: number,
  dt: number,
  advance: number,
  sideways: number,
) {
  if (!person && actor.yieldBus) {
    actor.yieldBusTtl = (actor.yieldBusTtl ?? 0) - dt
    if (actor.yieldBusTtl <= 0) actor.yieldBus = undefined
    else if (!actor.leaving && !actor.knock && !actor.haltedByDuty) {
      const bus = actor.yieldBus
      // The request may lapse for a frame or two (the bus probe sees someone else first); only a real break restarts the clock.
      if (actor.yieldLastAt === undefined || this.time - actor.yieldLastAt > 2) {
        actor.yieldBusSince = this.time
        actor.yieldBest = undefined
      }
      actor.yieldLastAt = this.time
      const hw = actor.halfWidth,
        hl = actor.halfLength
      const now = busPathIntrusion(bus, actor.x, actor.z, actor.yaw, hw, hl)
      // Progress = getting further out of the bus path, or at least really moving (driving out across it counts).
      if (
        actor.yieldBest === undefined ||
        now < actor.yieldBest - YIELD_PROGRESS_M ||
        (actor.x - (actor.yieldAnchorX ?? actor.x)) ** 2 + (actor.z - (actor.yieldAnchorZ ?? actor.z)) ** 2 > 1
      ) {
        actor.yieldBest = Math.min(now, actor.yieldBest ?? now)
        actor.yieldBestAt = this.time
        actor.yieldAnchorX = actor.x
        actor.yieldAnchorZ = actor.z
      }
      if (now > 0) {
        const scooter = actor.kind === 'scooter'
        const lat = (scooter ? 1.6 : 1.1) * dt,
          lon = (scooter ? 1.4 : 1.0) * dt,
          maxDodge = 2.6
        const pullingOver = actor.dutyState === 'pulled_over'
        const encroachLat = pullingOver ? 0 : (actor.encroachOffset ?? 0)
        const perpX = -track.dz,
          perpZ = track.dx
        let best = now - 1e-3,
          bestAdv = 0,
          bestSw = 0,
          found = false
        for (let c = 0; c < YIELD_MOVES.length; c += 2) {
          const adv = YIELD_MOVES[c] * lon,
            sw = YIELD_MOVES[c + 1] * lat
          if (sw !== 0 && Math.abs(actor.dodge + sw) > maxDodge) continue
          if (adv < 0 && !reverse && actor.dist + adv < 0) continue
          const cx = actor.x + dirX * adv + perpX * sw,
            cz = actor.z + dirZ * adv + perpZ * sw
          const score = busPathIntrusion(bus, cx, cz, actor.yaw, hw, hl)
          if (score >= best) continue
          if (sw !== 0) {
            const side = sw > 0 ? 1 : -1,
              ex = perpX * side * (hw + 0.1),
              ez = perpZ * side * (hw + 0.1)
            if (
              !this.openRoad(track, cx + ex + dirX * hl, cz + ez + dirZ * hl) ||
              !this.openRoad(track, cx + ex - dirX * hl, cz + ez - dirZ * hl)
            )
              continue
          }
          if (this.stepPoseBlocked(actor, track, dirX, dirZ, reverse, encroachLat, 0, adv, sw, 0.03)) continue
          best = score
          bestAdv = adv
          bestSw = sw
          found = true
        }
        if (found) {
          advance = bestAdv
          if (bestSw !== 0) {
            actor.dodge += bestSw
            sideways += bestSw
          }
          actor.waitingFor = undefined
          actor.waitingSince = undefined
        }
        // Boxed in (no real progress for a while, or too long overall): fade out rather than hold the bus for ever.
        if (
          !this.dutyConfig.hiddenLifecycle &&
          (this.time - (actor.yieldBestAt ?? this.time) >= YIELD_STALL_S ||
            this.time - (actor.yieldBusSince ?? this.time) >= YIELD_GIVE_UP_S)
        ) {
          actor.leaving = true
        }
      }
    }
  }
  busYieldOut.advance = advance
  busYieldOut.sideways = sideways
  return busYieldOut
}
