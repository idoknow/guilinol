import { bakeAxleTrack } from '../../../lib/traffic-core/axles.mjs'
import type { Solid } from '../traffic/contact.ts'
import { BUS_FRONT_AXLE_Z, BUS_REAR_AXLE_Z, type BakedBusRoute, type BakedBusStop } from './types.ts'

const BUS_WHEELBASE_M = BUS_FRONT_AXLE_Z - BUS_REAR_AXLE_Z
/** Axle-track bake block length and sample step (m); each block starts from a 30 m lead-in. */
const AXLE_BLOCK_M = 64
const AXLE_STEP_M = 0.5
/** Arc-length bucket (m) of the stop index `bayOffsetAt` reads. */
const BAY_BUCKET_M = 64
/** A bay weighs in from 34 m before its stop to 28 m after it (`bayOffsetAt`); the index lists it 1 m wider each way. */
const BAY_BEFORE_M = 35
const BAY_AFTER_M = 29

/** IDOK-780: a sideways swerve off the route line (m, positive = right); see detour.ts. */
export interface BusDetour {
  /** Arc length where the swerve starts; before it the offset is `from`. */
  s0: number
  ramp: number
  hold: number
  out: number
  from: number
  shift: number
  /** Standing vehicles the whole path was checked against; the braking probe ignores them, the step guard does not. */
  cleared: readonly Solid[]
}

export interface PolylineSample {
  x: number
  y: number
  z: number
  ux: number
  uz: number
  yaw: number
  /** Signed curvature / turn sharpness in rad/m (positive = turning left, negative = turning right). */
  curvature: number
  /** Applied lateral bay pull-in offset (m, >= 0 towards right kerb). */
  bayOffset: number
}

export function createPolylineSample(): PolylineSample {
  return { x: 0, y: 0, z: 0, ux: 0, uz: 1, yaw: 0, curvature: 0, bayOffset: 0 }
}

/** Smooth cubic Hermite bell curve [0..1] for bay pull-in transition. */
function smoothstep01(t: number): number {
  const c = t <= 0 ? 0 : t >= 1 ? 1 : t
  return c * c * (3 - 2 * c)
}

/** Sideways offset of `detour` at arc length `s`; 0 without one. */
export function detourOffsetAt(polyline: BusRoutePolyline, detour: BusDetour | undefined, s: number): number {
  if (!detour) return 0
  const rel = polyline.signedDist(detour.s0, s)
  if (rel <= 0) return detour.from
  if (rel < detour.ramp) return detour.from + (detour.shift - detour.from) * smoothstep01(rel / detour.ramp)
  const back = rel - detour.ramp - detour.hold
  return back <= 0 ? detour.shift : detour.shift * (1 - smoothstep01(back / detour.out))
}

/**
 * Pure TypeScript, zero-allocation closed-loop route polyline sampler.
 * Supports smooth heading lookahead (eliminates sharp vertex snaps on 10.5m bus chassis),
 * smooth curbside bay pull-in around bus stops, and cyclic arc-length arithmetic.
 */
export class BusRoutePolyline {
  readonly route: BakedBusRoute
  readonly totalLength: number
  readonly count: number
  private readonly xs: Float64Array
  private readonly ys: Float64Array
  private readonly zs: Float64Array
  private readonly arcS: Float64Array
  private readonly segLen: Float64Array
  private readonly segUx: Float64Array
  private readonly segUz: Float64Array

  constructor(route: BakedBusRoute) {
    this.route = route
    const pts = route.points
    const n = Math.floor(pts.length / 3)
    if (n < 3) throw new Error(`BusRoutePolyline(${route.id}): requires >= 3 points`)
    this.count = n
    this.xs = new Float64Array(n)
    this.ys = new Float64Array(n)
    this.zs = new Float64Array(n)
    this.arcS = new Float64Array(n)
    this.segLen = new Float64Array(n)
    this.segUx = new Float64Array(n)
    this.segUz = new Float64Array(n)

    for (let i = 0; i < n; i++) {
      this.xs[i] = pts[i * 3]
      this.ys[i] = pts[i * 3 + 1]
      this.zs[i] = pts[i * 3 + 2]
    }

    let accum = 0
    for (let i = 0; i < n; i++) {
      this.arcS[i] = accum
      const next = (i + 1) % n
      const dx = this.xs[next] - this.xs[i]
      const dz = this.zs[next] - this.zs[i]
      const d = Math.hypot(dx, dz)
      this.segLen[i] = d
      if (d > 1e-6) {
        this.segUx[i] = dx / d
        this.segUz[i] = dz / d
      } else {
        this.segUx[i] = i > 0 ? this.segUx[i - 1] : 0
        this.segUz[i] = i > 0 ? this.segUz[i - 1] : 1
      }
      accum += d
    }
    this.totalLength = accum
  }

  /** Wrap any distance `s` into `[0, totalLength)`. */
  wrap(s: number): number {
    const L = this.totalLength
    const m = s % L
    return m < 0 ? m + L : m
  }

  /** Signed forward distance from `fromS` to `toS` in `[0, totalLength)`. */
  forwardDist(fromS: number, toS: number): number {
    return this.wrap(toS - fromS)
  }

  /** Shortest signed cyclic difference `toS - fromS` in `[-totalLength/2, totalLength/2]`. */
  signedDist(fromS: number, toS: number): number {
    const L = this.totalLength
    let d = this.wrap(toS - fromS)
    if (d > L * 0.5) d -= L
    return d
  }

  /** Binary search segment index containing wrapped distance `s`. */
  private segmentAt(s: number): number {
    let lo = 0
    let hi = this.count - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (this.arcS[mid] <= s) lo = mid
      else hi = mid - 1
    }
    return lo
  }

  /** Sample raw centreline point without bay offset (internal helper, zero allocation). */
  private sampleRaw(sWrapped: number, outPos: { x: number; y: number; z: number }): number {
    const idx = this.segmentAt(sWrapped)
    const next = (idx + 1) % this.count
    const len = this.segLen[idx]
    const u = len > 1e-5 ? Math.max(0, Math.min(1, (sWrapped - this.arcS[idx]) / len)) : 0
    outPos.x = this.xs[idx] + (this.xs[next] - this.xs[idx]) * u
    outPos.y = this.ys[idx] + (this.ys[next] - this.ys[idx]) * u
    outPos.z = this.zs[idx] + (this.zs[next] - this.zs[idx]) * u
    return idx
  }

  /** Per `BAY_BUCKET_M` of arc length (`start[k]..start[k + 1]` in `stops`), the bay stops reaching into it; built on first use. */
  private bays: { start: Uint32Array; stops: Uint16Array } | undefined

  private indexBays(): { start: Uint32Array; stops: Uint16Array } {
    const L = this.totalLength
    const count = Math.max(1, Math.ceil(L / BAY_BUCKET_M))
    const lists: number[][] = Array.from({ length: count }, () => [])
    const add = (stop: number, from: number, to: number) => {
      for (let k = Math.floor(from / BAY_BUCKET_M); k <= Math.min(count - 1, Math.floor(to / BAY_BUCKET_M)); k++) lists[k].push(stop)
    }
    // On a short loop the signed distance folds within a bay's reach: every bucket lists every bay (the plain scan).
    const short = L < 2 * (BAY_BEFORE_M + BAY_AFTER_M + BAY_BUCKET_M)
    const stops = this.route.stops
    for (let i = 0; i < stops.length; i++) {
      if (stops[i].bayOffset <= 0.01) continue
      const s0 = this.wrap(stops[i].s)
      const from = s0 - BAY_BEFORE_M
      const to = s0 + BAY_AFTER_M
      if (short) add(i, 0, L)
      else if (from < 0) {
        add(i, from + L, L)
        add(i, 0, to)
      } else if (to >= L) {
        add(i, from, L)
        add(i, 0, to - L)
      } else add(i, from, to)
    }
    const start = new Uint32Array(count + 1)
    for (let k = 0; k < count; k++) start[k + 1] = start[k] + lists[k].length
    return { start, stops: Uint16Array.from(lists.flat()) }
  }

  /** Smooth curbside bay offset near any stop along the route (pulls in over 28m, pulls out over 24m). */
  bayOffsetAt(sWrapped: number): number {
    let maxBay = 0
    const stops = this.route.stops
    // Only the stops whose bay reaches this stretch: the rest add nothing.
    if (!this.bays) this.bays = this.indexBays()
    const bays = this.bays
    const k = Math.min(bays.start.length - 2, Math.floor(this.wrap(sWrapped) / BAY_BUCKET_M))
    for (let j = bays.start[k]; j < bays.start[k + 1]; j++) {
      const st = stops[bays.stops[j]]
      const rel = this.signedDist(st.s, sWrapped)
      // Approach: [-34, -4] ramps 0 -> 1; dwell plateau [-4, +4] = 1; departure [+4, +28] ramps 1 -> 0.
      if (rel >= -34 && rel <= 28) {
        let w = 1
        if (rel < -4) w = smoothstep01((rel + 34) / 30)
        else if (rel > 4) w = 1 - smoothstep01((rel - 4) / 24)
        const off = st.bayOffset * w
        if (off > maxBay) maxBay = off
      }
    }
    return maxBay
  }

  private readonly _rear = { x: 0, y: 0, z: 0 }
  private readonly _front = { x: 0, y: 0, z: 0 }
  private readonly _mid = { x: 0, y: 0, z: 0 }
  private readonly _ahead = { x: 0, y: 0, z: 0 }

  private readonly _before = { x: 0, y: 0, z: 0 }
  private readonly _after = { x: 0, y: 0, z: 0 }

  /** Moves `pos` (the raw point at `s`) aside by the detour; the direction is averaged over 12 m so a kink in the line is no jump. */
  private swerve(s: number, detour: BusDetour, pos: { x: number; z: number }): void {
    const offset = detourOffsetAt(this, detour, s)
    if (offset === 0) return
    this.sampleRaw(this.wrap(s - 6), this._before)
    this.sampleRaw(this.wrap(s + 6), this._after)
    const dx = this._after.x - this._before.x
    const dz = this._after.z - this._before.z
    const d = Math.hypot(dx, dz) || 1
    pos.x -= (dz / d) * offset
    pos.z += (dx / d) * offset
  }

  /**
   * Sample bus chassis pose at arc length `s` (zero allocations).
   * Uses an axle-span chord (halfWheelbase = 2.8m) so the 10.5m body tracks curves naturally
   * like real front+rear axles instead of snapping instantaneously at polyline vertices.
   */
  sample(s: number, out: PolylineSample, detour?: BusDetour): PolylineSample {
    const sw = this.wrap(s)
    const halfBase = 2.8

    const rearS = this.wrap(sw - halfBase)
    const frontS = this.wrap(sw + halfBase)
    const aheadS = this.wrap(sw + 11.0)

    const midIdx = this.sampleRaw(sw, this._mid)
    const rearIdx = this.sampleRaw(rearS, this._rear)
    const frontIdx = this.sampleRaw(frontS, this._front)
    this.sampleRaw(aheadS, this._ahead)

    if (detour) {
      this.swerve(sw, detour, this._mid)
      this.swerve(rearS, detour, this._rear)
      this.swerve(frontS, detour, this._front)
      this.swerve(aheadS, detour, this._ahead)
    }

    // Apply bay offset to both rear and front axle samples so bus stays parallel to kerb at stop!
    const bayMid = this.bayOffsetAt(sw)
    const bayRear = this.bayOffsetAt(rearS)
    const bayFront = this.bayOffsetAt(frontS)

    const rxR = -this.segUz[rearIdx]
    const rzR = this.segUx[rearIdx]
    const rxF = -this.segUz[frontIdx]
    const rzF = this.segUx[frontIdx]
    const rxM = -this.segUz[midIdx]
    const rzM = this.segUx[midIdx]

    const fx = this._front.x + rxF * bayFront
    const fz = this._front.z + rzF * bayFront
    const bx = this._rear.x + rxR * bayRear
    const bz = this._rear.z + rzR * bayRear

    let dx = fx - bx
    let dz = fz - bz
    let d = Math.hypot(dx, dz)
    if (d < 1e-4) {
      dx = this.segUx[midIdx]
      dz = this.segUz[midIdx]
      d = 1
    }
    const ux = dx / d
    const uz = dz / d

    // Blend centre between mid-point and axle midpoint for natural inner-wheel tracking.
    const midX = this._mid.x + rxM * bayMid
    const midZ = this._mid.z + rzM * bayMid
    out.x = midX * 0.65 + (fx + bx) * 0.175
    out.z = midZ * 0.65 + (fz + bz) * 0.175
    out.y = this._mid.y * 0.5 + (this._rear.y + this._front.y) * 0.25
    out.ux = ux
    out.uz = uz
    out.yaw = Math.atan2(ux, uz)
    out.bayOffset = bayMid

    // Signed lookahead curvature for corner speed moderation & front wheel steering visual.
    const adx = this._ahead.x - midX
    const adz = this._ahead.z - midZ
    const ad = Math.hypot(adx, adz)
    if (ad > 1.0) {
      const aux = adx / ad
      const auz = adz / ad
      // Cross product in XZ: ux*auz - uz*aux > 0 means turning right in (+X east, +Z south)
      const sinA = ux * auz - uz * aux
      const cosA = ux * aux + uz * auz
      const angle = Math.atan2(sinA, cosA)
      out.curvature = angle / ad
    } else {
      out.curvature = 0
    }

    return out
  }

  /** Axle track along the route (lib/traffic-core/axles.mjs), baked on demand in blocks: [fx, fz, rx, rz] per 0.5 m. */
  private readonly axleBlocks = new Map<number, Float32Array>()
  private readonly _axle = { x: 0, y: 0, z: 0 }
  private readonly axleLine = (arc: number, o: { x: number; z: number }): void => {
    const sw = this.wrap(arc)
    const idx = this.sampleRaw(sw, this._axle)
    const bay = this.bayOffsetAt(sw)
    o.x = this._axle.x - this.segUz[idx] * bay
    o.z = this._axle.z + this.segUx[idx] * bay
  }

  private axleBlock(k: number): Float32Array {
    let block = this.axleBlocks.get(k)
    if (!block) {
      if (this.axleBlocks.size >= 256) this.axleBlocks.clear()
      block = bakeAxleTrack(this.axleLine, k * AXLE_BLOCK_M, AXLE_BLOCK_M / AXLE_STEP_M + 1, {
        wheelbase: BUS_WHEELBASE_M,
        follow: 1,
        step: AXLE_STEP_M,
      })
      this.axleBlocks.set(k, block)
    }
    return block
  }

  /**
   * Bus body pose at arc length `s` (body centre) with the vehicle core's bicycle model: the rear axle
   * tracks the route line (bus bays included) and the front axle swings wide on corners, so the tail
   * stays off the inner kerb. Same model as the server's core buses; a pure function of `s` (and the
   * detour). y, curvature and bayOffset come from `sample`.
   */
  samplePose(s: number, out: PolylineSample, detour?: BusDetour): PolylineSample {
    this.sample(s, out, detour)
    const sf = this.wrap(s + BUS_FRONT_AXLE_Z)
    const k = Math.floor(sf / AXLE_BLOCK_M)
    const track = this.axleBlock(k)
    const u = (sf - k * AXLE_BLOCK_M) / AXLE_STEP_M
    const i0 = Math.min(Math.floor(u), track.length / 4 - 2)
    const i1 = i0 + 1
    const t = u - i0
    const f = this._front
    const r = this._rear
    f.x = track[i0 * 4] + (track[i1 * 4] - track[i0 * 4]) * t
    f.z = track[i0 * 4 + 1] + (track[i1 * 4 + 1] - track[i0 * 4 + 1]) * t
    r.x = track[i0 * 4 + 2] + (track[i1 * 4 + 2] - track[i0 * 4 + 2]) * t
    r.z = track[i0 * 4 + 3] + (track[i1 * 4 + 3] - track[i0 * 4 + 3]) * t
    if (detour) {
      this.swerve(sf, detour, f)
      this.swerve(sf - BUS_WHEELBASE_M, detour, r)
    }
    const d = Math.hypot(f.x - r.x, f.z - r.z) || 1
    const ux = (f.x - r.x) / d
    const uz = (f.z - r.z) / d
    out.x = f.x - ux * BUS_FRONT_AXLE_Z
    out.z = f.z - uz * BUS_FRONT_AXLE_Z
    out.ux = ux
    out.uz = uz
    out.yaw = Math.atan2(ux, uz)
    return out
  }

  /** Find the upcoming stop index strictly ahead of `s` (or currently at `s`). */
  nextStopIndex(s: number, toleranceBehind = 2.0): number {
    const sw = this.wrap(s)
    const stops = this.route.stops
    let bestIdx = 0
    let bestDist = Infinity
    for (let i = 0; i < stops.length; i++) {
      let d = this.forwardDist(sw, stops[i].s)
      if (d > this.totalLength - toleranceBehind) d = 0
      if (d < bestDist) {
        bestDist = d
        bestIdx = i
      }
    }
    return bestIdx
  }

  /** Find stop nearest to world point `(x, z)` within `maxRadius`. */
  nearestStop(x: number, z: number, maxRadius: number): { stop: BakedBusStop; dist: number } | null {
    const stops = this.route.stops
    let best: BakedBusStop | null = null
    let bestSq = maxRadius * maxRadius
    for (let i = 0; i < stops.length; i++) {
      const st = stops[i]
      const dx = st.poleX - x
      const dz = st.poleZ - z
      const dSq = dx * dx + dz * dz
      if (dSq < bestSq) {
        bestSq = dSq
        best = st
      }
    }
    return best ? { stop: best, dist: Math.sqrt(bestSq) } : null
  }
}
