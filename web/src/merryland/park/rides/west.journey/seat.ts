/**
 * 梦幻旅程（west.journey）矿车编组 + 分座（V1 乘坐流程 `ctx.slot` → 具体车厢座）。
 *
 * - 编组：6 节 2×2 四座矿车 = 24 座（= spec capacity）。头车 = 片区 rides.ts 的运转层骨（rideBone），
 *   后 5 节由插件 index.ts 画（同一份 drawCart 几何，逐帧改顶点，乘坐时才显示）。车距按轨道弧长 GAP。
 * - 停站：编组停在 A 道（入口门 / 出口门背后那条），头车贴出口门、尾车过入口门；进门就看见整列车。
 * - 发车：本机玩家坐好（走位走完）才发车，按 journeyCart 的速度曲线（含五幕减速）走完一整圈，
 *   在框架乘坐时长 RIDE_S 内回到停站点 → 落站与发车同一位置，全程连续。没人坐时整列停站。
 * - 上座走位（stage = seating）：上客点 → 入口门外 → 门内 → 沿车道与墙之间的走道 → 跨进本座（不穿墙）。
 * - NPC（ctx.npc）：只读活座位不碰玩家走位与发车计时；journeyNpcWalk 给停站位姿下的上下座走线；
 *   玩家发车等同班 NPC 走完坐好（npcBoardEnd）。没有玩家时编组停站，NPC 坐在停站车里按框架时长乘坐
 *   （玩家这一趟里 rideMovingHook 报在开：NPC 不新上座、落站不起身；遗留：起身 0.5 s 过渡内恰逢发车会被车带偏一点）。
 */
import * as THREE from 'three'
import { JOURNEY_CYCLE, journeyCart } from '../../life/ride-phase.ts'
import type { SeatCtx, SeatFn } from '../../life/seats.ts'
import { npcBoardEnd } from '../../play/ride-flow.ts'
import type { NpcWalk, UnseatPt } from '../../play/ride-flow.ts'
import { groundHeight } from '../../terrain.ts'
import flow from './flow.ts'

type V3 = readonly [number, number, number]

/** 节数 / 每节座数 / 车距（弧长，U 弯 r 1.2 上相邻两节不相撞）。 */
export const JOURNEY_CARS = 6
export const CART_SEATS = 4
export const CART_GAP = 2.4
/** 头车停站弧长：A 道（s 0…19 = 局部 x 9 → −10）上 x = −9，贴出口门（局部 x −8.2）。 */
export const PARK_S = 18
/** 框架乘坐时长（flow-session rideDuration：clamp(cycleS × 0.6, 18, 40)，cycleS 240）。 */
export const RIDE_S = 40
/** 回站留的余量（秒）。 */
const ARRIVE_PAD = 1.2
/** 坐稳后再发车（秒）。 */
const SETTLE_S = 0.6
/** 站立眼高（flow-session STAND_EYE_M）。 */
const EYE_M = 1.6
/** 入口门（假立面右门，局部 x −1.0）门外 / 门内、走道 z（车道 z 2.4 与内壳 3.6 之间）。 */
const DOOR_X = -1.0
/** 出口门（假立面左门，镜像 lands/west/rides.ts 进 / 出两门 x）。 */
const EXIT_DOOR_X = -8.2
const DOOR_OUT_Z = 4.6
const DOOR_IN_Z = 3.2
const AISLE_Z = 3.22
/** 车斗底高（米，离地；镜像 lands/west/rides.ts JOURNEY_TRACK_Y）。 */
export const CART_FLOOR_H = 0.3
const DEFAULT_LOAD: readonly [number, number] = [239.61, -17.04]
/** 镜像 dress/enclosure 规划出的 exitPath[0]；单测 checkUnseat 互锁，围合改了单测会红。 */
export const JOURNEY_UNSEAT_EXIT: readonly [number, number] = [241.2034, -8.8316]
const WALK_MPS = 2.4
const MIN_DUR_S = 1.2
const LOOK_M = 1.4

/** 车厢局部眼位（原点 = 轨面点，车头 +z；车斗沿 0.86 + 坐高约 0.75）：前排左 / 右、后排左 / 右。 */
export const CART_EYES: readonly V3[] = [
  [-0.33, 1.6, 0.44],
  [0.33, 1.6, 0.44],
  [-0.33, 1.6, -0.38],
  [0.33, 1.6, -0.38],
]
const CART_LOOK: V3 = [0, -0.08, 1]

/** 矿车几何（片区头车骨与插件拖车共用）：木车斗 + 金边 + 两排红靠背（压低，不挡后排）+ 黄护杠。 */
export interface CartKit {
  block(c: number, w: number, h: number, d: number, x?: number, y?: number, z?: number, ry?: number): void
  box(c: number, w: number, h: number, d: number, x?: number, y?: number, z?: number, ry?: number, rx?: number, rz?: number): void
}
export function drawCart(k: CartKit, mobile: boolean): void {
  k.block(0x7a4a24, 1.44, 0.86, 1.9, 0, 0, 0)
  k.box(0xd8a830, 1.12, 0.1, 0.1, 0, 1.1, 0.86)
  if (mobile) return
  k.box(0xd8a830, 1.52, 0.12, 1.98, 0, 0.86, 0)
  for (const z of [0.02, -0.8]) k.box(0x8a1e1e, 1.3, 0.36, 0.14, 0, 1.02, z)
  k.box(0xffe08a, 0.34, 0.2, 0.06, 0, 0.6, 0.96)
  // 车轮（两侧各两只，黑铁）
  for (const x of [-0.74, 0.74]) for (const z of [-0.6, 0.6]) k.box(0x2b2d30, 0.08, 0.36, 0.36, x, 0.12, z)
}

/** 闭合折线按弧长取点（自带，不依赖片区 kit，单测可直接用）。 */
export class TrackPath {
  readonly pts: readonly THREE.Vector3[]
  readonly acc: number[] = [0]
  readonly length: number
  constructor(pts: readonly V3[]) {
    const v = pts.map(q => new THREE.Vector3(q[0], q[1], q[2]))
    v.push(v[0].clone())
    this.pts = v
    for (let i = 1; i < v.length; i++) this.acc.push(this.acc[i - 1] + v[i].distanceTo(v[i - 1]))
    this.length = this.acc[this.acc.length - 1]
  }
  at(s: number, out: THREE.Vector3): THREE.Vector3 {
    const L = this.length
    const u = ((s % L) + L) % L
    let i = 1
    while (i < this.acc.length - 1 && this.acc[i] < u) i++
    const seg = this.acc[i] - this.acc[i - 1]
    return out.lerpVectors(this.pts[i - 1], this.pts[i], seg > 1e-6 ? (u - this.acc[i - 1]) / seg : 0)
  }
}

/** 本趟时间表（园区时钟）：start = 乘坐开始，dep / end = 相对 start 的发车 / 到站秒。 */
export interface JourneyRun {
  start: number
  dep: number
  end: number
}

/** 头车弧长：停站 PARK_S；发车后按 journeyCart 曲线走一整圈回 PARK_S（+L）。 */
export function leadS(run: Readonly<JourneyRun>, t: number, L: number): number {
  const tau = t - run.start
  if (!(tau > run.dep) || tau >= run.end) return PARK_S
  const x = (tau - run.dep) / (run.end - run.dep)
  const J = JOURNEY_CYCLE
  return PARK_S + journeyCart(J.dwell + x * (J.cycle - J.dwell) * 0.99999) * L
}

const SEAT_TOTAL = JOURNEY_CARS * CART_SEATS
/** 预建分座表，热路径零分配。 */
const SEAT_TABLE: readonly { car: number; k: number }[] = Array.from(
  { length: SEAT_TOTAL },
  (_, i) => ({ car: Math.floor(i / CART_SEATS), k: i % CART_SEATS }),
)
const normSlot = (slot: number) => ((Math.floor(slot) % SEAT_TOTAL) + SEAT_TOTAL) % SEAT_TOTAL

/** slot → (节, 座)：前车先坐满（头车前排视野最好），超出按 24 取模。 */
export function seatOf(slot: number): { car: number; k: number } {
  const i = normSlot(slot)
  return Number.isFinite(i) ? SEAT_TABLE[i] : { car: Number.NaN, k: Number.NaN }
}

export interface JourneyTrain {
  /** 占地局部 → 园区 root（片区 p.k.m）。 */
  readonly site: THREE.Matrix4
  readonly track: TrackPath
  readonly run: JourneyRun
  /** 第 i 节车厢的占地局部姿态（0 = 头车）。 */
  carLocal(i: number, t: number, out: THREE.Matrix4): THREE.Matrix4
  /** 编组在不在跑。 */
  moving(t: number): boolean
  readonly seat: SeatFn
}

let bound: JourneyTrain | null = null
/** 最近一次读座时钟（bindJourney 时重置为 NaN；片区每档只登记一次）。 */
let seatT = Number.NaN
/** 停站位姿下 24 座 NPC 上 / 离座走线缓存（bindJourney 重绑时清空，同座恒返回同引用）。 */
const npcBoardCache: (readonly UnseatPt[] | null)[] = Array(SEAT_TOTAL).fill(null)
const npcUnseatCache: (readonly UnseatPt[] | null)[] = Array(SEAT_TOTAL).fill(null)
const tmpPa = new THREE.Vector3()
const tmpPb = new THREE.Vector3()
const tmpPc = new THREE.Vector3()
const tmpCm = new THREE.Matrix4()
const tmpLoc = new THREE.Vector3()
const tmpW = new THREE.Vector3()
/** 片区建造时绑定的编组（插件画拖车要用；没建梦幻旅程 = null）。 */
export const journeyTrain = (): JourneyTrain | null => bound

const smooth = (x: number) => x * x * (3 - 2 * x)

/** 按轨道弧长算车厢占地局部姿态（carLocal 与停站 npcWalk 共用，保证停站位姿一致）。 */
function carAtS(track: TrackPath, s: number, out: THREE.Matrix4): THREE.Matrix4 {
  track.at(s, tmpPc)
  track.at(s + 0.8, tmpPa)
  track.at(s - 0.8, tmpPb)
  return out.makeRotationY(Math.atan2(tmpPa.x - tmpPb.x, tmpPa.z - tmpPb.z)).setPosition(tmpPc)
}

/** 片区登记：site = p.k.m，pts = journeyTrack()（占地局部）。 */
export function bindJourney(site: THREE.Matrix4, pts: readonly V3[]): JourneyTrain {
  const m = site.clone()
  const track = new TrackPath(pts)
  const L = track.length
  const run: JourneyRun = { start: -1e9, dep: 0, end: 0 }
  const carLocal = (i: number, t: number, out: THREE.Matrix4) => carAtS(track, leadS(run, t, L) - i * CART_GAP, out)

  const cm = new THREE.Matrix4()
  const live = new THREE.Vector3()
  const liveF = new THREE.Vector3()
  const loc = new THREE.Vector3()
  const a = new THREE.Vector3()
  const b = new THREE.Vector3()
  const end0 = new THREE.Vector3()
  let path: THREE.Vector3[] | null = null
  let cum: number[] = []
  let len = 0
  let t0 = 0
  let dur = 1
  let lastT = -1e9
  let lastStage: SeatCtx['stage'] | '' = ''

  const seatAt = (car: number, k: number, t: number, out: THREE.Vector3, f?: THREE.Vector3) => {
    carLocal(car, t, cm)
    const e = CART_EYES[k]
    out.set(e[0], e[1], e[2]).applyMatrix4(cm)
    loc.copy(out)
    out.applyMatrix4(m)
    if (f) f.set(CART_LOOK[0], CART_LOOK[1], CART_LOOK[2]).transformDirection(cm).transformDirection(m)
  }
  const siteP = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z).applyMatrix4(m)
  const pointAt = (s: number, out: THREE.Vector3) => {
    const p = path!
    if (s <= 0) return out.copy(p[0])
    for (let i = 1; i < p.length; i++) {
      if (s <= cum[i]) return out.lerpVectors(p[i - 1], p[i], (s - cum[i - 1]) / Math.max(1e-6, cum[i] - cum[i - 1]))
    }
    return out.copy(p[p.length - 1])
  }
  const build = (t: number, car: number, k: number) => {
    seatAt(car, k, t, end0)
    const lx = loc.x
    const [x0, z0] = flow.load ?? DEFAULT_LOAD
    const pts = [
      new THREE.Vector3(x0, groundHeight(x0, z0) + EYE_M, z0),
      siteP(DOOR_X, EYE_M, DOOR_OUT_Z),
      siteP(DOOR_X, EYE_M, DOOR_IN_Z),
      siteP(lx, EYE_M, AISLE_Z),
      end0.clone(),
    ]
    path = pts.filter((p, i) => i === 0 || p.distanceTo(pts[i - 1]) > 1e-3)
    cum = [0]
    for (let i = 1; i < path.length; i++) cum.push(cum[i - 1] + path[i].distanceTo(path[i - 1]))
    len = cum[cum.length - 1]
    t0 = t
    dur = Math.max(MIN_DUR_S, len / WALK_MPS)
  }

  const seat: SeatFn = (t, out, fwd, ctx) => {
    if (!Number.isFinite(t) || !Number.isFinite(ctx?.slot ?? 0)) return false
    if (ctx?.npc) {
      // NPC 只读此刻活座位，不碰玩家走位、发车计时与 seatT
      const { car, k } = seatOf(ctx.slot ?? 0)
      seatAt(car, k, t, out, fwd)
      return true
    }
    const stage = ctx?.stage ?? 'ride'
    const { car, k } = seatOf(ctx?.slot ?? 0)
    if (stage === 'seating' && (lastStage !== 'seating' || !path || t - lastT > 1.5)) build(t, car, k)
    if (stage === 'ride' && lastStage !== 'ride') {
      // 乘坐开始：本机走位走完 + 同班 NPC 坐好 + 坐稳才发车，RIDE_S 内回站
      run.start = t - (ctx?.rideT ?? 0)
      const walkEnd = path ? t0 + dur - run.start : 0
      run.end = RIDE_S - ARRIVE_PAD
      let dep = Math.max(0.3, walkEnd + SETTLE_S)
      // 'west.journey' 与 ./index.ts RIDE_ID 同；等已开始走线的 NPC 坐好
      const nb = npcBoardEnd.get('west.journey')
      if (nb !== undefined && Number.isFinite(nb)) {
        const npcDep = nb - run.start + SETTLE_S
        if (npcDep > dep) dep = npcDep
      }
      // 仍夹到 run.end − 12 留足跑圈时间；极端情况 NPC 在发车后才坐好，渲染按活座位贴上
      run.dep = Math.min(run.end - 12, dep)
    }
    if (stage === 'landed') path = null
    lastStage = stage
    lastT = t
    if (bound === train) seatT = t
    seatAt(car, k, t, live, liveF)
    const tau = path ? (t - t0) / dur : 1
    if (!path || tau >= 1) {
      path = stage === 'seating' ? path : null
      out.copy(live)
      fwd.copy(liveF)
      return true
    }
    const tc = Math.max(0, tau)
    const u = 0.5 * tc + 0.5 * smooth(tc)
    const s = u * len
    pointAt(s, out)
    out.addScaledVector(b.subVectors(live, end0), u)
    pointAt(Math.min(len, s + LOOK_M), a)
    a.sub(pointAt(s, b))
    const h = Math.hypot(a.x, a.z)
    const dir = h > 1e-4 ? b.set(a.x / h, -0.06, a.z / h) : b.copy(liveF)
    const w = THREE.MathUtils.clamp((len - s) / LOOK_M, 0, 1)
    fwd.copy(liveF).normalize().multiplyScalar(1 - w).addScaledVector(dir, w)
    return true
  }

  const train: JourneyTrain = {
    site: m,
    track,
    run,
    carLocal,
    moving: t => leadS(run, t, L) !== PARK_S,
    seat,
  }
  bound = train
  seatT = Number.NaN
  // 上一局时钟写下的「NPC 坐好」时刻不跨绑定（时钟归零后会把发车顶到 run.end − 12）
  npcBoardEnd.delete('west.journey')
  npcBoardCache.fill(null)
  npcUnseatCache.fill(null)
  return train
}

/** 给定车厢占地局部矩阵与座号 k → 离座走线点（园区 root xz + 脚高 h）。 */
function buildUnseatPts(site: THREE.Matrix4, cm: THREE.Matrix4, k: number): readonly UnseatPt[] {
  const e = CART_EYES[k]
  tmpLoc.set(e[0], e[1], e[2]).applyMatrix4(cm)
  const lx = tmpLoc.x
  tmpW.copy(tmpLoc).applyMatrix4(site)
  const pts: [number, number, number][] = []
  const push = (x: number, z: number, h: number) => {
    const hh = Math.max(0, h)
    const prev = pts[pts.length - 1]
    if (prev && Math.hypot(x - prev[0], z - prev[1]) < 1e-3) return
    pts.push([x, z, hh])
  }
  const pushSite = (x: number, z: number, h: number) => {
    tmpW.set(x, 0, z).applyMatrix4(site)
    push(tmpW.x, tmpW.z, h)
  }
  push(tmpW.x, tmpW.z, CART_FLOOR_H)
  pushSite(lx, AISLE_Z, 0)
  pushSite(EXIT_DOOR_X, AISLE_Z, 0)
  pushSite(EXIT_DOOR_X, DOOR_OUT_Z, 0)
  const prev = pts[pts.length - 1]
  if (prev && Math.hypot(JOURNEY_UNSEAT_EXIT[0] - prev[0], JOURNEY_UNSEAT_EXIT[1] - prev[1]) < 1e-3) {
    prev[0] = JOURNEY_UNSEAT_EXIT[0]
    prev[1] = JOURNEY_UNSEAT_EXIT[1]
    prev[2] = 0
  } else pts.push([JOURNEY_UNSEAT_EXIT[0], JOURNEY_UNSEAT_EXIT[1], 0])
  return pts
}

/** 给定车厢占地局部矩阵与座号 k → 上座走线点（园区 root xz + 脚高 h）。 */
function buildBoardPts(site: THREE.Matrix4, cm: THREE.Matrix4, k: number): readonly UnseatPt[] {
  const e = CART_EYES[k]
  tmpLoc.set(e[0], e[1], e[2]).applyMatrix4(cm)
  const lx = tmpLoc.x
  tmpW.copy(tmpLoc).applyMatrix4(site)
  const seatX = tmpW.x
  const seatZ = tmpW.z
  const [x0, z0] = flow.load ?? DEFAULT_LOAD
  const pts: [number, number, number][] = []
  const push = (x: number, z: number, h: number) => {
    const hh = Math.max(0, h)
    const prev = pts[pts.length - 1]
    if (prev && Math.hypot(x - prev[0], z - prev[1]) < 1e-3) return
    pts.push([x, z, hh])
  }
  const pushSite = (x: number, z: number, h: number) => {
    tmpW.set(x, 0, z).applyMatrix4(site)
    push(tmpW.x, tmpW.z, h)
  }
  push(x0, z0, 0)
  pushSite(DOOR_X, DOOR_OUT_Z, 0)
  pushSite(DOOR_X, DOOR_IN_Z, 0)
  pushSite(lx, AISLE_Z, 0)
  const prev = pts[pts.length - 1]
  if (prev && Math.hypot(seatX - prev[0], seatZ - prev[1]) < 1e-3) {
    prev[0] = seatX
    prev[1] = seatZ
    prev[2] = CART_FLOOR_H
  } else pts.push([seatX, seatZ, CART_FLOOR_H])
  return pts
}

/**
 * 离座走线：停稳座位 → 跨出车斗到走道 → 沿走道至出口门内 → 出门 → 出口通道起点。
 * t = 宿主此刻乘坐时钟（停站时刻），座位按它现算；缺省 = 渲染侧最近一次读座时刻 lastT（兼容旧调用 / 单测）。
 */
export function journeyUnseatPath(slot: number, t?: number): readonly UnseatPt[] | null {
  const tr = bound
  if (!tr) return null
  const tt = t ?? seatT
  if (!Number.isFinite(slot) || !Number.isFinite(tt)) return null
  const { car, k } = seatOf(slot)
  tr.carLocal(car, tt, tmpCm)
  return buildUnseatPts(tr.site, tmpCm, k)
}

/** V2-A 线 NPC 上下座走线（停站位姿；不设 left，共用载具发车按 npcBoardEnd 等人）。 */
export const journeyNpcWalk: NpcWalk = {
  board(slot) {
    const tr = bound
    if (!tr || !Number.isFinite(slot)) return null
    const idx = normSlot(slot)
    let pts = npcBoardCache[idx]
    if (!pts) {
      const { car, k } = SEAT_TABLE[idx]
      carAtS(tr.track, PARK_S - car * CART_GAP, tmpCm)
      pts = buildBoardPts(tr.site, tmpCm, k)
      npcBoardCache[idx] = pts
    }
    return pts
  },
  unseat(slot) {
    const tr = bound
    if (!tr || !Number.isFinite(slot)) return null
    const idx = normSlot(slot)
    let pts = npcUnseatCache[idx]
    if (!pts) {
      const { car, k } = SEAT_TABLE[idx]
      carAtS(tr.track, PARK_S - car * CART_GAP, tmpCm)
      pts = buildUnseatPts(tr.site, tmpCm, k)
      npcUnseatCache[idx] = pts
    }
    return pts
  },
}

/**
 * V2-A 线 NPC 上下车钩子（rideMovingHook，index.ts mount 时挂）：本机玩家这一趟（run.start 起到回站 run.end）= true
 * → NPC 不在发车前后开始上座、坐着的跟车跑完再下、落站的不在开动中起身；其余 = null（照 rideS 计时，同没挂钩子）。
 * 同班已在走线上的 NPC 由 npcBoardEnd 推迟发车等齐。零分配。
 */
export function journeyNpcMoving(_slot: number, t: number): boolean | null {
  const tr = bound
  if (!tr || !Number.isFinite(t)) return null
  const tau = t - tr.run.start
  return tau >= 0 && tau < tr.run.end ? true : null
}
