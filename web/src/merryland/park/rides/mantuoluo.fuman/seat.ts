// 局部 +z 指向红门与湖面。建筑、梯板与眼位共用这组尺寸。
import * as THREE from 'three'
import { MLD_SITES, localToWorld } from '../../../contract.ts'
import { groundHeight } from '../../terrain.ts'
import { rideHeightK } from '../../life/ride-phase.ts'
import type { SeatFn } from '../../life/seats.ts'
import { rideDuration } from '../../play/ride-flow.ts'

const site = MLD_SITES.fumanyuntian
export const HALL_YAW = site.rot + Math.PI
export const STAIR = { x: 3.58, back: -3.35, front: 2.5, high: 6.45, steps: 26 }
const floor = groundHeight(site.x, site.z)
const height = rideHeightK('fumanyuntian')
// 首层斜铺与两个门槛的地形相接。+z 一侧的前庭贴地，内侧渐高露出白石台基。
export const doorZ = 4.32
function terrainY(x: number, z: number) {
  const p = localToWorld(site.x, site.z, HALL_YAW, x, z)
  return (groundHeight(p.x, p.z) - floor + 0.04) / height
}
const sill = terrainY(0, doorZ)
const crossSlope = (terrainY(-2.84, doorZ) - sill) / -2.84
export function floorY(x: number, z: number) {
  return z > doorZ ? terrainY(x, z) : sill + x * crossSlope + (doorZ - z) * 0.28
}
export const CAPACITY = 20
const spacing = 1.24
/** 第一视角前视距离（米，沿走线）：拐角前 0.5 s 视线已转向下一段，同时保证御道全程锁死正前方照壁与浑天双环。 */
const LOOK_AHEAD = 2.35
const duration = rideDuration(60)
export const FUMAN_DURATION = duration
type Point = readonly [number, number, number]

const s = STAIR
const Z_FRONT = 3.72
const Z_BACK = -2.25
const CH = 0.42

/**
 * 首层纵向中轴大画廊（沿 ±z 穿行，彻底告别旧版横折盯白墙/盯木梯底）：
 * - 末条中轴御道定在 x = +0.08（正对大厅中央莲台、悬空鎏金浑天云莲仪与《千里灵湖·百福云天》照壁），
 *   距左右木梯（x = ±3.58）超过 3.4 m，视野两侧开阔对称，绝无木梯斜梁糊脸；
 * - 最深仅至 z = -2.35，与背墙供案（z = -3.75）留足 1.4 m 净空，杜绝 NPC 穿供桌；
 * - 拐弯用 45° 切角平顺过渡。
 */
function serpentineZ(aislesX: readonly number[], startDir: 1 | -1, out: Point[]) {
  let dir = startDir
  const pt = (x: number, z: number): Point => [x, floorY(x, z), z]
  for (let i = 0; i < aislesX.length; i++) {
    const x = aislesX[i]
    const z0 = dir > 0 ? Z_BACK : Z_FRONT
    const z1 = dir > 0 ? Z_FRONT : Z_BACK
    const entry = i === 0 ? z0 : z0 + dir * CH
    const exit = i === aislesX.length - 1 ? z1 : z1 - dir * CH
    out.push(pt(x, entry), pt(x, exit))
    if (i < aislesX.length - 1) {
      const x2 = aislesX[i + 1]
      const dx = Math.sign(x2 - x)
      const cx = Math.min(CH, Math.abs(x2 - x) * 0.45)
      out.push(pt(x + dx * cx, z1), pt(x2 - dx * cx, z1))
    }
    dir = -dir as 1 | -1
  }
}

// 五条纵向画廊（间距 0.88 m > 0.75 m，z ∈ [-2.25, +3.72] 距供案留足 1.54 m 净空）：
// slot=0 在前 2.2 秒由中左廊前行至大门前 (z=+3.72) 折入中轴御道（x = +0.55，+z → −z），
// 在 z=+3.6 → +0.5 完整 3.1 m（~2.0 s）中轴景深内一次性同框：
// 莲花红毯中央大纹 + z=-1.85/ly=3.40 发光鎏金浑天双环 + 八角藻井 + 完整宋画青绿照壁；
// 且在中轴 z=+2.2 切 C 环绕时，相机自然退至 z=+3.7 门内开阔处，完整拍到主角背影 + 莲毯 + 金环 + 照壁！
const path: Point[] = []
serpentineZ([-2.97, -2.09, -1.21, -0.33, 0.55], -1, path)
// 末条停在 (0.55, -2.25)，沿 z=-2.40 远绕供案顺接右梯底 (3.58, -3.35)
path.push(
  [1.45, floorY(1.45, -2.42), -2.42],
  [2.45, floorY(2.45, -2.72), -2.72],
  [3.12, floorY(3.12, -3.18), -3.18],
)
const stairBaseIdx = path.length
path.push([s.x, floorY(s.x, s.back), s.back], [s.x, s.high, s.front])
const terraceIdx = path.length
// 二楼观澜平座微弧：中央无遮挡全景开间（x ∈ [-0.65, +0.65]）贴栏前探至 z = 3.74（仅距前柱线 0.19 m），
// 令左右两侧 x = ±1.167 檐柱彻底落出相机 65° 视场之外，100% 消灭黑点阵遮挡柱！
path.push(
  [s.x, s.high, 2.82],
  [2.55, s.high, 3.05],
  [1.25, s.high, 3.25],
  [0.65, s.high, 3.72],
  [0, s.high, 3.75],
  [-0.65, s.high, 3.72],
  [-1.25, s.high, 3.25],
  [-2.55, s.high, 3.05],
  [-s.x, s.high, 2.82],
  [-s.x, s.high, s.front],
)
const descentIdx = path.length
path.push(
  [-s.x, floorY(-s.x, s.back), s.back],
  [-2.92, floorY(-2.92, -3.12), -3.12],
  [-2.78, floorY(-2.78, -2.65), -2.65],
)
serpentineZ([-2.78, -1.68, -0.58, 0.52], 1, path)

const ends = [0]
for (let i = 1; i < path.length; i++) {
  const a = path[i - 1], b = path[i]
  ends.push(ends[i - 1] + Math.hypot(b[0] - a[0], (b[1] - a[1]) * height, b[2] - a[2]))
}
const length = ends[ends.length - 1]
const A1 = ends[stairBaseIdx]
const A2 = ends[terraceIdx - 1]
// 慢速段集中在二楼平座横陈全景段（进出拐角前恢复全速，拐角始终保持安全人距）。
const T0 = ends[terraceIdx + 1] + 0.15
const T1 = ends[terraceIdx + 7] - 0.85
const A3 = ends[terraceIdx + 9]
const A4 = ends[descentIdx]
const hallC = Math.cos(HALL_YAW), hallS = Math.sin(HALL_YAW)

// ── 非线性时间映射：只在二楼平座放慢到约 1.15 m/s，其余匀速 ──────────────
const train = (CAPACITY - 1) * spacing
const moveLen = length - train
const V_TERRACE = 1.46
const RAMP = 0.45
const smooth = (x: number) => x * x * (3 - 2 * x)
function slowW(d: number) {
  if (d <= T0 || d >= T1) return 0
  if (d < T0 + RAMP) return smooth((d - T0) / RAMP)
  if (d > T1 - RAMP) return smooth((T1 - d) / RAMP)
  return 1
}
function windowTime(v0: number) {
  let t = (moveLen - (T1 - T0)) / v0
  const n = 400
  for (let i = 0; i < n; i++) {
    const d = T0 + (i + 0.5) * (T1 - T0) / n
    t += (T1 - T0) / n / (v0 + (V_TERRACE - v0) * slowW(d))
  }
  return t
}
let lo = V_TERRACE + 0.01, hi = 5
for (let i = 0; i < 60; i++) {
  const mid = (lo + hi) / 2
  if (windowTime(mid) > duration) lo = mid
  else hi = mid
}
const v0 = (lo + hi) / 2
const speed = (d: number) => v0 + (V_TERRACE - v0) * slowW(d)
const TH = 0.05
const nT = Math.ceil(length / TH)
const tTab = new Float64Array(nT + 1)
for (let i = 0; i < nT; i++) {
  const d0 = i * TH, d1 = Math.min((i + 1) * TH, length)
  tTab[i + 1] = tTab[i] + (d1 - d0) / speed((d0 + d1) / 2)
}
function timeAt(d: number) {
  const f = Math.max(0, Math.min(nT, d / TH))
  const i = Math.min(nT - 1, Math.floor(f))
  return tTab[i] + (tTab[i + 1] - tTab[i]) * (f - i)
}
function invTime(t: number) {
  if (t <= 0) return 0
  if (t >= tTab[nT]) return length
  let a = 0, b = nT
  while (b - a > 1) {
    const m = (a + b) >> 1
    if (tTab[m] <= t) a = m
    else b = m
  }
  return (a + (t - tTab[a]) / (tTab[a + 1] - tTab[a])) * TH
}
const slotPhase = Array.from({ length: CAPACITY }, (_, slot) => timeAt(train - slot * spacing))
function distanceOf(slot: number, rideT: number, stage?: string) {
  if (stage === 'landed' || rideT >= duration) return length - slot * spacing
  if (rideT <= 0) return train - slot * spacing
  return invTime(rideT + slotPhase[slot])
}

/** 走线取点（局部系，y 为 floorY 口径）写进 out；V2-RIDEPAX 零分配。 */
function sampleLocal(distance: number, out: { x: number; y: number; z: number }) {
  let i = 1
  while (i < ends.length - 1 && ends[i] < distance) i++
  const a = path[i - 1], b = path[i]
  const u = Math.max(0, Math.min(1, (distance - ends[i - 1]) / (ends[i] - ends[i - 1])))
  out.x = a[0] + (b[0] - a[0]) * u
  out.y = a[1] + (b[1] - a[1]) * u
  out.z = a[2] + (b[2] - a[2]) * u
  return out
}
function sample(distance: number, out: { x: number; y: number; z: number }) {
  sampleLocal(distance, out)
  const lx = out.x, lz = out.z
  out.x = site.x + lx * hallC + lz * hallS
  out.z = site.z - lx * hallS + lz * hallC
  out.y = floor + out.y * height + 1.6
  return out
}
const at = { x: 0, y: 0, z: 0 }
const atLoc = { x: 0, y: 0, z: 0 }
const aheadAt = { x: 0, y: 0, z: 0 }

// ── 电影级俯仰与透开间观湖转头 ───────────────────────────────────────────
// 首层仰角 +0.20（抵消 FIRST_DIP=0.08 后净仰 +0.12 rad ≈ +7°），令莲花红毯 + z=-1.55 发光浑天双环 + 照壁全幅 + 藻井四要素黄金同框
const BLENDS: ReadonlyArray<readonly [number, number, number]> = [
  [A1, 0.23, 0.24], [A2, 0.24, 0.08], [A3, 0.08, 0.14],
]
function pitchAt(d: number) {
  let p = d < A1 ? 0.23 : d < A2 ? 0.24 : d < A3 ? 0.08 : 0.14
  for (const [b, pl, pr] of BLENDS) {
    if (d > b - 0.6 && d < b + 0.6) p = pl + (pr - pl) * smooth((d - b + 0.6) / 1.2)
  }
  return p
}
function lakeW(d: number) {
  if (d <= A2 + 0.6 || d >= A3 - 0.6) return 0
  if (d < A2 + 1.6) return smooth(d - (A2 + 0.6))
  if (d > A3 - 1.6) return smooth((A3 - 0.6) - d)
  return 1
}

export const tourSeat: SeatFn = (_t, out, fwd, ctx) => {
  const slot = Math.max(0, Math.min(CAPACITY - 1, ctx?.slot ?? 0))
  const d = distanceOf(slot, ctx?.rideT ?? 0, ctx?.stage)
  sampleLocal(d, atLoc)
  const p = sample(d, at)
  const ahead = sample(d + LOOK_AHEAD, aheadAt)
  out.set(p.x, p.y, p.z)
  let ax = ahead.x - p.x, az = ahead.z - p.z
  if (Math.hypot(ax, az) < 0.3) {
    const behind = sample(d - 0.65, aheadAt)
    ax = p.x - behind.x
    az = p.z - behind.z
  }
  const an = Math.hypot(ax, az) || 1
  const view = lakeW(d)
  // 平座朝向瞄准中央开间前方 (0, +9.0)：经过 x=±1.167 柱时斜穿开间，中央开间 z=3.74 正对灵湖 0 点阵
  const tlx = -atLoc.x * 1.15
  const tlz = 9.0 - atLoc.z
  const tln = Math.hypot(tlx, tlz) || 1
  const lxDir = tlx / tln
  const lzDir = tlz / tln
  const lakeAimX = lxDir * hallC + lzDir * hallS
  const lakeAimZ = -lxDir * hallS + lzDir * hallC
  let hx = ax / an * (1 - view) + lakeAimX * view
  let hz = az / an * (1 - view) + lakeAimZ * view
  const hn = Math.hypot(hx, hz) || 1
  hx /= hn
  hz /= hn
  fwd.set(hx, pitchAt(d), hz)
  return true
}

// ── 演出阶段同步（index.ts / scene.ts 用） ──────────────────────────────
export type FumanChapter = 'atrium' | 'ascend' | 'terrace' | 'descend' | 'return'
export interface FumanPhaseInfo {
  readonly chapter: FumanChapter
  readonly progress: number
  readonly localX: number
  readonly localY: number
  readonly localZ: number
  readonly viewLake: number
}
const phaseLocal = { x: 0, y: 0, z: 0 }
const CHAPTERS: ReadonlyArray<readonly [number, number, FumanChapter]> = [
  [0, A1, 'atrium'], [A1, A2, 'ascend'], [A2, A3, 'terrace'], [A3, A4, 'descend'], [A4, length, 'return'],
]
export function fumanPhaseAt(slot: number, rideT: number, stage?: string): FumanPhaseInfo {
  const s0 = Math.max(0, Math.min(CAPACITY - 1, slot))
  const d = distanceOf(s0, rideT, stage)
  sampleLocal(d, phaseLocal)
  let chapter: FumanChapter = 'return'
  let progress = 1
  for (const [a, b, name] of CHAPTERS) {
    if (d <= b || name === 'return') {
      chapter = name
      progress = Math.max(0, Math.min(1, (d - a) / (b - a)))
      break
    }
  }
  return { chapter, progress, localX: phaseLocal.x, localY: phaseLocal.y, localZ: phaseLocal.z, viewLake: lakeW(d) }
}
/** 局部坐标 → 世界坐标（与建筑 / 精装组件零误差对齐；ly 为 floorY 口径）。 */
export function fumanLocalToWorld(lx: number, ly: number, lz: number, out?: THREE.Vector3): THREE.Vector3 {
  const v = out ?? new THREE.Vector3()
  v.set(site.x + lx * hallC + lz * hallS, floor + ly * height, site.z - lx * hallS + lz * hallC)
  return v
}
