/**
 * 破浪过山车分座座位（V1 乘坐流程 `ctx.slot` → 具体车厢座）：片区 rides.ts 用它替换单座 rigSeat。
 *
 * - 座表：每节客车两座全给（V2-A 起不摆假人，座上是坐进来的人流游客）；前到后、外侧先站台侧后。0 号车外侧座 = 原相机座，仍是首座。
 *   （车头朝 +x 进站：站台侧座 = 乘客左手，外侧座 = 乘客右手。）实座 = 客车节数 × 2：双档都 COASTER_CARS = 8 节 = 16 座 = capacity 16
 *   （V2-A 线起移动档也挂满 8 节，部件同一个 partRig 合批 0 新增 DC；不再取模回绕叠座）。分组座位布局见 life/ride-groups.ts SEAT_LAYOUT。
 * - 上座（stage = seating）：不让框架直线插值穿台阶 / 站台栏，自带一条走位：上客点 → 东台阶（x 164，让开 x 162.5 立柱）→ 站台 → 沿台走到本车厢
 *   → 跨进座位；按自己的时钟在停站剩余时间内走完（≤ 2.4 m/s），走完贴在活座位上。
 * - 乘坐 / 落站：座位随车（部件矩阵 × 眼位）。
 */
import * as THREE from 'three'
import { COASTER_CYCLE, COASTER_DWELL } from '../../life/ride-phase.ts'
import type { SeatCtx, SeatFn } from '../../life/seats.ts'
import type { UnseatPt } from '../../play/ride-flow.ts'
import { groundHeight } from '../../terrain.ts'
import { COASTER_STATION_Y } from '../../lands/pacific/coaster-course.ts'
import flow from './flow.ts'

type V3 = readonly [number, number, number]

/** 客车节数（片区 lands/pacific/coaster.ts 按它挂车）：双档同 8 节，实座 16 = spec capacity 16（单测互锁）。 */
export const COASTER_CARS: Readonly<{ desk: number; mobile: number }> = { desk: 8, mobile: 8 }
type PoseFn = (t: number, i: number, out: THREE.Matrix4) => void

/** 站立眼高（flow-session STAND_EYE_M）。 */
const EYE_M = 1.6
/** 站台面（站台轨面 + 0.15，coaster.ts drawStation top）。 */
const DECK_Y = COASTER_STATION_Y + 0.15
/**
 * 入口台阶（V2 台阶互换后 = 东台阶，lands/pacific/coaster.ts drawStation x 163.2–164.8）：台阶脚 / 台阶顶 z，走位 x 164（台阶中线，离 x 162.5 立柱 1.5 m）。
 * 互换前入口在西台阶（x 156.5）、迷宫在东：引道与出口线必在西台阶脚交叉（dress/ENCL-PLAN「越界建议」）。
 */
const STAIR_Z0 = 79.4
const STAIR_Z1 = 83.95
const STAIR_X = 164
/** 站台上横走的 z（离北沿立柱 0.9 m）与靠车沿 z（黄线内）。 */
const DECK_WALK_Z = 84.9
const DECK_EDGE_Z = 86.9
/** 站台上斜走插点间距（m）：一段不跨过两根北沿立柱的间距（5.5 m）。 */
const DECK_STEP_M = 5
/** 上客点（flow.load 缺省时 = 台阶脚前）。 */
const LOAD: readonly [number, number] = flow.load ?? [164, 79.0]
/** 出口台阶（V2 互换后 = 西台阶，drawStation x 156.1–157.9、宽 1.8，台阶顶 z 83.95、台阶脚 z 79.4）：走位 x 156.5（让开台阶口 x 157 立柱）。 */
const EXIT_STAIR_X = 156.5
const EXIT_STAIR_TOP_Z = 83.95
const EXIT_STAIR_FOOT_Z = 79.4
/** 下客通道起点世界 xz：取 flow.unload（镜像 dress/enclosure 规划出的 exitPath[0]；单测 checkUnseat 互锁，围合改了单测会红）。 */
export const COASTER_UNSEAT_EXIT: readonly [number, number] | null = flow.unload ?? null
/** 走位限速与最短时长。 */
const WALK_MPS = 2.4
const MIN_DUR_S = 0.9
/** 末段 1.6 m 视线从走向过渡到座位视线（同段把相机抬高 flow.camera.eyeY 渐进加回）。 */
const LOOK_M = 1.6
/** 乘坐相机抬高量：走位时扣掉，相机仍在站立眼高。 */
const CAM_LIFT = flow.camera?.eyeY ?? 0
/**
 * 上座走位视线俯角（rad，V2-CAMFIX 第二段 B）：原式台阶上视线随坡上抬（最多 +0.145），镜头正对站台顶棚檐横板（上缘挡约 1/5）、
 * 站台上平视略俯 0.08 时左上是顶棚下的站牌背面（约 1/4）。改为只许俯、不许仰（坡度只取下坡分量），再统一俯 WALK_DIP。
 */
export const COASTER_WALK_DIP = 0.2

export interface SeatRef {
  /** 客车序号（0 = 紧跟机车那节）。 */
  readonly car: number
  /** −1 外侧座（远离站台，乘客右手）/ +1 站台侧座（乘客左手）。 */
  readonly e: -1 | 1
}

/** 座表：前到后、外侧先站台侧后（cars × 2 座）。 */
export function seatList(cars: number): SeatRef[] {
  const out: SeatRef[] = []
  for (let car = 0; car < cars; car++) out.push({ car, e: -1 }, { car, e: 1 })
  return out
}

/** slot → 座（按座表取模，同批多人依次分座）。 */
export const seatFor = (list: readonly SeatRef[], slot: number): SeatRef => list[((Math.floor(slot) % list.length) + list.length) % list.length]

/** 停站剩余秒（行驶中 = 0）。 */
export function dwellLeft(t: number): number {
  const c = ((t % COASTER_CYCLE) + COASTER_CYCLE) % COASTER_CYCLE
  return c < COASTER_DWELL ? COASTER_DWELL - c : 0
}

/**
 * 上座走位折线（世界 / 园区 root 系，y = 眼高）：上客点 → 台阶脚 → 台阶顶 → 站台横走线 → 斜走到本车厢正对的站台沿 → （外侧座先跨过站台侧座）→ 座位。
 * 东台阶在车头端、尾车离台阶 14 m：先横走再直角折向车沿，尾车要在 8 s 停站里快步 > 4.5 m/s；斜走省 ≈ 1.9 m（z 只增不减，离北沿立柱始终 ≥ 0.9 m）。
 * 斜走段按 DECK_STEP_M 插点。seat / rSeat = 目标座与同车站台侧座的眼位（停站时）。
 */
export function boardPath(seat: THREE.Vector3, rSeat: THREE.Vector3, outer: boolean): THREE.Vector3[] {
  const [lx, lz] = LOAD
  const deck = DECK_Y + EYE_M
  const pts = [
    new THREE.Vector3(lx, groundHeight(lx, lz) + EYE_M, lz),
    new THREE.Vector3(STAIR_X, Math.max(0, groundHeight(STAIR_X, STAIR_Z0 - 0.15)) + EYE_M, STAIR_Z0 - 0.15),
    new THREE.Vector3(STAIR_X, deck, STAIR_Z1),
    new THREE.Vector3(STAIR_X, deck, DECK_WALK_Z),
  ]
  const dx = seat.x - STAIR_X
  const dz = DECK_EDGE_Z - DECK_WALK_Z
  const n = Math.max(1, Math.ceil(Math.hypot(dx, dz) / DECK_STEP_M))
  for (let i = 1; i <= n; i++) pts.push(new THREE.Vector3(STAIR_X + (dx * i) / n, deck, DECK_WALK_Z + (dz * i) / n))
  if (outer) pts.push(new THREE.Vector3(rSeat.x, Math.max(rSeat.y, seat.y) + 0.15, rSeat.z))
  pts.push(seat.clone())
  // 去掉重合点（座位正对台阶时）
  return pts.filter((p, i) => i === 0 || p.distanceTo(pts[i - 1]) > 1e-3)
}

const smooth = (x: number) => x * x * (3 - 2 * x)

interface CoasterBound {
  readonly pose: PoseFn
  readonly list: readonly SeatRef[]
  readonly eye: V3
  lastT: number
  /** 玩家上座走位的脚下点（借角色摆位用；没在走 / 已坐稳返回 false）。 */
  foot?: (t: number, out: BoardFoot) => boolean
}

/**
 * 玩家上座走位此刻的脚下点（root 局部系）：k < 0 = 还在站台 / 台阶上走（x, y, z = 脚底，face = 走向），
 * 0 ≤ k < 1 = 从站台沿跨进车厢的进度（x, y, z = 站台沿脚底，借角色一侧自己插到座位）；speed = 沿线步速（m/s）。
 */
export interface BoardFoot {
  x: number
  y: number
  z: number
  face: number
  speed: number
  k: number
}

/** 最近一次 coasterSeat 登记的实例（片区每档只登记一次）。 */
let bound: CoasterBound | null = null

/** 已登记列车的只读姿态口（同目录特效 / 奇观采样部件矩阵用）；未登记返回 null。 */
export function getCoasterBound(): { readonly pose: PoseFn; readonly cars: number } | null {
  return bound ? { pose: bound.pose, cars: Math.round(bound.list.length / 2) } : null
}

/** 玩家上座走位脚下点（见 BoardFoot）；未登记 / 没在走返回 false。 */
export function coasterBoardFoot(t: number, out: BoardFoot): boolean {
  return bound?.foot ? bound.foot(t, out) : false
}

/** 采样列车部件姿态（0 = 机车，1… = 客车）；未登记返回 false 且不写 out。 */
export function sampleTrainPose(t: number, partIndex: number, out: THREE.Matrix4): boolean {
  if (!bound) return false
  bound.pose(t, partIndex, out)
  return true
}

/** 片区登记用：pose = 片区部件姿态（0 = 机车，1… = 客车），eye / look = 部件局部眼位与视线（外侧座，x 取绝对值按座翻号）。 */
export function coasterSeat(pose: PoseFn, cars: number, desk: boolean, eye: V3, look: V3): SeatFn {
  const list = seatList(cars)
  const m = new THREE.Matrix4()
  const live = new THREE.Vector3()
  const liveF = new THREE.Vector3()
  const rLive = new THREE.Vector3()
  const end0 = new THREE.Vector3()
  const a = new THREE.Vector3()
  const b = new THREE.Vector3()
  let path: THREE.Vector3[] | null = null
  let edgeOuter = false
  let cum: number[] = []
  let len = 0
  let t0 = 0
  let dur = 1
  let lastT = -1e9
  let lastStage: SeatCtx['stage'] | '' = ''

  const at = (ref: SeatRef, t: number, out: THREE.Vector3, f?: THREE.Vector3) => {
    pose(t, 1 + ref.car, m)
    out.set(ref.e * Math.abs(eye[0]), eye[1], eye[2]).applyMatrix4(m)
    if (f) f.set(look[0], look[1], look[2]).transformDirection(m)
  }
  /** 折线上弧长 s 处的点。 */
  const pointAt = (s: number, out: THREE.Vector3) => {
    const p = path!
    if (s <= 0) return out.copy(p[0])
    for (let i = 1; i < p.length; i++) {
      if (s <= cum[i]) {
        const k = (s - cum[i - 1]) / Math.max(1e-6, cum[i] - cum[i - 1])
        return out.lerpVectors(p[i - 1], p[i], k)
      }
    }
    return out.copy(p[p.length - 1])
  }
  const build = (t: number, ref: SeatRef) => {
    at(ref, t, end0)
    at({ car: ref.car, e: 1 }, t, rLive)
    path = boardPath(end0, rLive, ref.e < 0)
    edgeOuter = ref.e < 0
    cum = [0]
    for (let i = 1; i < path.length; i++) cum.push(cum[i - 1] + path[i].distanceTo(path[i - 1]))
    len = cum[cum.length - 1]
    t0 = t
    // 停站剩余时间里走完（留 0.5 s 坐稳）；剩得太少就快步，最快 4.5 m/s（发车后末段追上活座位）
    dur = Math.max(MIN_DUR_S, len / 4.5, Math.min(len / WALK_MPS, dwellLeft(t) - 0.5))
  }

  const state: CoasterBound = { pose, list, eye: [eye[0], eye[1], eye[2]], lastT: NaN }
  bound = state
  const fa = new THREE.Vector3()
  const fb = new THREE.Vector3()
  state.foot = (t, o) => {
    if (!path) return false
    const tau = (t - t0) / dur
    if (!(tau < 1)) return false
    const tc = Math.max(0, tau)
    const s = (0.5 * tc + 0.5 * smooth(tc)) * len
    o.speed = (len * (0.5 + 3 * tc * (1 - tc))) / dur
    // 站台沿 = 末段（外侧座多一段跨过站台侧座）之前的最后一个折线点
    const iEdge = Math.max(0, path.length - (edgeOuter ? 3 : 2))
    const sEdge = cum[iEdge]
    if (s < sEdge) {
      pointAt(s, fa)
      pointAt(Math.min(sEdge, s + 0.3), fb)
      o.k = -1
    } else {
      pointAt(sEdge, fa)
      fb.copy(fa).sub(path[Math.max(0, iEdge - 1)]).add(fa)
      o.k = Math.min(0.999, (s - sEdge) / Math.max(1e-3, len - sEdge))
    }
    o.x = fa.x
    o.y = fa.y - EYE_M
    o.z = fa.z
    if (Math.hypot(fb.x - fa.x, fb.z - fa.z) > 1e-4) o.face = Math.atan2(fb.x - fa.x, fb.z - fa.z)
    return true
  }

  return (t, seat, fwd, ctx) => {
    state.lastT = t
    const stage = ctx?.stage ?? 'ride'
    const ref = seatFor(list, ctx?.slot ?? 0)
    at(ref, t, live, liveF)
    // 替 NPC 读座（人群渲染，只在 ride 阶段）：走位状态只有一份是玩家的，不动它
    if (ctx?.npc) {
      seat.copy(live)
      fwd.copy(liveF)
      return true
    }
    if (stage === 'seating' && (lastStage !== 'seating' || !path || t - lastT > 1.5)) build(t, ref)
    if (stage === 'landed') path = null
    lastStage = stage
    lastT = t
    const tau = path ? (t - t0) / dur : 1
    if (!path || tau >= 1 || stage === 'landed' || (stage === 'ride' && live.distanceTo(end0) > 8)) {
      path = stage === 'seating' ? path : null
      seat.copy(live)
      fwd.copy(liveF)
      return true
    }
    const tc = Math.max(0, tau)
    const u = 0.5 * tc + 0.5 * smooth(tc)
    const s = u * len
    pointAt(s, seat)
    // 终点跟着活座位（停站时车不动，差值≈0；发车后追上）
    seat.addScaledVector(b.subVectors(live, end0), u)
    // 视线：前瞻 LOOK_M 的走向（水平为主、上台阶不抬头、统一略俯 COASTER_WALK_DIP），末段过渡到座位视线
    pointAt(Math.min(len, s + LOOK_M), a)
    a.sub(pointAt(s, b))
    const h = Math.hypot(a.x, a.z)
    const dir = h > 1e-4 ? b.set(a.x / h, Math.min(0, THREE.MathUtils.clamp(a.y / h, -0.3, 0.45) * 0.5) - COASTER_WALK_DIP, a.z / h) : b.copy(liveF)
    const w = THREE.MathUtils.clamp((len - s) / LOOK_M, 0, 1)
    fwd.copy(liveF).normalize().multiplyScalar(1 - w).addScaledVector(dir, w)
    // 坐下前相机不抬：扣掉 eyeY，末段跨进座位时渐进加回（角色此时已隐藏，只影响相机）
    seat.y -= CAM_LIFT * smooth(w)
    return true
  }
}

const deckH = (x: number, z: number): number => Math.max(0, DECK_Y - groundHeight(x, z))

/**
 * V2 离座走线：停站座位 → 站台沿 → 站台横走线 → 出口台阶口 → 台阶顶 → 台阶脚 → 出口通道起点。
 * t = 宿主此刻乘坐时钟（停站时刻），座位按它现算；缺省 = 渲染侧最近一次读座时刻 lastT（兼容旧调用 / 单测）。
 */
export function coasterUnseatPath(slot: number, t?: number): readonly UnseatPt[] | null {
  if (!bound) return null
  const tt = t ?? bound.lastT
  if (!Number.isFinite(slot) || !Number.isFinite(tt)) return null
  const e0 = COASTER_UNSEAT_EXIT
  if (!e0) return null
  const { pose, list, eye } = bound
  const ref = seatFor(list, slot)
  const m = new THREE.Matrix4()
  pose(tt, 1 + ref.car, m)
  const eyeW = new THREE.Vector3(ref.e * Math.abs(eye[0]), eye[1], eye[2]).applyMatrix4(m)
  const sx = eyeW.x
  const mid: readonly (readonly [number, number, number])[] = [
    [eyeW.x, eyeW.z, deckH(eyeW.x, eyeW.z)],
    [sx, DECK_EDGE_Z, deckH(sx, DECK_EDGE_Z)],
    [sx, DECK_WALK_Z, deckH(sx, DECK_WALK_Z)],
    [EXIT_STAIR_X, DECK_WALK_Z, deckH(EXIT_STAIR_X, DECK_WALK_Z)],
    [EXIT_STAIR_X, EXIT_STAIR_TOP_Z, deckH(EXIT_STAIR_X, EXIT_STAIR_TOP_Z)],
    [EXIT_STAIR_X, EXIT_STAIR_FOOT_Z, 0],
  ]
  const end: readonly [number, number, number] = [e0[0], e0[1], 0]
  const out: (readonly [number, number, number])[] = []
  for (const p of mid) {
    const prev = out[out.length - 1]
    if (!prev || Math.hypot(p[0] - prev[0], p[1] - prev[1]) >= 1e-3) out.push(p)
  }
  const prev = out[out.length - 1]
  if (!prev || Math.hypot(end[0] - prev[0], end[1] - prev[1]) >= 1e-3) out.push(end)
  else if (out.length > 1) out[out.length - 1] = end
  return out
}
