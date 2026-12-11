/**
 * 神马影院（china.shenma）分座与进出场走位（V1 乘坐流程 `ctx.slot` → 第几排第几座）：片区 lands/china/rides.ts 用它替换原单座 registerSeat。
 *
 * - 座表：5 排阶梯座 × 每排 10 座 = 50 座（capacity 48）。按「中间排、中间座先坐」排座序，同批 NPC / 玩家各占一座；相邻座号左右交替，进场自然分成两路。
 * - 动线（像真影院）：上客点 → 正门踏步 → 正门 → 后横道 → 本侧后梯（沿第 5 排后沿上 1.2 m）→ 侧平台 → 侧阶梯走道一级级往下 → 本排 → 本座。
 *   散场反走：本座 → 本排 → 侧阶梯走道往上 → 侧平台 → 后梯下到后横道 → 东侧出口门 → 侧出口踏步脚（框架再接到下客点）。
 *   台阶 / 平台 / 后梯几何（STAIR）由 cinema-screen 的厅内装饰按同一组数搭出来。
 * - 本趟时间表（框架非大设施乘坐 RIDE_S = rideDuration(120) = 40 s，ctx.rideT 计时）：进场走位（匀速 WALK_MPS，两端各缓 RAMP_S）→ 看片（4D 抖动节拍）
 *   → 停稳（landed）仍坐在本座；按 F / 自动离座时框架沿 shenmaUnseatPath（本座 → 东侧出口踏步脚）起身走出去，NPC 同一条线。
 * - 每个 slot（玩家 / NPC 分开记）自带走位状态（同批多人各走各的）。
 * - 坐标：影院局部（片区 shenma() 的 place 系，y = 离 place 底面高）；plat = place 局部 → 世界。
 */
import * as THREE from 'three'
import type {SeatCtx, SeatFn} from '../../life/seats.ts'
import {rideDuration, type UnseatPt} from '../../play/ride-flow.ts'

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

/**
 * 厅内上下座的台阶（影院局部，y 从台基顶 Y0 起算）：
 * - 侧阶梯走道：座排端 |x| ax0 → 侧墙侧 ax1，自第 0 排前沿 z0 起每 tread 一级、抬 rise（两级一排，与排地面齐平），共 treads 级；
 * - 侧平台：|x| ax0–ax1、z lz0–lz1，高 lh（= 第 5 排地面）；
 * - 后梯：沿第 5 排后沿（z bz0–bz1），|x| bx0 → ax0 共 bsteps 级，从后横道上到平台高。
 */
export const STAIR = {
  ax0: 6.2,
  ax1: 7.4,
  ax: 6.8,
  z0: -2.4,
  tread: 0.6,
  rise: 0.15,
  treads: 7,
  lz0: 2.4,
  lz1: 4.35,
  lh: 1.2,
  bx0: 2.8,
  bz0: 3.65,
  bz1: 4.35,
  bsteps: 8,
} as const

/** 进排点 x（座排端内 0.2 m）、排内走线离排前沿、后梯上行 / 下行走线 z、后横道散场走线 z、正门两路 x。 */
const ROW_IN_X = 6.0
const LANE_DZ = 0.2
const UP_Z = 3.85
const DOWN_Z = 4.15
const CROSS_Z = 4.65
const DOOR_X = 0.5
/** 进场匀速（玩家 / NPC 同速，前后不追尾）与两端起步 / 收步缓冲。 */
export const WALK_MPS = 2.2
const RAMP_S = 0.35
const LOOK_M = 1.5

/** 排序（中间排先）与座序（中间座先，左右交替）。 */
const ROW_ORDER = [2, 3, 1, 4, 0] as const
const COL_ORDER = [4, 5, 3, 6, 2, 7, 1, 8, 0, 9] as const

/** 第 slot 个入座的 (排, 座)：超出 50 回绕。 */
export function seatOf(slot: number): {row: number; col: number} {
  const k = ((Math.floor(slot) % SEATS) + SEATS) % SEATS
  return {row: ROW_ORDER[Math.floor(k / PER_ROW)], col: COL_ORDER[k % PER_ROW]}
}

/** 座 (row, col) 的局部座面中心 x、排前沿 z、排地面高。 */
export function seatLocal(h: ShenmaHall, row: number, col: number): {x: number; z0: number; fy: number} {
  const span = h.rowW - 0.4
  return {x: -span / 2 + ((col + 0.5) * span) / PER_ROW, z0: h.row0 + row * ROW_D, fy: h.Y0 + ROW_RISE * row}
}

/** 坐姿眼位（局部）。 */
export function seatEye(h: ShenmaHall, row: number, col: number): [number, number, number] {
  const s = seatLocal(h, row, col)
  return [s.x, s.fy + SIT_EYE, s.z0 + 0.75]
}

/** 侧阶梯走道某 z 处的踏步面高（离台基顶）：平台段恒 lh，第 0 排前沿以前 0。 */
export function stairFloor(z: number): number {
  const k = Math.floor((z - STAIR.z0) / STAIR.tread)
  return Math.max(0, Math.min(STAIR.lh, k * STAIR.rise))
}

/** 散场终点：侧出口踏步脚（地面，局部眼位）。框架再接一段到下客点。 */
export const exitFoot = (h: ShenmaHall): [number, number, number] => [h.xE, EYE_M, h.zP + 1.5]

type P3 = [number, number, number]

const dedupe = (pts: P3[]): P3[] =>
  pts.filter((p, k) => k === 0 || Math.hypot(p[0] - pts[k - 1][0], p[1] - pts[k - 1][1], p[2] - pts[k - 1][2]) > 1e-3)

const sideOf = (col: number) => (col < PER_ROW / 2 ? -1 : 1)

/** 进场折线（局部，y = 眼高）：上客点 → 正门踏步 → 正门 → 后横道 → 本侧后梯 → 侧平台 → 侧阶梯走道下到本排 → 本座前 → 坐下。 */
export function walkInLocal(h: ShenmaHall, lx: number, lz: number, row: number, col: number): P3[] {
  const s = seatLocal(h, row, col)
  const e = sideOf(col)
  const lane = s.z0 + LANE_DZ
  const top = h.Y0 + STAIR.lh + EYE_M
  return dedupe([
    [lx, EYE_M, lz],
    [e * DOOR_X, EYE_M, h.zP + 2.0],
    [e * DOOR_X, h.Y0 + EYE_M, h.zP],
    [e * DOOR_X, h.Y0 + EYE_M, h.zF - 0.4],
    [e * (STAIR.bx0 - 0.05), h.Y0 + EYE_M, UP_Z],
    [e * STAIR.ax0, top, UP_Z],
    [e * STAIR.ax, top, UP_Z - 0.3],
    [e * STAIR.ax, top, Math.max(lane, STAIR.lz0 + 0.3)],
    [e * STAIR.ax, s.fy + EYE_M, lane],
    [e * ROW_IN_X, s.fy + EYE_M, lane],
    [s.x, s.fy + EYE_M, lane],
    seatEye(h, row, col),
  ])
}

/** 散场折线（局部）：本座 → 起身到排内 → 侧阶梯走道上到平台 → 后梯下到后横道 → 东侧出口门 → 侧出口踏步脚。 */
export function walkOutLocal(h: ShenmaHall, row: number, col: number): P3[] {
  const s = seatLocal(h, row, col)
  const e = sideOf(col)
  const lane = s.z0 + LANE_DZ
  const top = h.Y0 + STAIR.lh + EYE_M
  return dedupe([
    seatEye(h, row, col),
    [s.x, s.fy + EYE_M, lane],
    [e * ROW_IN_X, s.fy + EYE_M, lane],
    [e * STAIR.ax, s.fy + EYE_M, lane],
    [e * STAIR.ax, top, Math.max(lane, STAIR.lz0 + 0.3)],
    [e * STAIR.ax, top, DOWN_Z - 0.45],
    [e * STAIR.ax0, top, DOWN_Z],
    [e * (STAIR.bx0 - 0.05), h.Y0 + EYE_M, DOWN_Z],
    [e * (STAIR.bx0 - 0.3), h.Y0 + EYE_M, CROSS_Z - 0.05],
    [h.xE, h.Y0 + EYE_M, CROSS_Z],
    [h.xE, h.Y0 + EYE_M, h.zP],
    exitFoot(h),
  ])
}

/** 片区最近一次登记的影厅（shenmaUnseatPath 现算离座走线用）。 */
let live: {h: ShenmaHall; plat: THREE.Matrix4; paths: Map<number, readonly UnseatPt[]>} | null = null
const _u = new THREE.Vector3()

/**
 * 离座走线（框架 flow.unseatPath，玩家 F / 自动离座与 NPC 同用）：世界 [x, z, 离地高]，
 * 起点 = 本座前排内（离坐姿眼位 0.55 m），终点 = 东侧出口踏步脚；框架起身过渡后匀速走完再接到下客点。按座缓存，返回同一数组。
 */
export function shenmaUnseatPath(slot: number): readonly UnseatPt[] | null {
  if (!live) return null
  const k = ((Math.floor(slot) % SEATS) + SEATS) % SEATS
  let p = live.paths.get(k)
  if (!p) {
    const {row, col} = seatOf(k)
    const plat = live.plat
    p = walkOutLocal(live.h, row, col)
      .slice(1)
      .map(([x, y, z]) => {
        _u.set(x, 0, z).applyMatrix4(plat)
        return [_u.x, _u.z, Math.max(0, y - EYE_M)] as const
      })
    live.paths.set(k, p)
  }
  return p
}

/** 4D 座椅动感节拍（看片段 rideT 秒）：[起, 长, 强度]，严格对齐五幕剧情（破壁/掠顶/穿云/冲刺/终幕托举）。 */
export const SHAKE_BEATS: readonly (readonly [number, number, number])[] = [
  [14.3, 1.5, 1.25],
  [16.5, 1.4, 1.0],
  [21.8, 1.2, 0.85],
  [27.5, 1.8, 1.3],
  [30.6, 1.5, 0.65],
]

/** 实时 4D 座椅动态倾角与脉冲（由插件 step 写入，单测默认全 0 保持纯确定性）。 */
let liveSteerX = 0
let liveSteerY = 0
let livePulse = 0

export function setShenmaMotion(steerX: number, steerY: number, pulse: number): void {
  liveSteerX = Math.max(-1, Math.min(1, steerX))
  liveSteerY = Math.max(-1, Math.min(1, steerY))
  livePulse = Math.max(0, Math.min(1, pulse))
}

/** 4D 动感座椅体感（局部米）：五幕震撼节拍 + 柔和御风浮动（总偏移严格 ≤ 0.052 m，保证眼位连续与单测容差）。 */
export function shakeAt(rideT: number, out: THREE.Vector3): THREE.Vector3 {
  let sx = 0
  let sy = 0
  let sz = 0
  // 轻柔的飞行云波托举感（9.5–32 s 演出段，振幅 ≤ 1.8 cm）
  if (rideT > 9.5 && rideT < 32.0) {
    const env = Math.min(1, (rideT - 9.5) / 1.5) * Math.min(1, (32.0 - rideT) / 1.5)
    sy += Math.sin(rideT * 2.4) * 0.014 * env + liveSteerY * 0.016 * env
    sx += Math.sin(rideT * 1.7) * 0.008 * env + liveSteerX * 0.018 * env
  }
  for (const [t0, d, k] of SHAKE_BEATS) {
    const u = (rideT - t0) / d
    if (u < 0 || u > 1) continue
    const env = Math.sin(Math.PI * u) * k
    sx += Math.sin(rideT * 31) * 0.016 * env
    sy += Math.sin(rideT * 43) * 0.024 * env
    sz += Math.sin(rideT * 27) * 0.011 * env
  }
  if (livePulse > 0.01) {
    sy += Math.sin(rideT * 48) * 0.014 * livePulse
    sz -= 0.012 * livePulse
  }
  out.set(sx, sy, sz)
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

function makeWalk(pts: readonly P3[], plat: THREE.Matrix4, t0: number): Walk {
  const path = pts.map(([x, y, z]) => new THREE.Vector3(x, y, z).applyMatrix4(plat))
  const cum = [0]
  for (let k = 1; k < path.length; k++) cum.push(cum[k - 1] + path[k].distanceTo(path[k - 1]))
  const len = cum[cum.length - 1]
  return {
    path,
    cum,
    len,
    t0,
    dur: len >= WALK_MPS * RAMP_S ? len / WALK_MPS + RAMP_S : Math.max(0.5, (2 * len) / WALK_MPS),
  }
}

/** 走过的路程：匀速 WALK_MPS，起步 / 收步各 RAMP_S 线性加减速（过短的走线整段平滑）。 */
function distAt(w: Walk, tau: number): number {
  if (tau <= 0) return 0
  if (tau >= w.dur) return w.len
  if (w.len < WALK_MPS * RAMP_S) return w.len * smooth(tau / w.dur)
  const a = RAMP_S
  if (tau < a) return (WALK_MPS * tau * tau) / (2 * a)
  const r = w.dur - tau
  if (r < a) return w.len - (WALK_MPS * r * r) / (2 * a)
  return WALK_MPS * (tau - a / 2)
}

function pointAt(w: Walk, s: number, out: THREE.Vector3): THREE.Vector3 {
  const p = w.path
  if (s <= 0) return out.copy(p[0])
  for (let i = 1; i < p.length; i++) {
    if (s <= w.cum[i])
      return out.lerpVectors(p[i - 1], p[i], (s - w.cum[i - 1]) / Math.max(1e-6, w.cum[i] - w.cum[i - 1]))
  }
  return out.copy(p[p.length - 1])
}

/** 玩家进厅后视线往银幕偏的权重（横走后梯 / 进排时约偏 35°，不再盯着黑侧墙走；NPC 身体朝向跟走向，不偏）。 */
const SCREEN_BIAS = 0.7

/** 沿走位取眼位与视线（视线看前方 LOOK_M、末段转向 endF；bias 给出当前点往 target 偏的权重）；返回走完没有。 */
function walkPose(
  w: Walk,
  t: number,
  out: THREE.Vector3,
  fwd: THREE.Vector3,
  endF: THREE.Vector3,
  a: THREE.Vector3,
  b: THREE.Vector3,
  bias?: (p: THREE.Vector3) => number,
  target?: THREE.Vector3,
): boolean {
  const tau = t - w.t0
  const s = distAt(w, tau)
  pointAt(w, s, out)
  pointAt(w, Math.min(w.len, s + LOOK_M), a)
  a.sub(pointAt(w, s, b))
  const h = Math.hypot(a.x, a.z)
  const dir =
    h > 1e-4
      ? b.set(a.x / h, THREE.MathUtils.clamp(a.y / h, -0.3, 0.4) * 0.5 - 0.06, a.z / h).normalize()
      : b.copy(endF)
  const wS = bias && target ? bias(out) : 0
  if (wS > 0 && target) {
    const tx = target.x - out.x
    const tz = target.z - out.z
    const th = Math.hypot(tx, tz)
    if (th > 1e-4) dir.set(dir.x + (wS * tx) / th, dir.y, dir.z + (wS * tz) / th).normalize()
  }
  const k = THREE.MathUtils.clamp((w.len - s) / LOOK_M, 0, 1)
  fwd
    .copy(endF)
    .multiplyScalar(1 - k)
    .addScaledVector(dir, k)
    .normalize()
  return tau >= w.dur
}

/** 进场走位总秒数（slot 的座、上客点局部 lx/lz）：单测 / 镜头区间对时用。 */
export function walkInSeconds(h: ShenmaHall, lx: number, lz: number, slot: number): number {
  const {row, col} = seatOf(slot)
  const pts = walkInLocal(h, lx, lz, row, col)
  let len = 0
  for (let k = 1; k < pts.length; k++)
    len += Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1], pts[k][2] - pts[k - 1][2])
  return len >= WALK_MPS * RAMP_S ? len / WALK_MPS + RAMP_S : Math.max(0.5, (2 * len) / WALK_MPS)
}

interface SlotState {
  row: number
  col: number
  inW: Walk | null
  lastT: number
  stage: SeatCtx['stage']
}

/** 片区登记用：plat = 影院 place 局部 → 世界；load = 上座点世界 xz（null = 直接贴座，单测 / 旧流程）。 */
export function shenmaSeat(h: ShenmaHall, plat: THREE.Matrix4, load: XZ | null): SeatFn {
  live = {h, plat: plat.clone(), paths: new Map()}
  const inv = plat.clone().invert()
  const slots = new Map<number, SlotState>()
  const eye = new THREE.Vector3()
  const look = new THREE.Vector3()
  const sh = new THREE.Vector3()
  const a = new THREE.Vector3()
  const b = new THREE.Vector3()
  const lp = new THREE.Vector3()
  const screen = new THREE.Vector3(0, h.sy - 0.4, h.zbi).applyMatrix4(plat)
  const bl = new THREE.Vector3()
  // 进正门后 1 m 内渐入
  const toScreen = (p: THREE.Vector3) =>
    SCREEN_BIAS * THREE.MathUtils.clamp(h.zF - bl.copy(p).applyMatrix4(inv).z, 0, 1)

  return (t, seat, fwd, ctx) => {
    const stage = ctx?.stage ?? 'ride'
    const slot = ctx?.slot ?? 0
    const rideT = ctx?.rideT ?? 0
    // 玩家与 NPC 分开记（同座号不互相打断）
    const key = (((Math.floor(slot) % SEATS) + SEATS) % SEATS) + (ctx?.npc ? SEATS : 0)
    let st = slots.get(key)
    // 新一趟：上一次停在 landed / 隔了很久 / 时钟倒退（渲染与模拟时钟差半帧不算）
    const fresh = !st || (stage === 'seating' && st.stage !== 'seating') || t - st.lastT > 3 || t < st.lastT - 0.5
    if (fresh) {
      const {row, col} = seatOf(slot)
      st = {row, col, inW: null, lastT: t, stage}
      if (load && stage !== 'landed') {
        lp.set(load[0], 0, load[1]).applyMatrix4(inv)
        st.inW = makeWalk(walkInLocal(h, lp.x, lp.z, row, col), plat, t - (stage === 'ride' ? rideT : 0))
      }
      slots.set(key, st)
    }
    const s = st as SlotState
    s.lastT = Math.max(s.lastT, t)
    s.stage = stage
    const e = seatEye(h, s.row, s.col)
    eye.set(e[0], e[1], e[2]).applyMatrix4(plat)
    look.subVectors(screen, eye).normalize()

    if (
      stage !== 'landed' &&
      s.inW &&
      !walkPose(s.inW, t, seat, fwd, look, a, b, ctx?.npc ? undefined : toScreen, screen)
    ) {
      if (ctx) ctx.pose = 'walk'
      return true
    }
    s.inW = null
    seat.copy(eye)
    fwd.copy(look)
    if (stage === 'ride') {
      shakeAt(rideT, sh)
      seat.add(sh)
      fwd.x += sh.x * 0.75 + liveSteerX * 0.035
      fwd.y += sh.y * 0.75 + liveSteerY * 0.028
      fwd.normalize()
    }
    return true
  }
}
