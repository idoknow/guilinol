// biome-ignore-all lint/complexity/useMathMinMax: moved verbatim from sim.ts (IDOK-1128)
// biome-ignore-all lint/complexity/useOptionalChain: moved verbatim from sim.ts (IDOK-1128)
// biome-ignore-all lint/style/noNonNullAssertion: moved verbatim from sim.ts (IDOK-1128)
import {QUIET_ZONE_BUFFER_M, isPointInQuietZone, segmentHitsQuietZone} from '../game/quiet-zones.ts'
import {ensureActorId, pointToSegmentDistSq} from './sim-shared.ts'
import type {Actor, Graph, Node, Track} from './sim-types.ts'
import type {Traffic} from './sim.ts'
export function computePedConflictMask(this: Traffic, signalNode: number, dx: number, dz: number): number | null {
  const phaseDirs = this.signalPhaseDirs.get(signalNode)
  if (!phaseDirs || phaseDirs.length < 2) return null
  const len = Math.hypot(dx, dz)
  if (len < 1e-6) return null
  const ndx = dx / len,
    ndz = dz / len
  let conflictMask = 0
  for (let p = 0; p < phaseDirs.length && p < 31; p++) {
    const dirs = phaseDirs[p]
    for (let i = 0; i < dirs.length; i++) {
      if (Math.abs(dirs[i][0] * ndx + dirs[i][1] * ndz) <= 0.75) {
        conflictMask |= 1 << p
        break
      }
    }
  }
  const allMask = (1 << Math.min(phaseDirs.length, 31)) - 1
  if (!conflictMask || (allMask & ~conflictMask) === 0) return null
  return conflictMask
}
/** Pedestrian signal phase for a direction (dx, dz) at a signalised node using the unified SignalPlan. */
export function getPedestrianSignalPhase(
  this: Traffic,
  signalNode: number,
  dx: number,
  dz: number,
  time = this.time + this.signalShift,
): 'green' | 'red' | 'yellow' | null {
  // IDOK-1161: baked programmes carry their own crosswalks and pedestrian phases (red flash → 'yellow').
  const baked = this.signalPlan.pedestrian(signalNode, dx, dz, time)
  if (baked) return baked === 'flash' ? 'yellow' : baked
  const conflictMask = this.computePedConflictMask(signalNode, dx, dz)
  if (conflictMask === null) return null
  const state = this.signalPlan.state(signalNode, time, this.pedSigScratch)
  if (!state) return null
  return (conflictMask & (1 << state.phase)) !== 0 ? 'red' : state.color
}
/** Pedestrian signal phase bound to a painted crossing track (`null` when unsignalised). */
export function pedestrianPhase(
  this: Traffic,
  track: Track,
  time = this.time + this.signalShift,
): 'green' | 'red' | 'yellow' | null {
  const ctrl = track.pedSignal
  if (!ctrl) return null
  const baked = this.signalPlan.pedestrian(ctrl.signalNode, track.dx, track.dz, time)
  if (baked) return baked === 'flash' ? 'yellow' : baked
  const state = this.signalPlan.state(ctrl.signalNode, time, this.pedSigScratch)
  if (!state) return null
  return (ctrl.conflictMask & (1 << state.phase)) !== 0 ? 'red' : state.color
}
/** Returns whether `(x, z)` lies inside any configured campus quiet zone (plus outer buffer). */
export function isPointQuiet(this: Traffic, x: number, z: number, bufferM = QUIET_ZONE_BUFFER_M): boolean {
  if (!this.quietZones.length) return false
  const pad = Math.max(0, bufferM)
  if (x < this.quietMinX - pad || x > this.quietMaxX + pad || z < this.quietMinZ - pad || z > this.quietMaxZ + pad)
    return false
  return isPointInQuietZone(x, z, pad, this.quietZones)
}
export function trackHitsQuietZone(this: Traffic, track: Track, bufferM = QUIET_ZONE_BUFFER_M): boolean {
  if (!this.quietZones.length) return false
  const off = track.offset || 0
  const ax = track.start.x - track.dz * off,
    az = track.start.z + track.dx * off
  const bx = track.end.x - track.dz * off,
    bz = track.end.z + track.dx * off
  const pad = Math.max(0, bufferM)
  const minX = ax < bx ? ax : bx,
    maxX = ax > bx ? ax : bx,
    minZ = az < bz ? az : bz,
    maxZ = az > bz ? az : bz
  if (
    maxX < this.quietMinX - pad ||
    minX > this.quietMaxX + pad ||
    maxZ < this.quietMinZ - pad ||
    minZ > this.quietMaxZ + pad
  )
    return false
  return segmentHitsQuietZone(ax, az, bx, bz, pad, this.quietZones)
}
export function compileJunctionRealism(this: Traffic) {
  const groupNodes = new Map<number, Set<number>>()
  for (const sig of this.signal.values()) {
    let set = groupNodes.get(sig.group)
    if (!set) {
      set = new Set()
      groupNodes.set(sig.group, set)
    }
    set.add(sig.node)
  }
  const expandedGroupNodes = new Map<number, Set<number>>()
  const nodeToGroup = new Map<number, number>()
  for (const [grp, coreNodes] of groupNodes) {
    const exp = new Set(coreNodes)
    for (const startNode of coreNodes) {
      const stack: {u: number; d: number; path: number[]}[] = [{u: startNode, d: 0, path: [startNode]}]
      while (stack.length) {
        const cur = stack.pop()!
        if (cur.path.length > 4) continue
        for (const edge of this.exits.get(cur.u) ?? []) {
          if (edge.walk || cur.d + edge.length > 55) continue
          if (coreNodes.has(edge.to) && edge.to !== startNode) {
            for (const pn of cur.path) exp.add(pn)
          } else if (!cur.path.includes(edge.to)) {
            stack.push({u: edge.to, d: cur.d + edge.length, path: [...cur.path, edge.to]})
          }
        }
      }
    }
    expandedGroupNodes.set(grp, exp)
    for (const nid of exp) {
      this.junctions.delete(nid)
      nodeToGroup.set(nid, grp)
    }
  }

  for (const list of this.exits.values()) {
    for (const track of list) {
      if (track.walk) {
        track.stopLineDist = track.length
        continue
      }
      const gFrom = nodeToGroup.get(track.from)
      const gTo = nodeToGroup.get(track.to)
      if (gTo !== undefined && gFrom === gTo) {
        track.junctionGroup = gTo
        track.isJunctionInternal = true
        track.signalControlled = false
        track.stopLineDist = track.length
        continue
      }
      if (this.signal.has(track.to)) {
        const sig = this.signal.get(track.to)!
        track.junctionGroup = sig.group
        track.isJunctionInternal = false
        track.signalControlled = true
        let crossHalfW = 2.5
        for (const inc of this.entries.get(track.to) ?? []) {
          if (inc.walk) continue
          if (Math.abs(track.dx * inc.dz - track.dz * inc.dx) > 0.45) {
            crossHalfW = Math.max(crossHalfW, Math.abs(inc.offset || 0) + (inc.width ?? 3) * 0.5)
          }
        }
        for (const out of this.exits.get(track.to) ?? []) {
          if (out.walk) continue
          if (Math.abs(track.dx * out.dz - track.dz * out.dx) > 0.45) {
            crossHalfW = Math.max(crossHalfW, Math.abs(out.offset || 0) + (out.width ?? 3) * 0.5)
          }
        }
        crossHalfW = Math.min(8.0, crossHalfW)
        const desiredSetback = Math.min(10.0, crossHalfW + 3.0)
        const setback = Math.min(desiredSetback, Math.max(1.2, track.length - 3.3))
        const baked = track.virtual ? undefined : this.bakedStops.get(track.id)
        track.stopLineDist = baked !== undefined ? Math.min(track.length, baked) : Math.max(0, track.length - setback)
      } else if (this.junctions.has(track.to)) {
        track.signalControlled = false
        const setback = Math.min(4.8, Math.max(1.5, track.length - 3.2))
        const baked = track.virtual ? undefined : this.bakedStops.get(track.id)
        track.stopLineDist = baked !== undefined ? Math.min(track.length, baked) : Math.max(0, track.length - setback)
      } else {
        track.signalControlled = false
        track.stopLineDist = track.length
      }
    }
  }

  // Link upstream feeder tracks to short signalized approaches (<26m) so 12 m/s vehicles brake smoothly in advance.
  for (const list of this.exits.values()) {
    for (const sTrack of list) {
      if (!sTrack.signalControlled || sTrack.stopLineDist >= 26) continue
      for (const uTrack of this.entries.get(sTrack.from) ?? []) {
        if (uTrack.walk || uTrack.signalControlled || uTrack.isJunctionInternal) continue
        if (uTrack.dx * sTrack.dx + uTrack.dz * sTrack.dz > 0.8) {
          uTrack.downstreamSignalTrack = sTrack
        }
      }
    }
  }
}
export function buildPedestrianSignalIndex(this: Traffic, graph: Graph, nodes: Map<number, Node>) {
  if (!this.signal.size) return
  const sigLaneIds = new Set<number>()
  for (const sig of this.signal.values()) {
    for (const phase of sig.phases) for (const lid of phase.lanes) sigLaneIds.add(lid)
  }
  type SigLaneGeom = {dx: number; dz: number; ax: number; az: number; bx: number; bz: number}
  const laneGeom = new Map<number, SigLaneGeom>()
  for (const lane of graph.lanes) {
    if (!sigLaneIds.has(lane.id)) continue
    const a = nodes.get(lane.from),
      b = nodes.get(lane.to)
    if (!a || !b) continue
    const len = Math.hypot(b.x - a.x, b.z - a.z)
    if (len < 0.5) continue
    const dx = (b.x - a.x) / len,
      dz = (b.z - a.z) / len,
      off = lane.offset || 0
    laneGeom.set(lane.id, {dx, dz, ax: a.x - dz * off, az: a.z + dx * off, bx: b.x - dz * off, bz: b.z + dx * off})
  }
  type SigEntry = {node: number; x: number; z: number; phaseSegs: SigLaneGeom[][]}
  const sigGrid = new Map<number, SigEntry[]>()
  for (const sig of this.signal.values()) {
    if (!this.signalPlan.has(sig.node)) continue
    const sn = nodes.get(sig.node)
    if (!sn) continue
    const phaseDirs: [number, number][][] = []
    const phaseSegs: SigLaneGeom[][] = []
    for (const phase of sig.phases) {
      const dirs: [number, number][] = [],
        segs: SigLaneGeom[] = []
      for (const lid of phase.lanes) {
        const g = laneGeom.get(lid)
        if (!g) continue
        segs.push(g)
        if (!dirs.some(([vx, vz]) => Math.abs(vx * g.dx + vz * g.dz) > 0.995)) dirs.push([g.dx, g.dz])
      }
      phaseDirs.push(dirs)
      phaseSegs.push(segs)
    }
    this.signalPhaseDirs.set(sig.node, phaseDirs)
    const k = Math.floor(sn.x / 64) * 65536 + Math.floor(sn.z / 64)
    const bucket = sigGrid.get(k) ?? []
    bucket.push({node: sig.node, x: sn.x, z: sn.z, phaseSegs})
    sigGrid.set(k, bucket)
  }
  const MAX_RADIUS = 48,
    CLOSE_RADIUS = 32,
    CONFLICT_LANE_DIST_SQ = 16 ** 2
  for (const track of this.allTracks()) {
    if (!track.walk || !track.painted) continue
    const mx = (track.start.x + track.end.x) * 0.5,
      mz = (track.start.z + track.end.z) * 0.5
    const col = Math.floor(mx / 64),
      row = Math.floor(mz / 64)
    let bestNode = 0,
      bestMask = 0,
      bestDistSq = MAX_RADIUS * MAX_RADIUS
    let found = false
    for (let dc = -1; dc <= 1; dc++)
      for (let dr = -1; dr <= 1; dr++) {
        const bucket = sigGrid.get((col + dc) * 65536 + (row + dr))
        if (!bucket) continue
        for (const entry of bucket) {
          const dSq = (mx - entry.x) ** 2 + (mz - entry.z) ** 2
          if (dSq > bestDistSq) continue
          const mask = this.computePedConflictMask(entry.node, track.dx, track.dz)
          if (mask === null) continue
          if (dSq > CLOSE_RADIUS * CLOSE_RADIUS) {
            let nearConflict = false
            for (let p = 0; p < entry.phaseSegs.length && !nearConflict; p++) {
              if ((mask & (1 << p)) === 0) continue
              for (const seg of entry.phaseSegs[p]) {
                if (pointToSegmentDistSq(mx, mz, seg.ax, seg.az, seg.bx, seg.bz) <= CONFLICT_LANE_DIST_SQ) {
                  nearConflict = true
                  break
                }
              }
            }
            if (!nearConflict) continue
          }
          bestDistSq = dSq
          bestNode = entry.node
          bestMask = mask
          found = true
        }
      }
    if (found) track.pedSignal = {signalNode: bestNode, conflictMask: bestMask}
  }
}
export function isActorInJunction(this: Traffic, actor: Actor): boolean {
  const t = actor.track
  if (t.isJunctionInternal) return true
  if (actor.junctionCommitted !== undefined) return true
  if (t.signalControlled && actor.dist + actor.halfLength > t.stopLineDist + 0.25) return true
  if (this.junctions.has(t.from) && actor.dist < 6) return true
  return false
}
export function selectExitTrack(this: Traffic, actor: Actor, track: Track): Track | undefined {
  const exits = this.exits.get(track.to)
  const choices = this.exitChoices
  choices.length = 0
  let bestTier = 99
  if (exits && exits.length) {
    const street = track.street,
      isCar = actor.kind === 'car',
      dutyOnly = Boolean(this.dutyConfig.dutyOnly)
    for (let i = 0; i < exits.length; i++) {
      const next = exits[i]
      if (next.walk || next.to === track.from || next.inQuietZone) continue
      let tier: number
      if (isCar) {
        if (next.kind === 'nonmotor') continue
        tier = !street || next.street === street ? 0 : 1
      } else {
        if (dutyOnly ? next.kind !== 'nonmotor' : next.kind !== 'nonmotor' && next.kind !== 'motor') continue
        const same = !street || next.street === street
        if (next.kind === 'nonmotor' && !next.virtual) tier = same ? 0 : 1
        else if (next.kind === 'nonmotor') tier = same ? 2 : 3
        else tier = same ? 4 : 5
      }
      // Deprioritize cul-de-sac / boundary dead-end tracks whenever any connected exit exists
      const nextOuts = this.exits.get(next.to)
      let hasOnward = false
      if (nextOuts) {
        for (let k = 0; k < nextOuts.length; k++) {
          if (!nextOuts[k].walk && nextOuts[k].to !== next.from) {
            hasOnward = true
            break
          }
        }
      }
      if (!hasOnward) tier += 10
      if (tier > bestTier) continue
      if (!this.usable(next) || this.hasParkingHitInRange(next, -Infinity, 12)) continue
      if (tier < bestTier) {
        bestTier = tier
        choices.length = 0
      }
      choices.push(next)
    }
  }
  if (!choices.length) return undefined
  const straight = this.exitStraight
  straight.length = 0
  for (let i = 0; i < choices.length; i++) {
    const next = choices[i]
    if (next.dx * track.dx + next.dz * track.dz > 0.88) straight.push(next)
  }
  if (straight.length && this.random() < 0.85) {
    let best = straight[0],
      bestDiff = Math.abs(best.offset - track.offset)
    for (let i = 1; i < straight.length; i++) {
      const cand = straight[i],
        diff = Math.abs(cand.offset - track.offset)
      if (diff < bestDiff) {
        best = cand
        bestDiff = diff
      }
    }
    return best
  }
  return choices[Math.floor(this.random() * choices.length)]
}
export function inspectDownstreamCorridor(
  this: Traffic,
  actor: Actor,
  dTrack: Track,
  baseRem: number,
  dt: number,
  advance: number,
): number {
  const ax = dTrack.start.x - dTrack.dz * dTrack.offset
  const az = dTrack.start.z + dTrack.dx * dTrack.offset
  const midLen = Math.min(dTrack.length, Math.max(8, 34 - baseRem)) * 0.5
  const px = ax + dTrack.dx * midLen,
    pz = az + dTrack.dz * midLen
  const pc = Math.floor(px / 16),
    pr = Math.floor(pz / 16)
  for (let ec = pc - 1; ec <= pc + 1; ec++)
    for (let er = pr - 1; er <= pr + 1; er++) {
      const bin = this.obstacles.get(ec * 65536 + er)
      if (!bin) continue
      for (let i = 0; i < bin.length; i++) {
        const other = bin[i]
        if (
          other === actor ||
          !('kind' in other) ||
          other.kind === 'person' ||
          other.leaving ||
          other.knock ||
          other.track.to === actor.track.to ||
          Math.abs(other.y - actor.y) > 2.2
        )
          continue
        const oUx = other.wrongWay ? -other.track.dx : other.track.dx
        const oUz = other.wrongWay ? -other.track.dz : other.track.dz
        const alignD = oUx * dTrack.dx + oUz * dTrack.dz
        const rdx = other.x - ax,
          rdz = other.z - az
        const alongD = rdx * dTrack.dx + rdz * dTrack.dz
        if (alongD < -1.2 || alongD > dTrack.length + 2) continue
        const latD = Math.abs(rdz * dTrack.dx - rdx * dTrack.dz)
        const absCD = Math.abs(alignD),
          absSD = Math.sqrt(Math.max(0, 1 - absCD * absCD))
        const oHalfAlongD = other.halfLength * absCD + other.halfWidth * absSD
        const oHalfSideD = other.halfWidth * absCD + other.halfLength * absSD
        // Tight 5cm margin for opposite-direction traffic so 2.2m undivided streets never false-block, while still catching wrong-way scooters in our own lane!
        const latPadD = alignD < -0.5 ? 0.05 : 0.32
        if (latD > actor.halfWidth + oHalfSideD + latPadD) continue
        const arcAhead = baseRem + Math.max(0, alongD)
        const chordAhead = Math.hypot(other.x - actor.x, other.z - actor.z) + 0.35
        const totalAhead = Math.min(arcAhead, chordAhead)
        if (totalAhead <= 36) {
          const stopGap = actor.halfLength + oHalfAlongD + 1.35
          const margin = Math.max(0, totalAhead - stopGap)
          const leadSpd = alignD >= 0.3 ? Math.max(0, other.speed * alignD) : 0
          const lim = margin <= 0.08 ? 0 : Math.min(margin, Math.sqrt(leadSpd * leadSpd + 2 * 3.3 * margin) * dt)
          if (lim < advance) {
            advance = lim
            if (lim < 1e-6) actor.waitingFor = other
          }
        }
      }
    }
  return advance
}
export function findExitQueueBlocker(this: Traffic, actor: Actor, planned: Track | undefined): Actor | undefined {
  if (!planned) return undefined
  let receiving = planned
  let internalFirst: Track | undefined
  if (planned.isJunctionInternal) internalFirst = planned
  for (let hop = 0; hop < 2 && receiving.isJunctionInternal; hop++) {
    const outs = this.exits.get(receiving.to)
    if (!outs?.length) break
    let best: Track | undefined,
      bestDot = -2
    for (let i = 0; i < outs.length; i++) {
      const cand = outs[i]
      if (cand.walk || cand.to === receiving.from || cand.kind !== receiving.kind) continue
      const dot = cand.dx * receiving.dx + cand.dz * receiving.dz
      if (dot > bestDot) {
        bestDot = dot
        best = cand
      }
    }
    if (best && bestDot > 0.5) receiving = best
    else break
  }
  const slotLen = actor.halfLength * 2 + 2.6
  if (receiving.length < slotLen + 1.5) return undefined

  // Count vehicles already in transit inside the junction heading into `receiving` (prevents multi-car spillback into box!)
  let inTransit = 0
  if (internalFirst) {
    const ic = Math.floor(internalFirst.start.x / 16),
      ir = Math.floor(internalFirst.start.z / 16)
    for (let ec = ic - 1; ec <= ic + 1; ec++)
      for (let er = ir - 1; er <= ir + 1; er++) {
        const bin = this.obstacles.get(ec * 65536 + er)
        if (!bin) continue
        for (let i = 0; i < bin.length; i++) {
          const o = bin[i]
          if (o === actor || !('kind' in o) || o.kind === 'person' || o.leaving) continue
          if (o.track === internalFirst) inTransit++
        }
      }
  }

  const neededRoom = (inTransit + 1) * slotLen + 0.5
  const checkDist = Math.min(receiving.length * 0.5, neededRoom * 0.5)
  const rx = receiving.start.x + receiving.dx * checkDist - receiving.dz * receiving.offset
  const rz = receiving.start.z + receiving.dz * checkDist + receiving.dx * receiving.offset
  const rc = Math.floor(rx / 16),
    rr = Math.floor(rz / 16)
  for (let ec = rc - 1; ec <= rc + 1; ec++)
    for (let er = rr - 1; er <= rr + 1; er++) {
      const bin = this.obstacles.get(ec * 65536 + er)
      if (!bin) continue
      for (let i = 0; i < bin.length; i++) {
        const other = bin[i]
        if (other === actor || !('kind' in other) || other.kind === 'person' || other.leaving || other.speed > 0.35)
          continue
        const trulyHeld =
          other.waitingFor !== undefined ||
          other.waitingForBus === true ||
          (other.stoppedUntil !== undefined && other.stoppedUntil > this.time) ||
          (other.waitingSince !== undefined && this.time - other.waitingSince >= 0.4)
        if (!trulyHeld) continue
        if (other.track === receiving && other.dist - other.halfLength < neededRoom) {
          return other
        }
      }
    }
  return undefined
}
/** Preview up to two hops along `plannedExit` and merging approaches; returns the new `advance`. */
export function previewDownstream(
  this: Traffic,
  actor: Actor,
  track: Track,
  person: boolean,
  reverse: boolean,
  dt: number,
  advance: number,
) {
  if (!person && !reverse && advance > 0 && actor.plannedExit && track.length - actor.dist < 32) {
    const rem1 = track.length - actor.dist
    const hop1 = actor.plannedExit
    advance = this.inspectDownstreamCorridor(actor, hop1, rem1, dt, advance)
    if (rem1 + hop1.length < 32 && advance > 0) {
      const outs2 = this.exits.get(hop1.to)
      if (outs2) {
        let hop2: Track | undefined,
          bestDot = 0.75
        for (let k = 0; k < outs2.length; k++) {
          const c = outs2[k]
          if (c.walk || c.kind !== hop1.kind || c.to === hop1.from) continue
          const d = c.dx * hop1.dx + c.dz * hop1.dz
          if (d > bestDot) {
            bestDot = d
            hop2 = c
          }
        }
        if (hop2) advance = this.inspectDownstreamCorridor(actor, hop2, rem1 + hop1.length, dt, advance)
      }
    }

    if (rem1 < 22 && advance > 0) {
      const siblings = this.entries.get(track.to)
      if (siblings && siblings.length > 1) {
        const mc = Math.floor(track.end.x / 16),
          mr = Math.floor(track.end.z / 16)
        for (let ec = mc - 1; ec <= mc + 1; ec++)
          for (let er = mr - 1; er <= mr + 1; er++) {
            const bin = this.obstacles.get(ec * 65536 + er)
            if (!bin) continue
            for (let i = 0; i < bin.length; i++) {
              const other = bin[i]
              if (
                other === actor ||
                !('kind' in other) ||
                other.kind === 'person' ||
                other.leaving ||
                other.track === track
              )
                continue
              if (other.track.to !== track.to) continue
              if (
                other.plannedExit &&
                other.plannedExit !== hop1 &&
                Math.abs(other.plannedExit.offset - hop1.offset) > 2.0
              )
                continue
              const otherRem = other.track.length - other.dist
              if (
                otherRem < rem1 - 0.4 ||
                (Math.abs(otherRem - rem1) <= 0.4 && ensureActorId(other) < ensureActorId(actor))
              ) {
                const gap = Math.max(0, rem1 - actor.halfLength - 2.0)
                const vMerge = Math.max(0, other.speed * 0.5)
                const lim = gap <= 0.1 ? 0 : Math.min(gap, Math.sqrt(vMerge * vMerge + 2 * 3.3 * gap) * dt)
                if (lim < advance) {
                  advance = lim
                  if (lim < 1e-6) actor.waitingFor = other
                }
              }
            }
          }
      }
    }
  }
  return advance
}
/** Unsignalized junction queue, stop line and box clearance; returns the new `advance`. */
export function unsignalizedJunctionQueue(
  this: Traffic,
  actor: Actor,
  track: Track,
  person: boolean,
  reverse: boolean,
  dt: number,
  advance: number,
) {
  if (!person && !reverse && this.junctions.has(track.to) && track.length - actor.dist < 22) {
    const uStopLine = track.stopLineDist ?? Math.max(0, track.length - 1.0)
    const frontDistToStop = uStopLine - (actor.dist + actor.halfLength)
    if (frontDistToStop > -0.2 && frontDistToStop < 5.5) {
      const queue = this.queues.get(track.to) ?? []
      if (!queue.includes(actor)) {
        const follower = queue.findIndex(waiting => waiting.track === track && waiting.dist < actor.dist)
        if (follower < 0) queue.push(actor)
        else queue.splice(follower, 0, actor)
      }
      this.queues.set(track.to, queue)
      let occupied = this.occupiedJunctions.get(track.to)
      if (occupied === actor) {
        occupied = undefined
        for (let i = 0; i < this.actors.length; i++) {
          const other = this.actors[i]
          if (
            other !== actor &&
            other.kind !== 'person' &&
            !other.wrongWay &&
            other.track.from === track.to &&
            other.dist < 6
          ) {
            occupied = other
            break
          }
        }
      }
      const exitBlocker = this.findExitQueueBlocker(actor, actor.plannedExit)
      if (occupied || queue[0] !== actor || exitBlocker) {
        const gap = Math.max(0, frontDistToStop - 0.35)
        const limit = gap <= 0.06 ? 0 : Math.min(gap, Math.sqrt(2 * 3.4 * gap) * dt)
        if (limit < 1e-6) actor.waitingFor = exitBlocker ?? occupied ?? queue[0]
        advance = Math.min(advance, limit)
      }
    }
  }
  return advance
}
