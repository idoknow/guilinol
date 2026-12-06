/**
 * IDOK-644 V2-D 整园边界（纯函数，零 THREE / DOM，Node 可单测）。
 *
 * 一圈闭合多边形把七个片区、全部项目、园路、桥都圈在里面：
 * - 陆地段沿园区陆地环（东陆地 / 曼佗罗园 / 西半岛）内缩走；环外是园外陆地 → 围墙（wall），环外是灵湖 → 湖岸栏杆（rail）；
 * - 水域段（water）是跨湖面的边：湖面本就不可走，只是让多边形闭合，不出几何、不进碰撞；
 * - 现有段（existing）：fenceNorth / cityWall / fenceSouth，几何与碰撞仍由正门 / 中国城构建，这里只接点；
 * - 正门（gate）：两座八角阁楼之间的票口，唯一进出口。
 * 段风格取经过片区的语汇（见 PERIMETER.md）；片区交界、墙栏转换处各一根收口柱；员工门落在离 MLD_PERIMETER.staffDoor 最近的直墙上。
 */
import { MLD_DECKS, MLD_PARK, MLD_PERIMETER, MLD_SITES, wallBox, type MldBoxObstacle, type MldPerimeterSection, type MldSite, type MldZoneId } from '../../contract.ts'
import { zoneAt } from '../../collision.ts'
import { buildPathGraph } from '../core/paths.ts'
import type { LandSpec } from '../core/types.ts'
import { CHINA_SPEC } from '../lands/china/spec.ts'
import { DREAM_SPEC } from '../lands/dream/spec.ts'
import { EUROPE_SPEC } from '../lands/europe/spec.ts'
import { GATE_SPEC } from '../lands/gate/spec.ts'
import { MANTUOLUO_SPEC } from '../lands/mantuoluo/spec.ts'
import { PACIFIC_SPEC } from '../lands/pacific/spec.ts'
import { PIRATE_SPEC } from '../lands/pirate/spec.ts'
import { WEST_SPEC } from '../lands/west/spec.ts'
import { PLAN } from '../plan.ts'
import { insideRing, type Ring, type XZ } from '../survey.ts'
import { reliefHeight } from '../relief.ts'
import { groundHeight, surfaceAt } from '../terrain.ts'

export type PerimeterKind = 'wall' | 'rail' | 'water' | 'existing' | 'gate'

/** 段风格 = 片区（正门广场沿用正门白墙语汇）。 */
export type PerimeterStyle = Exclude<MldZoneId, 'bridge'>

export interface PerimeterSeg {
  readonly a: XZ
  readonly b: XZ
  readonly kind: PerimeterKind
  readonly style: PerimeterStyle
  readonly length: number
}

export interface StaffDoor {
  /** 门中心、门轴方向（沿墙单位向量）、园内侧法向。 */
  readonly x: number
  readonly z: number
  readonly tx: number
  readonly tz: number
  readonly nx: number
  readonly nz: number
  readonly width: number
  readonly seg: number
}

export interface PerimeterPlan {
  /** 闭合多边形顶点（首尾不重复）。 */
  readonly ring: readonly XZ[]
  /** 段 i：ring[i] → ring[i + 1]。 */
  readonly segs: readonly PerimeterSeg[]
  /** 收口柱：片区交界 / 墙栏转换处（只在 wall / rail 段上）。 */
  readonly posts: readonly { readonly x: number; readonly z: number; readonly style: PerimeterStyle; readonly kind: 'wall' | 'rail' }[]
  readonly staffDoor: StaffDoor
  /** 各类段总长（米）。 */
  readonly lengths: Readonly<Record<PerimeterKind, number>>
}

const RESAMPLE_M = 2.5
/** 墙 / 栏 交替短于该长度的碎段并入邻段。 */
const MIN_RUN_M = 14
/** 片区风格短于该长度的碎段并入邻段。 */
const MIN_STYLE_M = 24
const SIMPLIFY_M = 0.3

// ── 几何小工具 ──────────────────────────────────────────────────────────

function lerp(a: XZ, b: XZ, t: number): XZ {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
}

function dist(a: XZ, b: XZ): number {
  return Math.hypot(b[0] - a[0], b[1] - a[1])
}

/** 点到线段距离与参数。 */
export function segProject(p: XZ, a: XZ, b: XZ): { d: number; t: number } {
  const dx = b[0] - a[0]
  const dz = b[1] - a[1]
  const L2 = dx * dx + dz * dz
  const t = L2 > 1e-12 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / L2)) : 0
  return { d: Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dz * t), t }
}

/** 线段 ab 与 cd 是否真相交（端点相接不算）。 */
export function segCross(a: XZ, b: XZ, c: XZ, d: XZ): boolean {
  const o = (p: XZ, q: XZ, r: XZ) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])
  const d1 = o(c, d, a)
  const d2 = o(c, d, b)
  const d3 = o(a, b, c)
  const d4 = o(a, b, d)
  return ((d1 > 1e-9 && d2 < -1e-9) || (d1 < -1e-9 && d2 > 1e-9)) && ((d3 > 1e-9 && d4 < -1e-9) || (d3 < -1e-9 && d4 > 1e-9))
}

function cross(a: XZ, b: XZ, c: XZ, d: XZ): XZ | null {
  const rx = b[0] - a[0]
  const rz = b[1] - a[1]
  const sx = d[0] - c[0]
  const sz = d[1] - c[1]
  const den = rx * sz - rz * sx
  if (Math.abs(den) < 1e-12) return null
  const t = ((c[0] - a[0]) * sz - (c[1] - a[1]) * sx) / den
  const u = ((c[0] - a[0]) * rz - (c[1] - a[1]) * rx) / den
  if (t <= 1e-9 || t >= 1 - 1e-9 || u <= 1e-9 || u >= 1 - 1e-9) return null
  return [a[0] + rx * t, a[1] + rz * t]
}

/** 环上最近点：边序号 + 边内参数。 */
function ringProject(ring: Ring, p: XZ): { i: number; t: number; d: number } {
  let best = { i: 0, t: 0, d: Infinity }
  for (let i = 0; i < ring.length; i++) {
    const r = segProject(p, ring[i], ring[(i + 1) % ring.length])
    if (r.d < best.d) best = { i, t: r.t, d: r.d }
  }
  return best
}

/** 沿环从 from 走到 to（step = ±1），返回折线（含两端投影点）。 */
function ringWalk(ring: Ring, from: { i: number; t: number }, to: { i: number; t: number }, step: 1 | -1): XZ[] {
  const n = ring.length
  const at = (h: { i: number; t: number }) => lerp(ring[h.i], ring[(h.i + 1) % n], h.t)
  const out: XZ[] = [at(from)]
  if (step > 0) {
    let i = (from.i + 1) % n
    if (!(from.i === to.i && to.t >= from.t)) {
      for (let guard = 0; guard < n; guard++) {
        out.push(ring[i])
        if (i === to.i) break
        i = (i + 1) % n
      }
    }
  } else {
    let i = from.i
    if (!(from.i === to.i && to.t <= from.t)) {
      for (let guard = 0; guard < n; guard++) {
        out.push(ring[i])
        i = (i - 1 + n) % n
        if (i === to.i) break
      }
    }
  }
  out.push(at(to))
  return out
}

function polyLen(line: readonly XZ[]): number {
  let s = 0
  for (let i = 1; i < line.length; i++) s += dist(line[i - 1], line[i])
  return s
}

function polyDist(line: readonly XZ[], p: XZ): number {
  let d = Infinity
  for (let i = 1; i < line.length; i++) d = Math.min(d, segProject(p, line[i - 1], line[i]).d)
  return d
}

/** 环段：from → to，取经过 via 的那一侧。 */
function ringSection(sec: MldPerimeterSection): XZ[] {
  const ring = PLAN[sec.ring]
  const a = ringProject(ring, sec.from)
  const b = ringProject(ring, sec.to)
  const fwd = ringWalk(ring, a, b, 1)
  const back = ringWalk(ring, a, b, -1)
  return polyDist(fwd, sec.via) <= polyDist(back, sec.via) ? fwd : back
}

function resample(line: readonly XZ[], step: number): XZ[] {
  const out: XZ[] = [line[0]]
  for (let i = 1; i < line.length; i++) {
    const L = dist(line[i - 1], line[i])
    const n = Math.max(1, Math.ceil(L / step))
    for (let k = 1; k <= n; k++) out.push(lerp(line[i - 1], line[i], k / n))
  }
  return out
}

/** Douglas–Peucker（保留首尾）。 */
function simplify(line: readonly XZ[], tol: number): XZ[] {
  if (line.length <= 2) return [...line]
  const keep = new Uint8Array(line.length)
  keep[0] = 1
  keep[line.length - 1] = 1
  const stack: [number, number][] = [[0, line.length - 1]]
  while (stack.length) {
    const [i0, i1] = stack.pop()!
    let best = -1
    let bd = tol
    for (let i = i0 + 1; i < i1; i++) {
      const d = segProject(line[i], line[i0], line[i1]).d
      if (d > bd) {
        bd = d
        best = i
      }
    }
    if (best >= 0) {
      keep[best] = 1
      stack.push([i0, best], [best, i1])
    }
  }
  return line.filter((_, i) => keep[i])
}

/** 去掉内缩在凹角处产生的小回环（窗口内两段相交 → 剪掉中间）。 */
function unloop(line: XZ[], window = 12): XZ[] {
  let changed = true
  while (changed) {
    changed = false
    outer: for (let i = 0; i + 1 < line.length; i++) {
      for (let j = i + 2; j + 1 < line.length && j <= i + window; j++) {
        const x = cross(line[i], line[i + 1], line[j], line[j + 1])
        if (x) {
          line.splice(i + 1, j - i, x)
          changed = true
          break outer
        }
      }
    }
  }
  return line
}

// ── 让开：项目占地 / 园路 / 桥 / 排队线 ────────────────────────────────

/** 墙 / 栏中心线离项目占地、园路路缘、桥面外沿、排队线的最小净距（米）。 */
export const PERIMETER_CLEAR_M = 1.5

export const LAND_SPECS: readonly LandSpec[] = [GATE_SPEC, CHINA_SPEC, WEST_SPEC, DREAM_SPEC, PIRATE_SPEC, PACIFIC_SPEC, EUROPE_SPEC, MANTUOLUO_SPEC]

/** 要让开的东西：折线 + 半宽（点 = 单点折线）。 */
export interface KeepClear {
  readonly label: string
  readonly line: readonly XZ[]
  readonly half: number
}

/** 占地外轮廓（圆 = 圆心 + 半径；盒 = 四边闭合折线）。 */
export function siteOutline(s: MldSite): { line: XZ[]; half: number } {
  if (s.r !== undefined) return { line: [[s.x, s.z]], half: s.r }
  const hw = s.hw ?? 1
  const hd = s.hd ?? 1
  const c = Math.cos(s.rot ?? 0)
  const sn = Math.sin(s.rot ?? 0)
  const at = (lx: number, lz: number): XZ => [s.x + lx * c + lz * sn, s.z - lx * sn + lz * c]
  return { line: [at(-hw, -hd), at(hw, -hd), at(hw, hd), at(-hw, hd), at(-hw, -hd)], half: 0 }
}

/** 正门外（落客区 / 停车场 / 门前广场）的园路点：本就在园外。 */
export function forecourt(x: number, _z: number, land: string): boolean {
  return land === 'gate' && x > MLD_PARK.gate.x - 0.5
}

let keepCache: KeepClear[] | null = null

export function keepClearList(): readonly KeepClear[] {
  if (keepCache) return keepCache
  const out: KeepClear[] = []
  for (const [id, s] of Object.entries(MLD_SITES)) out.push({ label: `site:${id}`, ...siteOutline(s) })
  for (const l of LAND_SPECS) {
    for (const a of l.attractions) {
      if (a.site && typeof a.site === 'object') out.push({ label: `site:${a.id}`, ...siteOutline(a.site as MldSite) })
      if (a.queue && a.queue.length) out.push({ label: `queue:${a.id}`, line: a.queue, half: 0.6 })
    }
  }
  for (const e of buildPathGraph().edges) {
    const pts = e.points.filter(p => !forecourt(p[0], p[1], e.land))
    if (pts.length) out.push({ label: `path:${e.kind}`, line: pts, half: e.widthM / 2 })
  }
  for (const d of MLD_DECKS) {
    if (d.kind === 'line') out.push({ label: `deck:${d.id}`, line: d.axis, half: d.outerHalf })
    else out.push({ label: `deck:${d.id}`, ...siteOutline({ x: d.x, z: d.z, hw: d.hw, hd: d.hd, rot: d.rot }) })
  }
  return (keepCache = out)
}

/** 点离最近的「要让开的东西」外沿多远（负 = 压进去了）。 */
export function keepClearDist(x: number, z: number): { d: number; label: string } {
  let best = { d: Infinity, label: '' }
  for (const k of keepClearList()) {
    let d = Infinity
    if (k.line.length === 1) d = Math.hypot(x - k.line[0][0], z - k.line[0][1])
    else for (let i = 1; i < k.line.length; i++) d = Math.min(d, segProject([x, z], k.line[i - 1], k.line[i]).d)
    d -= k.half
    if (d < best.d) best = { d, label: k.label }
  }
  return best
}

// ── 陆地段：分类（墙 / 栏）+ 内缩 ───────────────────────────────────────

interface Piece {
  pts: XZ[]
  kind: 'wall' | 'rail'
}

/** 线段外侧（离开园区陆地环那侧）是不是灵湖。 */
function outsideIsWater(ring: Ring, a: XZ, b: XZ): boolean {
  const m = lerp(a, b, 0.5)
  const L = dist(a, b) || 1
  let nx = -(b[1] - a[1]) / L
  let nz = (b[0] - a[0]) / L
  if (insideRing(ring, m[0] + nx * 0.4, m[1] + nz * 0.4)) {
    nx = -nx
    nz = -nz
  }
  let water = 0
  for (const d of [3, 6, 10]) if (surfaceAt(m[0] + nx * d, m[1] + nz * d) === 'water') water++
  return water >= 2
}

/** 环段 → 墙 / 栏 片（未内缩）。 */
function classify(ring: Ring, raw: readonly XZ[]): Piece[] {
  const pts = resample(raw, RESAMPLE_M)
  const kinds: ('wall' | 'rail')[] = []
  for (let i = 1; i < pts.length; i++) kinds.push(outsideIsWater(ring, pts[i - 1], pts[i]) ? 'rail' : 'wall')
  // 碎段并入邻段（反复到稳定）：短于 MIN_RUN_M 的连续同类段改成前一段的类。
  for (let pass = 0; pass < 4; pass++) {
    let i = 0
    while (i < kinds.length) {
      let j = i
      while (j < kinds.length && kinds[j] === kinds[i]) j++
      let len = 0
      for (let k = i; k < j; k++) len += dist(pts[k], pts[k + 1])
      if (len < MIN_RUN_M && (i > 0 || j < kinds.length)) {
        const to = i > 0 ? kinds[i - 1] : kinds[j]
        for (let k = i; k < j; k++) kinds[k] = to
      }
      i = j
    }
  }
  const out: Piece[] = []
  for (let i = 0; i < kinds.length; i++) {
    const last = out[out.length - 1]
    if (last && last.kind === kinds[i]) last.pts.push(pts[i + 1])
    else out.push({ kind: kinds[i], pts: [pts[i], pts[i + 1]] })
  }
  return out
}

/** 折线向环内侧偏移（逐点：两邻段内法向平均，斜接上限 2×）。 */
function insetLine(ring: Ring, line: readonly XZ[], insetAt: (i: number) => number): XZ[] {
  const n = line.length
  const normals: XZ[] = []
  for (let i = 1; i < n; i++) {
    const a = line[i - 1]
    const b = line[i]
    const L = dist(a, b) || 1
    let nx = -(b[1] - a[1]) / L
    let nz = (b[0] - a[0]) / L
    const m = lerp(a, b, 0.5)
    if (!insideRing(ring, m[0] + nx * 0.4, m[1] + nz * 0.4)) {
      nx = -nx
      nz = -nz
    }
    normals.push([nx, nz])
  }
  const out: XZ[] = []
  for (let i = 0; i < n; i++) {
    const n0 = normals[Math.max(0, i - 1)]
    const n1 = normals[Math.min(normals.length - 1, i)]
    let mx = n0[0] + n1[0]
    let mz = n0[1] + n1[1]
    const ml = Math.hypot(mx, mz)
    if (ml < 1e-6) {
      mx = n1[0]
      mz = n1[1]
    } else {
      mx /= ml
      mz /= ml
    }
    const cosH = Math.max(0.5, mx * n1[0] + mz * n1[1])
    const d = insetAt(i) / cosH
    out.push([line[i][0] + mx * d, line[i][1] + mz * d])
  }
  return out
}

function pieceOf(breaks: readonly number[], i: number): number {
  for (let p = 0; p < breaks.length; p++) if (i < breaks[p] || p === breaks.length - 1) return p
  return breaks.length - 1
}

/** 折线第 i 点的外法向（离开园区陆地环那侧）。 */
function outwardAt(ring: Ring, line: readonly XZ[], i: number): XZ {
  const a = line[Math.max(0, i - 1)]
  const b = line[Math.min(line.length - 1, i + 1)]
  const L = dist(a, b) || 1
  let nx = -(b[1] - a[1]) / L
  let nz = (b[0] - a[0]) / L
  const p = line[i]
  if (insideRing(ring, p[0] + nx * 3, p[1] + nz * 3) && !insideRing(ring, p[0] - nx * 3, p[1] - nz * 3)) {
    nx = -nx
    nz = -nz
  }
  return [nx, nz]
}

interface Run {
  pts: XZ[]
  kind: PerimeterKind
}

/** 环段 → 内缩后的墙 / 栏 run（相邻 run 共点）。 */
function landRuns(sec: MldPerimeterSection, fromExact?: XZ, toExact?: XZ): Run[] {
  const ring = PLAN[sec.ring]
  const raw = ringSection(sec)
  const pieces = classify(ring, simplify(raw, SIMPLIFY_M))
  // 整段一条线内缩：每点按所属片的类取内缩量（交界点取较大值），再按片切开。
  const line: XZ[] = []
  const inset: number[] = []
  const breaks: number[] = []
  const insetOf = (k: 'wall' | 'rail') => (k === 'wall' ? MLD_PERIMETER.wallInset : MLD_PERIMETER.railInset)
  for (let p = 0; p < pieces.length; p++) {
    const pc = pieces[p]
    for (let i = p === 0 ? 0 : 1; i < pc.pts.length; i++) {
      line.push(pc.pts[i])
      inset.push(insetOf(pc.kind))
    }
    if (p > 0) inset[breaks[breaks.length - 1]] = Math.max(insetOf(pc.kind), insetOf(pieces[p - 1].kind))
    breaks.push(line.length - 1)
  }
  const off = insetLine(ring, line, i => inset[i])
  // 让开：离项目 / 园路 / 桥 / 排队线不足净距的点沿外法向往园外挪（墙可以立在园外陆地或驳岸外）。
  for (let i = 0; i < off.length; i++) {
    const kind = pieces[pieceOf(breaks, i)].kind
    const want = PERIMETER_CLEAR_M + (kind === 'wall' ? MLD_PERIMETER.wallThick : MLD_PERIMETER.railThick) / 2 + 0.2
    const [ox, oz] = outwardAt(ring, off, i)
    for (let step = 0; step < 60 && keepClearDist(off[i][0], off[i][1]).d < want; step++) off[i] = [off[i][0] + ox * 0.25, off[i][1] + oz * 0.25]
  }
  // 端点：与现有墙 / 正门接点必须逐位相同（缝隙 0）。
  if (fromExact) off[0] = fromExact
  if (toExact) off[off.length - 1] = toExact
  const runs: Run[] = []
  let start = 0
  for (let p = 0; p < pieces.length; p++) {
    const end = breaks[p]
    const seg = unloop(off.slice(start, end + 1))
    runs.push({ kind: pieces[p].kind, pts: simplify(seg, SIMPLIFY_M) })
    start = end
  }
  return runs
}

// ── 组装 ────────────────────────────────────────────────────────────────

function styleAt(a: XZ, b: XZ, ring: readonly XZ[] | null): PerimeterStyle {
  // 段中点往园内侧挪 8 m 取片区（站在墙上的点常被判成「桥 / 水」）。
  const m = lerp(a, b, 0.5)
  const L = dist(a, b) || 1
  let nx = -(b[1] - a[1]) / L
  let nz = (b[0] - a[0]) / L
  if (ring && !insideRing(ring, m[0] + nx * 0.5, m[1] + nz * 0.5)) {
    nx = -nx
    nz = -nz
  }
  for (const d of [8, 4, 14, 0]) {
    const z = zoneAt(m[0] + nx * d, m[1] + nz * d)
    if (z !== 'bridge') return z
  }
  return 'gate'
}

/** 片区风格碎段并入邻段（只在同类连续 wall / rail 段之间）。 */
function smoothStyles(segs: { kind: PerimeterKind; style: PerimeterStyle; length: number }[]): void {
  for (let pass = 0; pass < 3; pass++) {
    let i = 0
    while (i < segs.length) {
      let j = i
      let len = 0
      while (j < segs.length && segs[j].style === segs[i].style && segs[j].kind === segs[i].kind) len += segs[j++].length
      const drawn = segs[i].kind === 'wall' || segs[i].kind === 'rail'
      if (drawn && len < MIN_STYLE_M) {
        const prev = i > 0 && segs[i - 1].kind === segs[i].kind ? segs[i - 1].style : null
        const next = j < segs.length && segs[j].kind === segs[i].kind ? segs[j].style : null
        const to = prev ?? next
        if (to) for (let k = i; k < j; k++) segs[k].style = to
      }
      i = j
    }
  }
}

let cached: PerimeterPlan | null = null

export function perimeterPlan(): PerimeterPlan {
  return (cached ??= buildPlan())
}

function buildPlan(): PerimeterPlan {
  const pk = MLD_PARK
  const P = MLD_PERIMETER
  const fn = pk.fenceNorth
  const cw = pk.cityWall
  const fs = pk.fenceSouth
  const runs: Run[] = []
  const push = (kind: PerimeterKind, pts: readonly XZ[]) => runs.push({ kind, pts: [...pts] })

  push('existing', [fn[0], fn[1]])
  push('existing', cw.slice(0))
  const east = landRuns(P.east, cw[cw.length - 1])
  runs.push(...east)
  const mtl = landRuns(P.mantuoluo)
  push('wall', [east[east.length - 1].pts.at(-1)!, ...P.eastTail])
  push('water', [P.eastTail[P.eastTail.length - 1], ...P.waterNorth, mtl[0].pts[0]])
  runs.push(...mtl)
  const west = landRuns(P.west)
  push('water', [mtl[mtl.length - 1].pts.at(-1)!, ...P.waterBridge, west[0].pts[0]])
  runs.push(...west)
  const coast = landRuns(P.gateCoast, undefined, fs[1])
  push('water', [west[west.length - 1].pts.at(-1)!, ...P.waterSouth, coast[0].pts[0]])
  runs.push(...coast)
  push('existing', [fs[1], fs[0]])
  push('gate', [fs[0], fn[0]])

  // 顶点 + 段
  const ring: XZ[] = []
  const meta: { kind: PerimeterKind }[] = []
  for (const r of runs) {
    for (let i = 0; i + 1 < r.pts.length; i++) {
      if (dist(r.pts[i], r.pts[i + 1]) < 1e-6) continue
      ring.push(r.pts[i])
      meta.push({ kind: r.kind })
    }
  }
  unloopRing(ring, meta)
  const raw = ring.map((a, i) => {
    const b = ring[(i + 1) % ring.length]
    return { a, b, kind: meta[i].kind, style: 'gate' as PerimeterStyle, length: dist(a, b) }
  })
  for (const s of raw) s.style = s.kind === 'gate' ? 'gate' : styleAt(s.a, s.b, ring)
  smoothStyles(raw)
  const segs: PerimeterSeg[] = raw

  // 收口柱：相邻两段都画（wall / rail），且片区或类变了。
  const posts: { x: number; z: number; style: PerimeterStyle; kind: 'wall' | 'rail' }[] = []
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i]
    const prev = segs[(i - 1 + segs.length) % segs.length]
    const drawn = (k: PerimeterKind) => k === 'wall' || k === 'rail'
    if (!drawn(s.kind) && !drawn(prev.kind)) continue
    if (s.kind === prev.kind && s.style === prev.style) continue
    const k = drawn(s.kind) ? s : prev
    // 收口柱取墙那一侧的风格（墙更高）。
    const host = prev.kind === 'wall' ? prev : s.kind === 'wall' ? s : k
    posts.push({ x: s.a[0], z: s.a[1], style: host.style, kind: host.kind as 'wall' | 'rail' })
  }

  const lengths: Record<PerimeterKind, number> = { wall: 0, rail: 0, water: 0, existing: 0, gate: 0 }
  for (const s of segs) lengths[s.kind] += s.length

  return { ring, segs, posts, staffDoor: placeStaffDoor(segs), lengths }
}

/** 整圈去小回环（墙 / 栏片交界的尖角内缩会打结）：只动 wall / rail 段，交点处接上，前后段保留各自的类。 */
function unloopRing(ring: XZ[], meta: { kind: PerimeterKind }[], window = 8): void {
  const drawn = (k: PerimeterKind) => k === 'wall' || k === 'rail'
  let changed = true
  while (changed) {
    changed = false
    const n = ring.length
    outer: for (let i = 0; i + 1 < n; i++) {
      for (let j = i + 2; j + 1 < n && j <= i + window; j++) {
        let ok = true
        for (let k = i; k <= j; k++) if (!drawn(meta[k].kind)) ok = false
        if (!ok) continue
        const x = cross(ring[i], ring[i + 1], ring[j], ring[j + 1])
        if (!x) continue
        ring.splice(i + 1, j - i, x)
        meta.splice(i + 1, j - i, meta[j])
        changed = true
        break outer
      }
    }
  }
}

function placeStaffDoor(segs: readonly PerimeterSeg[]): StaffDoor {
  const target = MLD_PERIMETER.staffDoor
  const w = MLD_PERIMETER.staffDoorWidth
  let best = -1
  let bd = Infinity
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i]
    if (s.kind !== 'wall' || s.length < w + 3) continue
    const d = segProject(target, s.a, s.b).d
    if (d < bd) {
      bd = d
      best = i
    }
  }
  if (best < 0) throw new Error('perimeter: 没有能开员工门的直墙')
  const s = segs[best]
  const tx = (s.b[0] - s.a[0]) / s.length
  const tz = (s.b[1] - s.a[1]) / s.length
  const margin = (w / 2 + 1.2) / s.length
  const t = Math.max(margin, Math.min(1 - margin, segProject(target, s.a, s.b).t))
  const c = lerp(s.a, s.b, t)
  // 园内侧法向：多边形内侧。
  let nx = -tz
  let nz = tx
  if (!insidePerimeterRing(segs, c[0] + nx * 2, c[1] + nz * 2)) {
    nx = -nx
    nz = -nz
  }
  return { x: c[0], z: c[1], tx, tz, nx, nz, width: w, seg: best }
}

function insidePerimeterRing(segs: readonly PerimeterSeg[], x: number, z: number): boolean {
  let inside = false
  for (const s of segs) {
    const [ax, az] = s.a
    const [bx, bz] = s.b
    if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) inside = !inside
  }
  return inside
}

/** 点在整园边界多边形内？ */
export function insidePerimeter(x: number, z: number): boolean {
  return insidePerimeterRing(perimeterPlan().segs, x, z)
}

/** 点到最近的「会画 / 会挡」边界段（wall / rail / existing）的距离。 */
export function distToBarrier(x: number, z: number, kinds: readonly PerimeterKind[] = ['wall', 'rail']): number {
  let d = Infinity
  for (const s of perimeterPlan().segs) if (kinds.includes(s.kind)) d = Math.min(d, segProject([x, z], s.a, s.b).d)
  return d
}

/**
 * 碰撞：wall / rail 段各一条有向矩形（两端各外伸 0.3 m 封住折角）；员工门处墙不断开（门扇关死）。
 * 水域段、现有段、正门不出碰撞（水不可走；现有墙 / 正门碰撞在 contract.MLD_OBSTACLES）。
 */
export function perimeterObstacles(): MldBoxObstacle[] {
  const out: MldBoxObstacle[] = []
  for (const s of perimeterPlan().segs) {
    if (s.kind !== 'wall' && s.kind !== 'rail') continue
    const ext = 0.3 / (s.length || 1)
    const a = lerp(s.a, s.b, -ext)
    const b = lerp(s.a, s.b, 1 + ext)
    const hd = (s.kind === 'wall' ? MLD_PERIMETER.wallThick : Math.max(0.2, MLD_PERIMETER.railThick)) / 2
    out.push(wallBox(a, b, hd, s.kind === 'wall' ? 'perimeter-wall' : 'perimeter-rail'))
  }
  return out
}

// ── 墙 / 栏跟地剖面（V2-E 第 5 步；perimeter.ts 出网格，单测直接核对） ─────────────

/** 墙板 / 扶手最长这么一截。 */
const TERRAIN_M = 12
/** 跟地取点步长（米）与折线化容差（米）：板接缝落在地面折点上，墙脚 / 扶手离地不超过容差。 */
const FOLLOW_STEP = 0.5
export const FOLLOW_TOL = 0.12
/**
 * 墙顶跟台：墙斜穿台地挡墙带（沿墙 ≤ LIFT_RUN 米内施工高差变 ≥ LIFT_MIN 米）时，带内墙顶抬平到台面那侧，
 * 低侧墙身加高（挡土墙接围墙），低端立阶柱收口；整段顺着挡墙带走的（中国城东墙）不抬。
 */
const LIFT_MIN = 0.5
const LIFT_RUN = 10

/** 段内 0.5 m 取点的地面高 / 墙顶抬高（取点 j 在段参数 j / n 处）。 */
export interface SegProfile {
  readonly n: number
  readonly g: Float64Array
  readonly lift: Float64Array
}

/** 阶柱：抬高段低端（墙顶落差处）。 */
export interface StepPost {
  readonly seg: number
  readonly c: XZ
  readonly top: number
}

/** 两通道 Douglas–Peucker：返回保留的内部取点下标（升序）。 */
function keepPoints(a: Float64Array, b: Float64Array, tol: number): number[] {
  const keep: number[] = []
  const rec = (i0: number, i1: number) => {
    let worst = -1
    let e = tol
    for (let k = i0 + 1; k < i1; k++) {
      const f = (k - i0) / (i1 - i0)
      const v = Math.max(Math.abs(a[k] - a[i0] - (a[i1] - a[i0]) * f), Math.abs(b[k] - b[i0] - (b[i1] - b[i0]) * f))
      if (v > e) {
        e = v
        worst = k
      }
    }
    if (worst < 0) return
    rec(i0, worst)
    keep.push(worst)
    rec(worst, i1)
  }
  rec(0, a.length - 1)
  return keep
}

/** 各段跟地取点 + 墙顶跟台（连续墙段串成一条线算挡墙带穿越）。 */
export function perimeterProfiles(segs: readonly PerimeterSeg[]): { prof: Map<number, SegProfile>; steps: StepPost[] } {
  const prof = new Map<number, SegProfile>()
  for (const [i, s] of segs.entries()) {
    if (s.kind !== 'wall' && s.kind !== 'rail') continue
    const n = Math.max(1, Math.ceil(s.length / FOLLOW_STEP))
    const g = new Float64Array(n + 1)
    for (let j = 0; j <= n; j++) g[j] = groundHeight(s.a[0] + ((s.b[0] - s.a[0]) * j) / n, s.a[1] + ((s.b[1] - s.a[1]) * j) / n)
    prof.set(i, { n, g, lift: new Float64Array(n + 1) })
  }
  const steps: StepPost[] = []
  for (let i0 = 0; i0 < segs.length; ) {
    if (segs[i0].kind !== 'wall') {
      i0++
      continue
    }
    let i1 = i0
    while (i1 + 1 < segs.length && segs[i1 + 1].kind === 'wall') i1++
    // 串：取点（段首与上段段尾重合只记一次）
    const at: { seg: number; j: number; x: number; z: number; arc: number; r: number }[] = []
    let arc = 0
    for (let i = i0; i <= i1; i++) {
      const s = segs[i]
      const n = (prof.get(i) as SegProfile).n
      for (let j = i === i0 ? 0 : 1; j <= n; j++) {
        const x = s.a[0] + ((s.b[0] - s.a[0]) * j) / n
        const z = s.a[1] + ((s.b[1] - s.a[1]) * j) / n
        at.push({ seg: i, j, x, z, arc: arc + (s.length * j) / n, r: reliefHeight(x, z) })
      }
      arc += s.length
    }
    const lift = new Float64Array(at.length)
    for (let k = 0; k < at.length - 1; ) {
      if (Math.abs(at[k + 1].r - at[k].r) <= 1e-4) {
        k++
        continue
      }
      let e = k + 1
      while (e < at.length - 1 && Math.abs(at[e + 1].r - at[e].r) > 1e-4) e++
      const dr = at[e].r - at[k].r
      // 两端都得是串内台面（不是串头 / 串尾），且短跑内高差够大
      if (k > 0 && e < at.length - 1 && Math.abs(dr) >= LIFT_MIN && at[e].arc - at[k].arc <= LIFT_RUN) {
        const hi = Math.max(at[k].r, at[e].r)
        for (let q = k; q <= e; q++) lift[q] = Math.max(0, hi - at[q].r)
        // 低端：落差在低台面末点与带首点之间
        const [p, q] = dr > 0 ? [k - 1, k] : [e + 1, e]
        const P = at[p]
        const Q = at[q]
        const gp = (prof.get(P.seg) as SegProfile).g[P.j]
        const gq = (prof.get(Q.seg) as SegProfile).g[Q.j]
        steps.push({ seg: Q.seg, c: [(P.x + Q.x) / 2, (P.z + Q.z) / 2], top: Math.max(gp + lift[p], gq + lift[q]) })
      }
      k = e
    }
    for (const [k, v] of at.entries()) (prof.get(v.seg) as SegProfile).lift[v.j] = lift[k]
    // 段首取点 = 上段段尾（只记了一次）
    for (let i = i0 + 1; i <= i1; i++) {
      const pv = prof.get(i - 1) as SegProfile
      ;(prof.get(i) as SegProfile).lift[0] = pv.lift[pv.n]
    }
    i0 = i1 + 1
  }
  return { prof, steps }
}

/** 段参数 u 处的墙顶抬高（取点间线性）。 */
export function liftAt(p: SegProfile, u: number): number {
  const f = Math.min(p.n, Math.max(0, u * p.n))
  const j = Math.min(p.n - 1, Math.floor(f))
  return p.lift[j] + (p.lift[j + 1] - p.lift[j]) * (f - j)
}

/** 板接缝（段参数 0..1，含两端）：地面 / 墙顶两通道折线化，再按 TERRAIN_M 细分。 */
export function panelBreaks(s: PerimeterSeg, p: SegProfile): number[] {
  const top = new Float64Array(p.n + 1)
  for (let j = 0; j <= p.n; j++) top[j] = p.g[j] + p.lift[j]
  const idx = [0, ...keepPoints(p.g, top, FOLLOW_TOL), p.n]
  const out = [0]
  for (let k = 1; k < idx.length; k++) {
    const u0 = idx[k - 1] / p.n
    const u1 = idx[k] / p.n
    const m = Math.max(1, Math.ceil(((u1 - u0) * s.length) / TERRAIN_M))
    for (let q = 1; q <= m; q++) out.push(u0 + ((u1 - u0) * q) / m)
  }
  return out
}
