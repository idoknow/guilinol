/**
 * 神马影院（china.shenma）分座与进出场走位（V1 乘坐流程 `ctx.slot` → 第几排第几座）：片区 lands/china/rides.ts 用它替换原单座 registerSeat。
 *
 * - 座表：5 排阶梯座 × 每排 10 座 = 50 座（capacity 48）。按「中间排、中间座先坐」排座序，同批 NPC / 玩家各占一座。
 * - 本趟时间表（框架非大设施乘坐 RIDE_S = rideDuration(120) = 40 s，ctx.rideT 计时）：
 *   进场走位（上客点 → 正门踏步 → 正门 → 后横道 → 侧走道 → 本排 → 坐下）→ 看片（4D 抖动节拍）→ 散场走位（本排 → 东侧走道 → 侧出口门 → 门外台基）。
 *   停稳（landed）就站在侧出口门外台基上，F 离座后框架直线过渡到下客点（侧出口踏步下），全程不穿墙、不瞬移。
 * - 每个 slot 自带走位状态（同批多人各走各的，不再共用一个 t-last>3 计时器互相打断）。
 * - 坐标：影院局部（片区 shenma() 的 place 系，y = 离 place 底面高）；plat = place 局部 → 世界。
 */
import * as THREE from 'three'
import type { SeatCtx, SeatFn } from '../../life/seats.ts'
import { rideDuration } from '../../play/ride-flow.ts'

export type XZ = readonly [number, number]

/** 影厅几何（片区 shenma() 同名量的镜像，由片区传入，不在这里写死）。 */
export interface ShenmaHall {
  /** 台基顶高。 */
  readonly Y0: number
  /** 正立面外皮 z、正门踏步起点 z（踏步向 +z 下到地面）。 */
  readonly zF: number
  readonly zP: number
  /** 侧出口门中心 x。 */
  readonly xE: number
  /** 第 0 排前沿 z、排宽（座椅总长 = rowW − 0.4）。 */
  readonly row0: number
  readonly rowW: number
  /** 银幕中心高、银幕面 z。 */
  readonly sy: number
  readonly zbi: number
}

export const ROWS = 5
export const PER_ROW = 10
export const SEATS = ROWS * PER_ROW
/** 本趟乘坐秒数（框架 rideDuration(cycleS 120)）。 */
export const RIDE_S = rideDuration(120)
/** 排深 / 每排抬高。 */
const ROW_D = 1.2
const ROW_RISE = 0.3
/** 站立 / 坐姿眼高（坐姿 = 座面 0.54 + 0.75）。 */
const EYE_M = 1.6
const SIT_EYE = 1.29
/** 走道 x（侧墙内 8.64 与座排端 6.2 之间，偏墙走：离座排端 1.7 m，手机窄屏侧看座排端不压过 1/4 屏）、进排点 x、后横道 z（离正立面）。 */
const AISLE_X = 7.9
/**
 * 侧走道镜头抬高（米，V2-CAMFIX 第二段 A；只抬眼位折线 = 镜头，人仍按走道地面走，同惊涛骇浪 eyeY 先例）：
 * 座排后高前低（每排 +0.3 m），后横道拐进侧走道时后两排椅背高过平地眼位 0.5 m，手机第一视角座排端像一堵红墙占右半屏；抬到椅背顶以上看座排是斜面。
 */
const AISLE_LIFT = 0.45
/** 进场走位视线上抬（rad 量级，加在折线坡度项上）：看向银幕方向的高处，近处座排压到画面下沿。散场不抬（看出口门）。 */
const IN_LOOK_UP = 0.12
const ROW_IN_X = 6.0
const BACK_Z = 1.2
const WALK_MPS = 3.0
const MIN_S = 2
const IN_MAX_S = 12
const OUT_MAX_S = 9
/** 散场提前于框架落站的余量（秒）。 */
const OUT_PAD_S = 0.4
const LOOK_M = 1.5

/** 排序（中间排先）与座序（中间座先，左右交替）。 */
const ROW_ORDER = [2, 3, 1, 4, 0] as const
const COL_ORDER = [4, 5, 3, 6, 2, 7, 1, 8, 0, 9] as const

/** 第 slot 个入座的 (排, 座)：超出 50 回绕。 */
export function seatOf(slot: number): { row: number; col: number } {
  const k = ((Math.floor(slot) % SEATS) + SEATS) % SEATS
  return { row: ROW_ORDER[Math.floor(k / PER_ROW)], col: COL_ORDER[k % PER_ROW] }
}

/** 座 (row, col) 的局部座面中心 x、排前沿 z、排地面高。 */
export function seatLocal(h: ShenmaHall, row: number, col: number): { x: number; z0: number; fy: number } {
  const span = h.rowW - 0.4
  return { x: -span / 2 + ((col + 0.5) * span) / PER_ROW, z0: h.row0 + row * ROW_D, fy: h.Y0 + ROW_RISE * row }
}

/** 坐姿眼位（局部）。 */
export function seatEye(h: ShenmaHall, row: number, col: number): [number, number, number] {
  const s = seatLocal(h, row, col)
  return [s.x, s.fy + SIT_EYE, s.z0 + 0.75]
}

/** 散场站位（侧出口门外台基上，局部）。 */
export const outsideSpot = (h: ShenmaHall): [number, number, number] => [h.xE, h.Y0 + EYE_M, h.zF + 0.9]

type P3 = [number, number, number]

const dedupe = (pts: P3[]): P3[] => pts.filter((p, k) => k === 0 || Math.hypot(p[0] - pts[k - 1][0], p[1] - pts[k - 1][1], p[2] - pts[k - 1][2]) > 1e-3)

/** 进场折线（局部，y = 眼高）：上客点 (lx, lz) → 踏步脚 → 台基 → 正门 → 后横道 → 侧走道 → 本排 → 本座前 → 坐下。 */
export function walkInLocal(h: ShenmaHall, lx: number, lz: number, row: number, col: number): P3[] {
  const s = seatLocal(h, row, col)
  const side = col < PER_ROW / 2 ? -1 : 1
  const lane = s.z0 + 0.1
  const foot = h.zP + 2.05
  const bz = h.zF - BACK_Z
  return dedupe([
    [lx, EYE_M, lz],
    [Math.max(-2.4, Math.min(2.4, lx)), EYE_M, Math.max(foot, Math.min(lz, foot + 0.6))],
    [Math.max(-0.8, Math.min(0.8, lx)) * 0.5, h.Y0 + EYE_M, h.zP - 0.1],
    [0, h.Y0 + EYE_M, h.zF + 0.4],
    [0, h.Y0 + EYE_M, bz],
    [side * AISLE_X, h.Y0 + EYE_M + AISLE_LIFT, bz],
    [side * AISLE_X, h.Y0 + EYE_M + AISLE_LIFT, lane],
    [side * ROW_IN_X, s.fy + EYE_M, lane],
    [s.x, s.fy + EYE_M, lane],
    seatEye(h, row, col),
  ])
}

/** 散场折线（局部）：本座 → 起身 → 东侧（侧出口一侧）走道 → 侧出口门内 → 门外台基。 */
export function walkOutLocal(h: ShenmaHall, row: number, col: number): P3[] {
  const s = seatLocal(h, row, col)
  const lane = s.z0 + 0.1
  const side = Math.sign(h.xE) || 1
  return dedupe([
    seatEye(h, row, col),
    [s.x, s.fy + EYE_M, lane],
    [side * ROW_IN_X, s.fy + EYE_M, lane],
    [h.xE, h.Y0 + EYE_M, lane],
    [h.xE, h.Y0 + EYE_M, h.zF - 0.7],
    outsideSpot(h),
  ])
}

/** 4D 座椅震动节拍（看片段 rideT 秒）：[起, 长, 强度]。 */
export const SHAKE_BEATS: readonly (readonly [number, number, number])[] = [
  [16.5, 1.4, 1],
  [22.0, 0.9, 0.6],
  [27.5, 1.8, 1.2],
]

/** 4D 抖动（局部米）：节拍内包络 sin，节拍外 0。 */
export function shakeAt(rideT: number, out: THREE.Vector3): THREE.Vector3 {
  out.set(0, 0, 0)
  for (const [t0, d, k] of SHAKE_BEATS) {
    const u = (rideT - t0) / d
    if (u < 0 || u > 1) continue
    const env = Math.sin(Math.PI * u) * k
    out.set(Math.sin(rideT * 31) * 0.018 * env, Math.sin(rideT * 43) * 0.03 * env, Math.sin(rideT * 27) * 0.012 * env)
  }
  return out
}

interface Walk {
  path: THREE.Vector3[]
  cum: number[]
  len: number
  t0: number
  dur: number
}

const smooth = (x: number) => x * x * (3 - 2 * x)

function makeWalk(pts: readonly P3[], plat: THREE.Matrix4, t0: number, maxS: number): Walk {
  const path = pts.map(([x, y, z]) => new THREE.Vector3(x, y, z).applyMatrix4(plat))
  const cum = [0]
  for (let k = 1; k < path.length; k++) cum.push(cum[k - 1] + path[k].distanceTo(path[k - 1]))
  const len = cum[cum.length - 1]
  return { path, cum, len, t0, dur: Math.min(maxS, Math.max(MIN_S, len / WALK_MPS)) }
}

function pointAt(w: Walk, s: number, out: THREE.Vector3): THREE.Vector3 {
  const p = w.path
  if (s <= 0) return out.copy(p[0])
  for (let i = 1; i < p.length; i++) {
    if (s <= w.cum[i]) return out.lerpVectors(p[i - 1], p[i], (s - w.cum[i - 1]) / Math.max(1e-6, w.cum[i] - w.cum[i - 1]))
  }
  return out.copy(p[p.length - 1])
}

/** 沿走位取眼位与视线（视线看前方 LOOK_M、末段转向 endF）；返回走完没有。 */
function walkPose(w: Walk, t: number, out: THREE.Vector3, fwd: THREE.Vector3, endF: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3, lookUp = 0): boolean {
  const tau = Math.min(1, Math.max(0, (t - w.t0) / w.dur))
  const u = 0.5 * tau + 0.5 * smooth(tau)
  const s = u * w.len
  pointAt(w, s, out)
  pointAt(w, Math.min(w.len, s + LOOK_M), a)
  a.sub(pointAt(w, s, b))
  const h = Math.hypot(a.x, a.z)
  const dir = h > 1e-4 ? b.set(a.x / h, THREE.MathUtils.clamp(a.y / h, -0.3, 0.4) * 0.5 - 0.06 + lookUp, a.z / h).normalize() : b.copy(endF)
  const k = THREE.MathUtils.clamp((w.len - s) / LOOK_M, 0, 1)
  fwd.copy(endF).multiplyScalar(1 - k).addScaledVector(dir, k).normalize()
  return tau >= 1
}

interface SlotState {
  row: number
  col: number
  inW: Walk | null
  outW: Walk | null
  lastT: number
  stage: SeatCtx['stage']
}

/** 片区登记用：plat = 影院 place 局部 → 世界；load = 上座点世界 xz（null = 直接贴座，单测 / 旧流程）。 */
export function shenmaSeat(h: ShenmaHall, plat: THREE.Matrix4, load: XZ | null): SeatFn {
  const inv = plat.clone().invert()
  const slots = new Map<number, SlotState>()
  const eye = new THREE.Vector3()
  const look = new THREE.Vector3()
  const outF = new THREE.Vector3()
  const sh = new THREE.Vector3()
  const a = new THREE.Vector3()
  const b = new THREE.Vector3()
  const lp = new THREE.Vector3()
  const screen = new THREE.Vector3(0, h.sy - 0.4, h.zbi).applyMatrix4(plat)
  const op = outsideSpot(h)
  const outsideW = new THREE.Vector3(op[0], op[1], op[2]).applyMatrix4(plat)
  outF.set(0, -0.08, 1).transformDirection(plat)

  return (t, seat, fwd, ctx) => {
    const stage = ctx?.stage ?? 'ride'
    const slot = ctx?.slot ?? 0
    const rideT = ctx?.rideT ?? 0
    let st = slots.get(slot)
    // 新一趟：上一次停在 landed / 隔了很久 / 换了座号
    const fresh = !st || (stage === 'seating' && st.stage !== 'seating') || t - st.lastT > 3 || t < st.lastT
    if (fresh) {
      const { row, col } = seatOf(slot)
      st = { row, col, inW: null, outW: null, lastT: t, stage }
      if (load && stage !== 'landed') {
        lp.set(load[0], 0, load[1]).applyMatrix4(inv)
        st.inW = makeWalk(walkInLocal(h, lp.x, lp.z, row, col), plat, t - (stage === 'ride' ? rideT : 0), IN_MAX_S)
      }
      slots.set(slot, st)
    }
    const s = st!
    s.lastT = t
    s.stage = stage
    const e = seatEye(h, s.row, s.col)
    eye.set(e[0], e[1], e[2]).applyMatrix4(plat)
    look.subVectors(screen, eye).normalize()

    if (stage === 'landed') {
      seat.copy(outsideW)
      fwd.copy(outF)
      return true
    }
    // 散场：按 rideT 倒排，落站前走到侧出口门外
    if (stage === 'ride') {
      if (!s.outW) {
        const w = makeWalk(walkOutLocal(h, s.row, s.col), plat, 0, OUT_MAX_S)
        w.t0 = t - rideT + RIDE_S - OUT_PAD_S - w.dur
        s.outW = w
      }
      if (t >= s.outW.t0) {
        walkPose(s.outW, t, seat, fwd, outF, a, b)
        if (ctx) ctx.pose = 'walk'
        return true
      }
    }
    if (s.inW && !walkPose(s.inW, t, seat, fwd, look, a, b, IN_LOOK_UP)) {
      if (ctx) ctx.pose = 'walk'
      return true
    }
    s.inW = null
    seat.copy(eye)
    fwd.copy(look)
    if (stage === 'ride') {
      shakeAt(rideT, sh)
      seat.add(sh)
      fwd.x += sh.x * 0.6
      fwd.y += sh.y * 0.6
      fwd.normalize()
    }
    return true
  }
}
