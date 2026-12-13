// biome-ignore-all lint/complexity/useOptionalChain: moved verbatim from sim.ts (IDOK-1128)
// biome-ignore-all lint/style/noNonNullAssertion: moved verbatim from sim.ts (IDOK-1128)
// biome-ignore-all lint/suspicious/noAssignInExpressions: moved verbatim from sim.ts (IDOK-1128)
import {isInShizijieNoPedZone, isNearShizijiePrecinct, segmentHitsShizijieNoPedZone} from '../shizijie-zone.ts'
import {sampleSpatialHeat} from './city-flow-profile.ts'
import {bayBehind} from './narrow.ts'
import {
  MEDIAN_HALF_SPAN,
  MOTOR_CLEARANCE,
  ROAM_RETRY_S,
  WALK_EDGE_KEEP,
  WALK_MIN_LEN,
  WALK_MIN_ROAM,
  isSafeWalkSurface,
  isVergeSurface,
  pointToSegmentDistSq,
  trackHeight,
} from './sim-shared.ts'
import {type Actor, type Graph, type Lane, type Node, type Track, WALK_OFFSET} from './sim-types.ts'
import type {Traffic} from './sim.ts'
export function hitsMotorLane(this: Traffic, x: number, z: number, margin = MOTOR_CLEARANCE) {
  for (const m of this.nearMotors(x, z)) {
    const ex = x - m.ax,
      ez = z - m.az,
      along = ex * m.dx + ez * m.dz
    if (along < -margin || along > m.len + margin) continue
    if (Math.abs(ez * m.dx - ex * m.dz) < m.halfW + margin) return true
  }
  return false
}
export function hitsActiveMotorLane(this: Traffic, x: number, z: number, margin = 0.75) {
  for (const m of this.nearMotors(x, z)) {
    if (!m.active) continue
    const ex = x - m.ax,
      ez = z - m.az,
      along = ex * m.dx + ez * m.dz
    if (along < -margin || along > m.len + margin) continue
    if (Math.abs(ez * m.dx - ex * m.dz) < m.halfW + margin) return true
  }
  return false
}
export function isWalkGraphPointSafe(
  this: Traffic,
  x: number,
  z: number,
  ks: readonly number[] | undefined,
  requireExplicitWalkSurface = false,
): boolean {
  if (isInShizijieNoPedZone(x, z)) return false
  if (this.hitsMotorLane(x, z, 0.35)) return false
  if (!ks) return false
  if (ks.includes(0) || ks.includes(5) || isVergeSurface(ks)) return false
  // Landmark pedestrian precincts (Zhengyang / Dongxixiang) carve out GL04 street polygons (`ks.length === 0`),
  // whereas roadside/alley sidewalks must land strictly on baked walk paving (`kind=1` or `kind=6`).
  return requireExplicitWalkSurface ? isSafeWalkSurface(ks) : isSafeWalkSurface(ks) || ks.length === 0
}
/** Side clearances along normal (-dz, dx) (+pos) and (dz, -dx) (-neg) to nearby parallel motor lanes. */
export function sideClearances(this: Traffic, x: number, z: number, dx: number, dz: number) {
  let posD = Infinity,
    negD = Infinity
  for (const m of this.nearMotors(x, z)) {
    if (Math.abs(m.dx * dx + m.dz * dz) < 0.72) continue
    const ex = x - m.ax,
      ez = z - m.az,
      along = ex * m.dx + ez * m.dz
    if (along < -2 || along > m.len + 2) continue
    const signed = ex * dz - ez * dx // >0 means motor lane lies on +normal (-dz, dx) side
    const edgeDist = Math.abs(signed) - m.halfW
    if (signed > 0 && edgeDist < posD) posD = edgeDist
    if (signed < 0 && edgeDist < negD) negD = edgeDist
  }
  return {posD, negD, betweenMotors: posD < MEDIAN_HALF_SPAN && negD < MEDIAN_HALF_SPAN}
}
export function extractSafeSegments(
  this: Traffic,
  x1: number,
  z1: number,
  x2: number,
  z2: number,
  ok: (x: number, z: number) => boolean,
): [number, number, number, number][] {
  const len = Math.hypot(x2 - x1, z2 - z1)
  if (len < WALK_MIN_LEN) return []
  const steps = Math.max(4, Math.ceil(len / 0.5))
  const segs: [number, number, number, number][] = []
  let start = -1
  for (let i = 0; i <= steps; i++) {
    const t = i / steps,
      px = x1 + (x2 - x1) * t,
      pz = z1 + (z2 - z1) * t
    const pass = ok(px, pz)
    if (pass && start < 0) start = i
    if ((!pass || i === steps) && start >= 0) {
      const end = pass ? i : i - 1
      const t0 = start / steps,
        t1 = end / steps
      if ((t1 - t0) * len >= WALK_MIN_LEN) {
        segs.push([x1 + (x2 - x1) * t0, z1 + (z2 - z1) * t0, x1 + (x2 - x1) * t1, z1 + (z2 - z1) * t1])
      }
      start = -1
    }
  }
  return segs
}
export function computeWalkSafety(this: Traffic, track: Track) {
  const mx = (track.start.x + track.end.x) / 2,
    mz = (track.start.z + track.end.z) / 2
  const {posD, negD} = this.sideClearances(mx, mz, track.dx, track.dz)
  track.outwardSign = posD < negD ? -1 : 1
  let minPos = posD,
    minNeg = negD
  for (const t of [0.15, 0.5, 0.85]) {
    const px = track.start.x + track.dx * track.length * t,
      pz = track.start.z + track.dz * track.length * t
    const s = this.sideClearances(px, pz, track.dx, track.dz)
    if (s.posD < minPos) minPos = s.posD
    if (s.negD < minNeg) minNeg = s.negD
  }
  const maxShift = track.walkGraph ? (track.alleySynth ? 0.3 : track.cls === 'pedestrian' ? 0.65 : 0.4) : WALK_OFFSET
  let maxD = Number.isFinite(minPos) ? Math.min(maxShift, Math.max(0, minPos - WALK_EDGE_KEEP)) : maxShift
  let minD = Number.isFinite(minNeg) ? -Math.min(maxShift, Math.max(0, minNeg - WALK_EDGE_KEEP)) : -maxShift
  if (this.surfaceAt) {
    const nx = -track.dz,
      nz = track.dx
    const sampleOk = (shift: number) => {
      for (const t of [0.2, 0.5, 0.8]) {
        const px = track.start.x + track.dx * track.length * t + nx * shift,
          pz = track.start.z + track.dz * track.length * t + nz * shift
        if (isInShizijieNoPedZone(px, pz)) return false
        const ks = this.surfaceAt!(px, pz)
        if (track.walkGraph) {
          if (this.hitsMotorLane(px, pz, 0.45) || !this.isWalkGraphPointSafe(px, pz, ks, Boolean(track.alleySynth)))
            return false
        } else if (ks && !isSafeWalkSurface(ks)) return false
      }
      return true
    }
    if (maxD > 0 && !sampleOk(maxD)) maxD = sampleOk(maxD * 0.5) ? maxD * 0.5 : 0
    if (minD < 0 && !sampleOk(minD)) minD = sampleOk(minD * 0.5) ? minD * 0.5 : 0
  } else {
    const nx = -track.dz,
      nz = track.dx
    const shizijieOk = (shift: number) => {
      for (const t of [0.2, 0.5, 0.8]) {
        const px = track.start.x + track.dx * track.length * t + nx * shift,
          pz = track.start.z + track.dz * track.length * t + nz * shift
        if (isInShizijieNoPedZone(px, pz)) return false
        if (track.walkGraph && this.hitsMotorLane(px, pz, 0.45)) return false
      }
      return true
    }
    if (maxD > 0 && !shizijieOk(maxD)) maxD = shizijieOk(maxD * 0.5) ? maxD * 0.5 : 0
    if (minD < 0 && !shizijieOk(minD)) minD = shizijieOk(minD * 0.5) ? minD * 0.5 : 0
  }
  track.dodgeMin = minD
  track.dodgeMax = maxD
  const cls = (track.cls ?? '').replace(/_link$/, '')
  const nearestEdge = Math.min(posD, negD)
  track.tightEdge = nearestEdge < 1.2
  track.suspectVerge = (cls === 'trunk' || cls === 'primary') && nearestEdge < 2.6
}
export function registerTrackCells(this: Traffic, track: Track) {
  for (
    let col = Math.floor(Math.min(track.start.x, track.end.x) / 128);
    col <= Math.floor(Math.max(track.start.x, track.end.x) / 128);
    col++
  )
    for (
      let row = Math.floor(Math.min(track.start.z, track.end.z) / 128);
      row <= Math.floor(Math.max(track.start.z, track.end.z) / 128);
      row++
    ) {
      const key = `${col},${row}`,
        cell = this.cells.get(key) ?? []
      if (!cell.includes(track)) {
        cell.push(track)
        this.cells.set(key, cell)
      }
    }
}
export function updateTrackGeometry(this: Traffic, track: Track, x1: number, z1: number, x2: number, z2: number) {
  const len = Math.hypot(x2 - x1, z2 - z1)
  if (len < WALK_MIN_LEN) return false
  const updatePair = (t: Track, sx: number, sz: number, ex: number, ez: number) => {
    if (t.origStartX === undefined) {
      t.origStartX = t.start.x
      t.origStartZ = t.start.z
      t.origEndX = t.end.x
      t.origEndZ = t.end.z
    }
    t.corridor = undefined
    t.start = {...t.start, x: sx, z: sz}
    t.end = {...t.end, x: ex, z: ez}
    t.length = len
    t.dx = (ex - sx) / len
    t.dz = (ez - sz) / len
    t.yaw = Math.atan2(ex - sx, ez - sz)
    this.computeWalkSafety(t)
    this.registerTrackCells(t)
  }
  updatePair(track, x1, z1, x2, z2)
  if (track.pairTrack) updatePair(track.pairTrack, x2, z2, x1, z1)
  return true
}
export function resolveWalkSurface(this: Traffic, track: Track): boolean {
  if (!track.walk) return true
  if (track.surfaceState === 'ok') return true
  if (track.surfaceState === 'rejected') return false
  const lookup = this.surfaceAt
  if (!lookup) return true
  if (track.walkGraph && track.nextSurfaceCheckAt !== undefined && this.time < track.nextSurfaceCheckAt) return false
  if (track.walkGraph && this.inStep && this.walkGraphResolveBudget <= 0) return false
  const s0 = lookup(track.start.x, track.start.z)
  const sm = lookup((track.start.x + track.end.x) / 2, (track.start.z + track.end.z) / 2)
  const s1 = lookup(track.end.x, track.end.z)
  // Wait until surrounding GL04 street tiles have loaded before spawning pedestrians on this track,
  // preventing race conditions where a verge/road track spawns walkers before surface refinement runs.
  if (!s0 || !sm || !s1) {
    if (track.walkGraph) track.nextSurfaceCheckAt = this.time + 0.8
    return false
  }
  if (track.walkGraph && this.inStep) this.walkGraphResolveBudget--
  const mark = (state: 'ok' | 'rejected') => {
    const wasPending = track.surfaceState === 'pending'
    track.surfaceState = state
    if (track.pairTrack) track.pairTrack.surfaceState = state
    if (track.walkGraph && wasPending) {
      this.walkGraphPending = Math.max(0, this.walkGraphPending - 1)
      if (state === 'ok') this.walkGraphAccepted++
      else this.walkGraphRejected++
    }
    if (state === 'rejected') {
      for (const actor of this.actors)
        if (actor.track === track || actor.track === track.pairTrack) actor.leaving = true
    }
    return state === 'ok'
  }
  if (track.walkGraph) {
    const checkGroundSegment = (x1: number, z1: number, x2: number, z2: number) => {
      if (!this.sampleGround) return true
      const len = Math.hypot(x2 - x1, z2 - z1),
        steps = Math.max(3, Math.ceil(len / 2))
      let prevGroundY: number | undefined
      for (let i = 0; i <= steps; i++) {
        const t = i / steps
        const px = x1 + (x2 - x1) * t,
          pz = z1 + (z2 - z1) * t
        const refY = trackHeight(track, Math.min(track.length, track.length * t))
        const gy = this.sampleGround(px, pz, refY, false)
        if (gy !== undefined) {
          if (Math.abs(gy - refY) > 3.2) return false
          if (prevGroundY !== undefined && Math.abs(gy - prevGroundY) > 1.8) return false
          prevGroundY = gy
        }
      }
      return true
    }
    if (track.alleySynth) {
      // Scan outward on both sides of named tertiary/living_street carriageways to snap strictly onto baked kind=1/6 sidewalks.
      const wdx = track.dx,
        wdz = track.dz,
        nx = -wdz,
        nz = wdx
      const safeAlleyPt = (px: number, pz: number) => {
        if (isInShizijieNoPedZone(px, pz)) return false
        if (this.hitsMotorLane(px, pz, 0.45)) return false
        if (this.sideClearances(px, pz, wdx, wdz).betweenMotors) return false
        const ks = lookup(px, pz)
        return !!ks && isSafeWalkSurface(ks)
      }
      const safeAlleyWidth = (px: number, pz: number) =>
        safeAlleyPt(px, pz) &&
        safeAlleyPt(px + nx * 0.32, pz + nz * 0.32) &&
        safeAlleyPt(px - nx * 0.32, pz - nz * 0.32)
      const mx = (track.start.x + track.end.x) / 2,
        mz = (track.start.z + track.end.z) / 2
      let bestSeg: [number, number, number, number] | undefined,
        bestLen = 0
      outerShift: for (let shift = 3.5; shift <= 12.5; shift += 0.5) {
        for (const side of [1, -1] as const) {
          const sx = side * nx * shift,
            sz = side * nz * shift
          if (
            !safeAlleyWidth(mx + sx, mz + sz) &&
            !safeAlleyWidth(
              track.start.x + wdx * track.length * 0.25 + sx,
              track.start.z + wdz * track.length * 0.25 + sz,
            ) &&
            !safeAlleyWidth(
              track.start.x + wdx * track.length * 0.75 + sx,
              track.start.z + wdz * track.length * 0.75 + sz,
            )
          )
            continue
          const segs = this.extractSafeSegments(
            track.start.x + sx,
            track.start.z + sz,
            track.end.x + sx,
            track.end.z + sz,
            safeAlleyWidth,
          )
          for (const seg of segs) {
            const l = Math.hypot(seg[2] - seg[0], seg[3] - seg[1])
            if (
              l > bestLen &&
              l >= 4 &&
              !segmentHitsShizijieNoPedZone(seg[0], seg[1], seg[2], seg[3]) &&
              checkGroundSegment(seg[0], seg[1], seg[2], seg[3])
            ) {
              bestLen = l
              bestSeg = seg
            }
          }
          if (bestLen >= track.length * 0.75) break outerShift
        }
      }
      if (!bestSeg || !this.updateTrackGeometry(track, bestSeg[0], bestSeg[1], bestSeg[2], bestSeg[3]))
        return mark('rejected')
      if (this.parkingHits(track, false).length > 0) return mark('rejected')
      this.cellKey = ''
      return mark('ok')
    }
    if (segmentHitsShizijieNoPedZone(track.start.x, track.start.z, track.end.x, track.end.z)) return mark('rejected')
    const wdx = track.dx,
      wdz = track.dz
    const safeGraphPt = (px: number, pz: number) => {
      const ks = lookup(px, pz)
      return this.isWalkGraphPointSafe(px, pz, ks, false) && !this.sideClearances(px, pz, wdx, wdz).betweenMotors
    }
    const steps = Math.max(4, Math.ceil(track.length / 2))
    let fullSafe = true
    for (let i = 0; i <= steps; i++) {
      const t = i / steps
      const px = track.start.x + (track.end.x - track.start.x) * t
      const pz = track.start.z + (track.end.z - track.start.z) * t
      if (!safeGraphPt(px, pz)) {
        fullSafe = false
        break
      }
    }
    if (fullSafe && checkGroundSegment(track.start.x, track.start.z, track.end.x, track.end.z)) {
      this.computeWalkSafety(track)
      if (track.pairTrack) this.computeWalkSafety(track.pairTrack)
      return mark('ok')
    }
    // Trim ends that graze an intersecting kind=0 road (e.g. Zhengyang promenade meeting a cross street).
    const segs = this.extractSafeSegments(track.start.x, track.start.z, track.end.x, track.end.z, safeGraphPt)
    let bestSeg: [number, number, number, number] | undefined,
      bestLen = 0
    for (const seg of segs) {
      const l = Math.hypot(seg[2] - seg[0], seg[3] - seg[1])
      if (l > bestLen && l >= 3) {
        bestLen = l
        bestSeg = seg
      }
    }
    if (!bestSeg) return mark('rejected')
    // Inset any trimmed endpoint by 0.35m so walkers never touch the road-edge seam.
    const trimmedStart = Math.hypot(bestSeg[0] - track.start.x, bestSeg[1] - track.start.z) > 0.15
    const trimmedEnd = Math.hypot(bestSeg[2] - track.end.x, bestSeg[3] - track.end.z) > 0.15
    const inA = trimmedStart ? 0.35 : 0,
      inB = trimmedEnd ? 0.35 : 0
    if (bestLen - inA - inB < 2.5) return mark('rejected')
    const fx1 = bestSeg[0] + wdx * inA,
      fz1 = bestSeg[1] + wdz * inA
    const fx2 = bestSeg[2] - wdx * inB,
      fz2 = bestSeg[3] - wdz * inB
    if (segmentHitsShizijieNoPedZone(fx1, fz1, fx2, fz2) || !checkGroundSegment(fx1, fz1, fx2, fz2))
      return mark('rejected')
    if (!this.updateTrackGeometry(track, fx1, fz1, fx2, fz2)) return mark('rejected')
    this.cellKey = ''
    return mark('ok')
  }
  const checkAllSafe = (x1: number, z1: number, x2: number, z2: number) => {
    const len = Math.hypot(x2 - x1, z2 - z1),
      steps = Math.max(4, Math.ceil(len / 1))
    for (let i = 0; i <= steps; i++) {
      const t = i / steps,
        ks = lookup(x1 + (x2 - x1) * t, z1 + (z2 - z1) * t)
      if (!ks || !isSafeWalkSurface(ks)) return false
    }
    return true
  }
  if (
    !segmentHitsShizijieNoPedZone(track.start.x, track.start.z, track.end.x, track.end.z) &&
    checkAllSafe(track.start.x, track.start.z, track.end.x, track.end.z)
  ) {
    this.computeWalkSafety(track)
    if (track.pairTrack) this.computeWalkSafety(track.pairTrack)
    return mark('ok')
  }
  const wdx = track.dx,
    wdz = track.dz,
    nx = -wdz,
    nz = wdx
  const outSign = track.outwardSign ?? 1
  const safePt = (px: number, pz: number) => {
    if (isInShizijieNoPedZone(px, pz)) return false
    const ks = lookup(px, pz)
    return (
      !!ks &&
      isSafeWalkSurface(ks) &&
      !this.hitsMotorLane(px, pz, MOTOR_CLEARANCE) &&
      !this.sideClearances(px, pz, wdx, wdz).betweenMotors
    )
  }
  const safeWithWidth = (px: number, pz: number) =>
    safePt(px, pz) && safePt(px + nx * 0.32, pz + nz * 0.32) && safePt(px - nx * 0.32, pz - nz * 0.32)
  // Verge track (arterial kind=4 median/planting strip): push outward across cycleway onto real kind=1/6 outer sidewalk.
  let bestSeg: [number, number, number, number] | undefined,
    bestLen = 0
  if (isVergeSurface(sm) || isVergeSurface(s0) || isVergeSurface(s1)) {
    const mx = (track.start.x + track.end.x) / 2,
      mz = (track.start.z + track.end.z) / 2
    for (let shift = 2; shift <= 11.5; shift += 0.5) {
      const sx = outSign * nx * shift,
        sz = outSign * nz * shift
      // Fast probe midpoint & quarter points before full-length extraction.
      if (
        !safeWithWidth(mx + sx, mz + sz) &&
        !safeWithWidth(
          track.start.x + track.dx * track.length * 0.25 + sx,
          track.start.z + track.dz * track.length * 0.25 + sz,
        ) &&
        !safeWithWidth(
          track.start.x + track.dx * track.length * 0.75 + sx,
          track.start.z + track.dz * track.length * 0.75 + sz,
        )
      )
        continue
      const segs = this.extractSafeSegments(
        track.start.x + sx,
        track.start.z + sz,
        track.end.x + sx,
        track.end.z + sz,
        safeWithWidth,
      )
      for (const seg of segs) {
        const l = Math.hypot(seg[2] - seg[0], seg[3] - seg[1])
        if (l > bestLen) {
          bestLen = l
          bestSeg = seg
        }
      }
    }
  }
  if (!bestSeg) {
    const segs = this.extractSafeSegments(track.start.x, track.start.z, track.end.x, track.end.z, safePt)
    for (const seg of segs) {
      const l = Math.hypot(seg[2] - seg[0], seg[3] - seg[1])
      if (l > bestLen) {
        bestLen = l
        bestSeg = seg
      }
    }
  }
  if (
    !bestSeg ||
    segmentHitsShizijieNoPedZone(bestSeg[0], bestSeg[1], bestSeg[2], bestSeg[3]) ||
    !this.updateTrackGeometry(track, bestSeg[0], bestSeg[1], bestSeg[2], bestSeg[3])
  )
    return mark('rejected')
  for (const actor of this.actors) {
    if (actor.track === track || actor.track === track.pairTrack) {
      actor.dist = Math.min(actor.dist, Math.max(0, actor.track.length - 0.1))
      this.position(actor)
    }
  }
  this.cellKey = ''
  return mark('ok')
}
export function isPedestrianExcluded(this: Traffic, x: number, z: number, self?: Actor): boolean {
  if (!this.pedestrianExclusions.length) return false
  for (const zone of this.pedestrianExclusions) {
    const d2 = (x - zone.x) ** 2 + (z - zone.z) ** 2
    if (zone.innerRadius > 0 && d2 < zone.innerRadius * zone.innerRadius) return true
    if (
      zone.outerRadius &&
      zone.outerRadius > 0 &&
      zone.maxInOuter !== undefined &&
      d2 < zone.outerRadius * zone.outerRadius
    ) {
      let inOuter = 0
      const o2 = zone.outerRadius * zone.outerRadius
      for (const other of this.actors) {
        if (other === self || other.kind !== 'person' || other.leaving || other.pendingRecycle || other.down) continue
        if ((other.x - zone.x) ** 2 + (other.z - zone.z) ** 2 < o2) inOuter++
      }
      if (inOuter >= zone.maxInOuter) return true
    }
  }
  return false
}
/** A generator so `Traffic.sliced` can spread it over frames: one walk or alley per `next()`. */
export function* buildWalkGraphTracks(
  this: Traffic,
  walks: Graph['walks'],
  lanes: Graph['lanes'],
  nodes: Map<number, Node>,
  add: (lane: Lane, walk: boolean, virtual?: boolean, sourceLaneId?: number) => Track | undefined,
): Generator<void, void> {
  // Index existing roadside npcWalks for deduplication so arterial sidewalks are never double-populated.
  const existingWalks = new Map<string, Track[]>()
  let tick = 0
  for (const t of this.allTracks()) {
    if (++tick % 128 === 0) yield
    if (!t.walk || t.link || t.walkGraph) continue
    const mx = (t.start.x + t.end.x) * 0.5,
      mz = (t.start.z + t.end.z) * 0.5
    const key = `${Math.floor(mx / 32)},${Math.floor(mz / 32)}`
    const arr = existingWalks.get(key) ?? []
    arr.push(t)
    existingWalks.set(key, arr)
  }
  const nearExistingNpcWalk = (ax: number, az: number, bx: number, bz: number, dx: number, dz: number) => {
    const mx = (ax + bx) * 0.5,
      mz = (az + bz) * 0.5
    const cx = Math.floor(mx / 32),
      cz = Math.floor(mz / 32)
    for (let ex = cx - 1; ex <= cx + 1; ex++)
      for (let ez = cz - 1; ez <= cz + 1; ez++) {
        const bucket = existingWalks.get(`${ex},${ez}`)
        if (!bucket) continue
        for (const t of bucket) {
          if (Math.abs(t.dx * dx + t.dz * dz) < 0.7) continue
          if (pointToSegmentDistSq(mx, mz, t.start.x, t.start.z, t.end.x, t.end.z) < 4.5 ** 2) return true
        }
      }
    return false
  }
  const seenEdges = new Set<string>()
  for (let i = 0; i < walks.length; i++) {
    yield
    const entry = walks[i]
    if (!entry || entry.length < 2) continue
    const fromId = entry[0],
      toId = entry[1]
    if (fromId === toId) continue
    const rawOff = typeof entry[2] === 'number' && Number.isFinite(entry[2]) ? entry[2] : 0
    const offQ = Math.round((fromId < toId ? rawOff : -rawOff) * 10)
    const edgeKey = fromId < toId ? `${fromId}:${toId}:${offQ}` : `${toId}:${fromId}:${offQ}`
    if (seenEdges.has(edgeKey)) continue
    seenEdges.add(edgeKey)
    const start = nodes.get(fromId),
      end = nodes.get(toId)
    if (!start || !end) continue
    const len = Math.hypot(end.x - start.x, end.z - start.z)
    if (len < 2.5) continue
    const dx = (end.x - start.x) / len,
      dz = (end.z - start.z) / len
    const hasOffset = Math.abs(rawOff) >= 0.01
    let sx = hasOffset ? start.x - dz * rawOff : start.x
    let sz = hasOffset ? start.z + dx * rawOff : start.z
    let ex = hasOffset ? end.x - dz * rawOff : end.x
    let ez = hasOffset ? end.z + dx * rawOff : end.z
    let sy = start.y,
      ey = end.y
    // Strictly exclude any walk segment colliding with ANY motor/bus lane (all road classes), medians, or no-ped zones.
    const safeWalkGraphPt = (px: number, pz: number) =>
      !isInShizijieNoPedZone(px, pz) &&
      !this.hitsMotorLane(px, pz, MOTOR_CLEARANCE) &&
      !this.sideClearances(px, pz, dx, dz).betweenMotors
    const probeSteps = Math.max(4, Math.ceil(len / 2))
    let fullSafe = true
    for (let p = 0; p <= probeSteps; p++) {
      const t = p / probeSteps
      if (!safeWalkGraphPt(sx + (ex - sx) * t, sz + (ez - sz) * t)) {
        fullSafe = false
        break
      }
    }
    let trimmed = false,
      trimmedStart = false,
      trimmedEnd = false
    const prof = Array.isArray(entry[4]) && entry[4].length >= 4 ? entry[4] : undefined
    let trimmedHeights: number[] | undefined
    if (!fullSafe) {
      const segs = this.extractSafeSegments(sx, sz, ex, ez, safeWalkGraphPt)
      let bestSeg: [number, number, number, number] | undefined,
        bestLen = 0
      for (const seg of segs) {
        const l = Math.hypot(seg[2] - seg[0], seg[3] - seg[1])
        if (l > bestLen && l >= 3) {
          bestLen = l
          bestSeg = seg
        }
      }
      if (!bestSeg) continue
      trimmedStart = Math.hypot(bestSeg[0] - sx, bestSeg[1] - sz) > 0.15
      trimmedEnd = Math.hypot(bestSeg[2] - ex, bestSeg[3] - ez) > 0.15
      const inA = trimmedStart ? 0.35 : 0,
        inB = trimmedEnd ? 0.35 : 0
      if (bestLen - inA - inB < 2.5) continue
      const nsx = bestSeg[0] + dx * inA,
        nsz = bestSeg[1] + dz * inA
      const nex = bestSeg[2] - dx * inB,
        nez = bestSeg[3] - dz * inB
      const t0 = Math.max(0, Math.min(1, ((nsx - sx) * dx + (nsz - sz) * dz) / len))
      const t1 = Math.max(0, Math.min(1, ((nex - sx) * dx + (nez - sz) * dz) / len))
      const hAt = (f: number) => {
        if (!prof) return start.y + (end.y - start.y) * f
        if (f <= prof[0]) return prof[1]
        if (f >= prof[prof.length - 2]) return prof[prof.length - 1]
        let k = 0
        while (k + 4 < prof.length && prof[k + 2] <= f) k += 2
        const f0 = prof[k],
          f1 = prof[k + 2]
        return prof[k + 1] + (prof[k + 3] - prof[k + 1]) * ((f - f0) / (f1 - f0 || 1))
      }
      sy = hAt(t0)
      ey = hAt(t1)
      if (prof && t1 - t0 > 1e-6) {
        trimmedHeights = [0, sy]
        for (let k = 0; k < prof.length; k += 2) {
          if (prof[k] > t0 + 1e-6 && prof[k] < t1 - 1e-6) trimmedHeights.push((prof[k] - t0) / (t1 - t0), prof[k + 1])
        }
        trimmedHeights.push(1, ey)
      }
      sx = nsx
      sz = nsz
      ex = nex
      ez = nez
      trimmed = true
    }
    if (segmentHitsShizijieNoPedZone(sx, sz, ex, ez)) continue
    if (nearExistingNpcWalk(sx, sz, ex, ez, dx, dz)) continue
    const mx = (sx + ex) * 0.5,
      mz = (sz + ez) * 0.5
    const heat = sampleSpatialHeat(mx, mz)
    const isCorePed = heat.inPedestrianCore && Boolean(heat.dominantZoneId)
    const street = isCorePed ? `@walk:${heat.dominantZoneId}` : `@walk:${Math.floor(mx / 160)}_${Math.floor(mz / 160)}`
    const cls = isCorePed ? 'pedestrian' : 'tertiary'
    const rawId =
      typeof entry[3] === 'number' && Number.isFinite(entry[3])
        ? Math.abs(Math.trunc(entry[3]))
        : Math.abs(((fromId * 2654435761) ^ toId ^ (offQ * 40503)) & 0x1fffffff)
    const fwdId = -(rawId * 2 + 1000001)
    const revId = -(rawId * 2 + 1000002)
    let fNode = fromId,
      tNode = toId
    if (hasOffset || trimmedStart) {
      fNode = -(rawId * 2 + 5000001)
      nodes.set(fNode, {id: fNode, x: sx, z: sz, y: sy})
    }
    if (hasOffset || trimmedEnd) {
      tNode = -(rawId * 2 + 5000002)
      nodes.set(tNode, {id: tNode, x: ex, z: ez, y: ey})
    }
    const rawHeights = trimmed ? trimmedHeights : prof
    let revHeights: number[] | undefined
    if (rawHeights) {
      revHeights = new Array(rawHeights.length)
      for (let h = 0; h < rawHeights.length; h += 2) {
        const dst = rawHeights.length - 2 - h
        revHeights[dst] = 1 - rawHeights[h]
        revHeights[dst + 1] = rawHeights[h + 1]
      }
    }
    const fwd = add(
      {id: fwdId, from: fNode, to: tNode, offset: 0, cls, street, kind: 'nonmotor', speedKmh: 5, heights: rawHeights},
      true,
      false,
    )
    const rev = add(
      {id: revId, from: tNode, to: fNode, offset: 0, cls, street, kind: 'nonmotor', speedKmh: 5, heights: revHeights},
      true,
      false,
    )
    if (fwd && rev) {
      fwd.walkGraph = true
      rev.walkGraph = true
      fwd.pairTrack = rev
      rev.pairTrack = fwd
      this.computeWalkSafety(fwd)
      this.computeWalkSafety(rev)
      if (this.surfaceAt) {
        fwd.surfaceState = 'pending'
        rev.surfaceState = 'pending'
        this.walkGraphPending++
      } else {
        fwd.surfaceState = 'ok'
        rev.surfaceState = 'ok'
        this.walkGraphAccepted++
      }
    }
  }
  // Synthesize quiet alley outer-sidewalk tracks along named tertiary/living_street alleys (motor-free, 1-3 walkers/alley).
  // Pick one canonical lane per undirected edge by smallest global lane.id so synthetic IDs are 100% deterministic across cells.
  const alleyByEdge = new Map<string, Lane>()
  for (let i = 0; i < lanes.length; i++) {
    if (++tick % 128 === 0) yield
    const lane = lanes[i]
    if (lane.kind !== 'motor' || !lane.street || lane.street.startsWith('@')) continue
    const cls = (lane.cls ?? '').replace(/_link$/, '')
    if (cls !== 'tertiary' && cls !== 'living_street') continue
    const ek = lane.from < lane.to ? `${lane.from}:${lane.to}` : `${lane.to}:${lane.from}`
    const prev = alleyByEdge.get(ek)
    if (!prev || lane.id < prev.id) alleyByEdge.set(ek, lane)
  }
  for (const lane of alleyByEdge.values()) {
    yield
    const a = nodes.get(lane.from),
      b = nodes.get(lane.to)
    if (!a || !b) continue
    const len = Math.hypot(b.x - a.x, b.z - a.z)
    if (len < 6) continue
    const dx = (b.x - a.x) / len,
      dz = (b.z - a.z) / len
    let sx = a.x,
      sz = a.z,
      ex = b.x,
      ez = b.z
    if (!this.surfaceAt) {
      // Headless/unit-test fallback without surfaceAt: place outside all motor lanes + dodge clearance, or skip if blocked.
      const baseOff = (lane.offset || 0) + (lane.width ?? 3) * 0.5 + 0.85
      let placed = false
      for (const side of [1, -1] as const) {
        const off = side * baseOff
        const cx1 = a.x - dz * off,
          cz1 = a.z + dx * off,
          cx2 = b.x - dz * off,
          cz2 = b.z + dx * off
        if (segmentHitsShizijieNoPedZone(cx1, cz1, cx2, cz2)) continue
        let ok = true
        for (const t of [0, 0.25, 0.5, 0.75, 1]) {
          const px = cx1 + (cx2 - cx1) * t,
            pz = cz1 + (cz2 - cz1) * t
          if (this.hitsMotorLane(px, pz, 0.45) || this.sideClearances(px, pz, dx, dz).betweenMotors) {
            ok = false
            break
          }
        }
        if (ok && !nearExistingNpcWalk(cx1, cz1, cx2, cz2, dx, dz)) {
          sx = cx1
          sz = cz1
          ex = cx2
          ez = cz2
          placed = true
          break
        }
      }
      if (!placed) continue
    } else {
      if (segmentHitsShizijieNoPedZone(sx, sz, ex, ez)) continue
      if (nearExistingNpcWalk(sx, sz, ex, ez, dx, dz)) continue
    }
    const rawId = Math.abs(Math.trunc(lane.id))
    const fNode = -(rawId * 2 + 4000001),
      tNode = -(rawId * 2 + 4000002)
    nodes.set(fNode, {id: fNode, x: sx, z: sz, y: a.y})
    nodes.set(tNode, {id: tNode, x: ex, z: ez, y: b.y})
    const street = `@walk:alley:${lane.street}`
    const rawAlleyH = Array.isArray(lane.heights) && lane.heights.length >= 4 ? lane.heights : undefined
    let revAlleyH: number[] | undefined
    if (rawAlleyH) {
      revAlleyH = new Array(rawAlleyH.length)
      for (let h = 0; h < rawAlleyH.length; h += 2) {
        const dst = rawAlleyH.length - 2 - h
        revAlleyH[dst] = 1 - rawAlleyH[h]
        revAlleyH[dst + 1] = rawAlleyH[h + 1]
      }
    }
    const fwd = add(
      {
        id: -(rawId * 2 + 3000001),
        from: fNode,
        to: tNode,
        offset: 0,
        cls: 'tertiary',
        street,
        kind: 'nonmotor',
        speedKmh: 5,
        heights: rawAlleyH,
      },
      true,
      false,
    )
    const rev = add(
      {
        id: -(rawId * 2 + 3000002),
        from: tNode,
        to: fNode,
        offset: 0,
        cls: 'tertiary',
        street,
        kind: 'nonmotor',
        speedKmh: 5,
        heights: revAlleyH,
      },
      true,
      false,
    )
    if (fwd && rev) {
      fwd.walkGraph = true
      rev.walkGraph = true
      fwd.alleySynth = true
      rev.alleySynth = true
      fwd.pairTrack = rev
      rev.pairTrack = fwd
      this.computeWalkSafety(fwd)
      this.computeWalkSafety(rev)
      if (this.surfaceAt) {
        fwd.surfaceState = 'pending'
        rev.surfaceState = 'pending'
        this.walkGraphPending++
      } else {
        fwd.surfaceState = 'ok'
        rev.surfaceState = 'ok'
        this.walkGraphAccepted++
      }
    }
  }
}
export function onwardWalkGraph(this: Traffic, track: Track): {track: Track; dist: number} | undefined {
  const exits = this.exits.get(track.to)
  if (exits && exits.length) {
    const choices: Track[] = []
    const straight: Track[] = []
    for (let i = 0; i < exits.length; i++) {
      const next = exits[i]
      if (!next.walk || !next.walkGraph || next === track || next === track.pairTrack || next.to === track.from)
        continue
      if (!this.usable(next)) continue
      if (Math.hypot(next.start.x - track.end.x, next.start.z - track.end.z) > 1.2) continue
      if (segmentHitsShizijieNoPedZone(next.start.x, next.start.z, next.end.x, next.end.z)) continue
      choices.push(next)
      if (next.dx * track.dx + next.dz * track.dz > 0.55) straight.push(next)
    }
    if (choices.length) {
      const pool = straight.length && this.random() < 0.65 ? straight : choices
      return {track: pool[Math.floor(this.random() * pool.length)], dist: 0}
    }
  }
  if (track.alleySynth && track.street) {
    const col = Math.floor(track.end.x / 128),
      row = Math.floor(track.end.z / 128)
    let best: Track | undefined,
      bestD = 2.2
    for (let dc = -1; dc <= 1; dc++)
      for (let dr = -1; dr <= 1; dr++) {
        for (const next of this.cells.get(`${col + dc},${row + dr}`) ?? []) {
          if (!next.alleySynth || next.street !== track.street || next === track || next === track.pairTrack) continue
          if (next.dx * track.dx + next.dz * track.dz <= 0.5) continue
          const d = Math.hypot(next.start.x - track.end.x, next.start.z - track.end.z)
          if (
            d < bestD &&
            this.usable(next) &&
            !segmentHitsShizijieNoPedZone(next.start.x, next.start.z, next.end.x, next.end.z)
          ) {
            bestD = d
            best = next
          }
        }
      }
    if (best) return {track: best, dist: 0}
  }
  return undefined
}
// Each measured walk track learns the track that leads into it (the one onwardWalk would continue from)
// and how far back on it the nearest >=0.85 m station is, so a walker can back out of a pinch across the joint.
export function* linkCorridors(this: Traffic): Generator<void, void> {
  const tolerance = 0.45
  let tick = 0
  for (const track of this.allTracks()) {
    if (++tick % 32 === 0) yield
    const corridor = track.corridor
    if (!corridor) continue
    corridor.pair = track.pairTrack?.corridor
    const {x, z} = track.start
    for (let col = Math.floor((x - tolerance) / 128); col <= Math.floor((x + tolerance) / 128); col++)
      for (let row = Math.floor((z - tolerance) / 128); row <= Math.floor((z + tolerance) / 128); row++) {
        for (const prev of this.cells.get(`${col},${row}`) ?? []) {
          if (
            !prev.walk ||
            !prev.corridor ||
            prev.link ||
            prev === track ||
            prev === track.pairTrack ||
            prev.street !== track.street ||
            prev.dx * track.dx + prev.dz * track.dz < 0.7
          )
            continue
          const joint = Math.hypot(prev.end.x - x, prev.end.z - z)
          if (joint > tolerance || Math.abs(trackHeight(prev, prev.length) - trackHeight(track, 0)) > tolerance)
            continue
          const back = bayBehind(prev.corridor, prev.length),
            gap = back + joint
          if (gap <= 8 && gap < (corridor.behind?.gap ?? Infinity))
            corridor.behind = {track: prev, target: prev.length - back, gap}
        }
      }
  }
}
export function onwardWalk(this: Traffic, track: Track) {
  if (track.nextLink && this.usable(track.nextLink)) return {track: track.nextLink, dist: 0}
  const {x, z} = track.end,
    tolerance = 0.45
  let best: {track: Track; dist: number; remaining: number} | undefined
  for (let col = Math.floor((x - tolerance) / 128); col <= Math.floor((x + tolerance) / 128); col++) {
    for (let row = Math.floor((z - tolerance) / 128); row <= Math.floor((z + tolerance) / 128); row++) {
      for (const next of this.cells.get(`${col},${row}`) ?? []) {
        if (!next.walk || next === track || next === track.pairTrack) continue
        if (next.link || track.link) {
          if (next.link === track.link || Math.hypot(x - next.start.x, z - next.start.z) > tolerance) continue
        } else if (next.street !== track.street || next.dx * track.dx + next.dz * track.dz < 0.7) continue
        if (!this.usable(next)) continue
        const dist = Math.max(0, Math.min(next.length, (x - next.start.x) * next.dx + (z - next.start.z) * next.dz))
        const remaining = next.length - dist
        if (remaining < (next.link ? 0.5 : WALK_MIN_LEN) || (best && remaining <= best.remaining)) continue
        const nxPt = next.start.x + dist * next.dx,
          nzPt = next.start.z + dist * next.dz
        if (Math.hypot(nxPt - x, nzPt - z) > tolerance) continue
        if (
          segmentHitsShizijieNoPedZone(next.start.x, next.start.z, next.end.x, next.end.z) ||
          segmentHitsShizijieNoPedZone(x, z, nxPt, nzPt)
        )
          continue
        if (Math.abs(trackHeight(next, dist) - trackHeight(track, track.length)) > tolerance) continue
        best = {track: next, dist, remaining}
      }
    }
  }
  return best
}
/** Whether a walker on this track can go WALK_MIN_ROAM metres, onward and back together, before running out of pavement. */
export function roams(this: Traffic, track: Track): boolean {
  if (track.length >= WALK_MIN_ROAM) return true
  // A yes is final. A no may only mean the neighbouring tile is not in yet, so ask again later.
  if (track.roams || (track.roamCheckedAt !== undefined && this.time - track.roamCheckedAt < ROAM_RETRY_S))
    return Boolean(track.roams)
  let metres = track.length
  const seen = new Set<Track>([track])
  for (const from of [track, track.pairTrack]) {
    let at: Track | undefined = from
    while (at && metres < WALK_MIN_ROAM) {
      const next: {track: Track; dist: number} | undefined = this.onwardWalk(at)
      if (!next || seen.has(next.track) || (next.track.pairTrack && seen.has(next.track.pairTrack))) break
      seen.add(next.track)
      metres += next.track.length - next.dist
      at = next.track
    }
  }
  track.roamCheckedAt = this.time
  return (track.roams = metres >= WALK_MIN_ROAM)
}
export function shizijieTurnOrReverse(this: Traffic, track: Track) {
  const {x, z} = track.end
  if (!isNearShizijiePrecinct(x, z, 12)) return undefined
  const tolerance = 4.5
  let best: {track: Track; dist: number; gap: number} | undefined
  for (let col = Math.floor((x - tolerance) / 128); col <= Math.floor((x + tolerance) / 128); col++) {
    for (let row = Math.floor((z - tolerance) / 128); row <= Math.floor((z + tolerance) / 128); row++) {
      for (const next of this.cells.get(`${col},${row}`) ?? []) {
        if (!next.walk || next === track || next === track.pairTrack || next.dx * track.dx + next.dz * track.dz < -0.75)
          continue
        if (!this.usable(next)) continue
        const dist = Math.max(0, Math.min(next.length, (x - next.start.x) * next.dx + (z - next.start.z) * next.dz))
        if (next.length - dist < WALK_MIN_LEN) continue
        const nxPt = next.start.x + dist * next.dx,
          nzPt = next.start.z + dist * next.dz
        const gap = Math.hypot(nxPt - x, nzPt - z)
        if (gap > tolerance || (best && gap >= best.gap)) continue
        if (
          segmentHitsShizijieNoPedZone(next.start.x, next.start.z, next.end.x, next.end.z) ||
          segmentHitsShizijieNoPedZone(x, z, nxPt, nzPt)
        )
          continue
        if (gap > 0.5 && this.surfaceAt) {
          const midKs = this.surfaceAt((x + nxPt) * 0.5, (z + nzPt) * 0.5)
          if (midKs && !isSafeWalkSurface(midKs)) continue
        }
        if (Math.abs(trackHeight(next, dist) - trackHeight(track, track.length)) > 0.6) continue
        best = {track: next, dist, gap}
      }
    }
  }
  if (best) return best
  const rev = track.pairTrack
  if (rev && this.usable(rev) && !segmentHitsShizijieNoPedZone(rev.start.x, rev.start.z, rev.end.x, rev.end.z)) {
    return {track: rev, dist: 0}
  }
  return undefined
}
