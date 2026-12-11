/**
 * 梦幻旅程（west.journey）矿车编组 + 分座（V1 乘坐流程 `ctx.slot` → 具体车厢座）。
 *
 * - 编组：6 节 2×2 四座矿车 = 24 座（= spec capacity）。头车 = 片区 rides.ts 的运转层骨（rideBone），
 *   后 5 节由插件 index.ts 画（同一份 drawCart 几何，逐帧改顶点，乘坐时才显示）。车距按轨道弧长 GAP。
 * - 停站：编组停在 A 道（入口门 / 出口门背后那条），头车贴出口门、尾车过入口门；进门就看见整列车。
 * - 发车：本机玩家坐好（走位走完）才发车，按 journeyCart 的速度曲线（含五幕减速）走完一整圈，
 *   在框架乘坐时长 RIDE_S 内回到停站点 → 落站与发车同一位置，全程连续。没人坐时按 NPC 班期发车
 *   （上次发车后有 NPC 上过座才跑，空车停站；车回站后才开 30 s 上座窗）。
 * - 上座走位（stage = seating）：上客点 → 入口门外 → 门内 → 沿车道与墙之间的走道 → 跨进本座（不穿墙）。
 * - NPC（ctx.npc）：只读活座位不碰玩家走位与发车计时（landed / 离座起身锁在停站位姿，不随车带走）；
 *   journeyNpcWalk 给停站位姿下的上下座走线与上座时间窗（left）；玩家发车等同班 NPC 走完坐好（npcBoardEnd），
 *   rideMovingHook 在本机玩家一趟或 NPC 班期内报在开（不新上座、跟车跑完再下）。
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
/** 无玩家时 NPC 班期（乘坐时钟 t 按 60 s 分期，第 k 期 kP 起）。 */
export const NPC_PERIOD_S = 60
/** 期首后多久发车（秒）。 */
export const NPC_DEP_S = 0.6
/** 发车到回站（秒，同玩家常见一趟的跑圈时长）。 */
export const NPC_RUN_S = 30
/** NPC 上座预算上限（= 26.2 s）：保证任何时刻起的玩家这一趟（dep 被 npcBoardEnd 推迟但夹到 run.end − 12）都不会在 NPC 坐好前开。 */
export const NPC_LEFT_MAX_S = RIDE_S - ARRIVE_PAD - 12 - SETTLE_S
/** NPC 上座窗（= 30 s，下次发车前多久起才许上座）：车回站后才开窗，坐好干等 ≤ 30 s < RIDE_S，sim guardHook 不会因久等回退成停站车里计时乘坐。 */
export const NPC_BOARD_WIN_S = NPC_PERIOD_S - NPC_RUN_S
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

/** 矿车几何（片区头车骨与插件拖车共用）：维多利亚黄铜星辉探险矿车——铸铁底盘、胡桃木船型车斗、黄铜雕花栏杆、丝绒靠背与前探照大灯。 */
export interface CartKit {
  block(c: number, w: number, h: number, d: number, x?: number, y?: number, z?: number, ry?: number): void
  box(c: number, w: number, h: number, d: number, x?: number, y?: number, z?: number, ry?: number, rx?: number, rz?: number): void
}
type RichCartKit = CartKit & {
  cyl?(c: number, rb: number, rt: number, h: number, seg: number, x?: number, y?: number, z?: number, ry?: number, rx?: number, rz?: number, open?: boolean): void
  ball?(c: number, r: number, x?: number, y?: number, z?: number, w?: number, h?: number, sy?: number, sx?: number, sz?: number): void
}
export function drawCart(k: RichCartKit, mobile: boolean): void {
  const IRON = 0x161920
  const WOOD_D = 0x2c160b
  const WOOD_M = 0x452312
  const BRASS = 0xb88424
  const BRASS_HI = 0xe6ba4c
  const VELVET = 0x6e151d
  const LAMP = 0xfff0be
  // 铸铁底盘 + 胡桃木空心围板（四壁围合，车舱内部深邃中空，绝不做成实心土黄方块！）
  k.block(IRON, 1.38, 0.16, 1.9, 0, 0.06, 0)
  k.block(WOOD_D, 1.38, 0.12, 1.88, 0, 0.22, 0)
  // 左右深胡桃木车侧壁 + 前后挡板（凹嵌出真实车舱空间）
  for (const sx of [-1, 1]) {
    k.block(WOOD_D, 0.1, 0.56, 1.92, sx * 0.68, 0.32, 0)
    k.block(WOOD_M, 0.12, 0.18, 1.94, sx * 0.69, 0.72, 0)
  }
  k.block(WOOD_D, 1.44, 0.58, 0.12, 0, 0.32, 0.92)
  k.block(WOOD_D, 1.44, 0.58, 0.12, 0, 0.32, -0.92)
  // 车头护杠（压低在 y=1.08，不挡前排与迷你仪表台）
  k.box(BRASS, 1.18, 0.07, 0.07, 0, 1.08, 0.86)
  // 车轮（若传进完整 Kit 用圆矿车轮，mock CartKit 自动回退方轮；Kit.cyl 沿局部 +y 伸，rz=π/2 时沿 −x 伸 h）
  if (typeof k.cyl === 'function') {
    const seg = mobile ? 6 : 10
    for (const [x, xHub] of [[-0.7, -0.69], [0.78, 0.79]] as const) {
      for (const z of [-0.62, 0.62]) {
        k.cyl(IRON, 0.21, 0.21, 0.08, seg, x, 0.21, z, 0, 0, Math.PI / 2)
        if (!mobile) k.cyl(BRASS, 0.09, 0.09, 0.1, 6, xHub, 0.21, z, 0, 0, Math.PI / 2)
      }
    }
  } else {
    for (const x of [-0.74, 0.74]) for (const z of [-0.6, 0.6]) k.box(IRON, 0.08, 0.36, 0.36, x, 0.18, z)
  }
  if (mobile) {
    // 移动档保留四边黄铜围框与前大灯
    for (const sx of [-1, 1]) k.box(BRASS, 0.1, 0.08, 1.98, sx * 0.7, 0.9, 0)
    for (const sz of [-1, 1]) k.box(BRASS, 1.48, 0.08, 0.1, 0, 0.9, sz * 0.94)
    k.box(LAMP, 0.3, 0.2, 0.06, 0, 0.62, 0.99)
    return
  }
  // 鎏金黄铜四边围框（中空不堵车舱！）+ 暗铁四角铆钉护柱 + 车侧细金腰线
  for (const sx of [-1, 1]) {
    k.box(BRASS, 0.12, 0.09, 2.0, sx * 0.71, 0.9, 0)
    k.box(BRASS_HI, 0.04, 0.04, 2.02, sx * 0.76, 0.56, 0)
  }
  for (const sz of [-1, 1]) {
    k.box(BRASS, 1.54, 0.09, 0.12, 0, 0.9, sz * 0.95)
    k.box(BRASS_HI, 1.56, 0.04, 0.04, 0, 0.56, sz * 0.99)
  }
  for (const x of [-0.72, 0.72]) {
    for (const z of [-0.94, 0, 0.94]) k.block(IRON, 0.09, 0.76, 0.09, x, 0.2, z)
    // 侧扶手纵杆
    k.box(BRASS_HI, 0.05, 0.05, 1.88, x, 1.03, 0)
    k.block(BRASS, 0.05, 0.16, 0.05, x, 0.9, 0.86)
    k.block(BRASS, 0.05, 0.16, 0.05, x, 0.9, -0.86)
  }
  // 两排酒红丝绒绗缝靠背 + 鎏金压顶（保持高度 ≤ 1.18，绝不挡后排视角）
  for (const z of [0.02, -0.8]) {
    k.box(VELVET, 1.28, 0.34, 0.14, 0, 1.01, z)
    k.box(BRASS, 1.32, 0.04, 0.16, 0, 1.18, z)
  }
  // 车头维多利亚铜罩探照大灯 + 防撞尖拱保险杠 + 两侧小提灯
  k.box(IRON, 1.36, 0.1, 0.18, 0, 0.24, 1.02)
  k.box(BRASS, 0.84, 0.08, 0.12, 0, 0.34, 1.06)
  if (typeof k.cyl === 'function') {
    k.cyl(BRASS, 0.18, 0.13, 0.16, 10, 0, 0.64, 0.96, 0, Math.PI / 2, 0)
    k.cyl(LAMP, 0.15, 0.15, 0.04, 10, 0, 0.64, 1.04, 0, Math.PI / 2, 0)
    // 两侧挂灯
    for (const x of [-0.66, 0.66]) {
      k.cyl(IRON, 0.06, 0.07, 0.18, 6, x, 0.96, 0.94)
      k.cyl(LAMP, 0.05, 0.05, 0.1, 6, x, 0.99, 0.94)
    }
  } else {
    k.box(BRASS, 0.4, 0.26, 0.12, 0, 0.64, 0.96)
    k.box(LAMP, 0.32, 0.18, 0.06, 0, 0.64, 1.02)
  }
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
let boundRunAt: ((t: number) => JourneyRun) | null = null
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
  const npcRun: JourneyRun = { start: -1e9, dep: NPC_DEP_S, end: NPC_DEP_S + NPC_RUN_S }
  // 两格期闩缓存（按期号奇偶槽）：每期首次观察定闩，避免热路径分配或半途改态
  const latK = [Number.NaN, Number.NaN]
  const latOn = [false, false]
  /** 上一班 NPC 期次发车时刻（期闩定开时记）：判「上次发车后有没有 NPC 上过座」。 */
  let npcLastDep = Number.NEGATIVE_INFINITY
  let lastT = -1e9
  let lastStage: SeatCtx['stage'] | '' = ''

  const playerCovers = (x: number): boolean => {
    const tau = x - run.start
    return tau >= 0 && tau < run.end
  }
  const npcOn = (k: number, t: number): boolean => {
    const j = ((k % 2) + 2) % 2
    if (latK[j] === k) return latOn[j]
    const kStart = k * NPC_PERIOD_S
    const nb = npcBoardEnd.get('west.journey')
    // 上次发车（NPC 期次或玩家一趟，取晚的）之后有 NPC 上过座才跑：空车停站，跟玩家走完的那批不再空跑一趟
    const pDep = run.start + run.dep
    const lastDep = Number.isFinite(pDep) && pDep > npcLastDep ? pDep : npcLastDep
    // 玩家正在上座 / 乘坐 / 坐着没下车（1.5 s 内读过座）不能把车开走
    const on = !playerCovers(kStart)
      && !playerCovers(t)
      && !(lastStage !== '' && t - lastT <= 1.5)
      && nb !== undefined
      && Number.isFinite(nb)
      && nb > lastDep
    latK[j] = k
    latOn[j] = on
    if (on) npcLastDep = kStart + NPC_DEP_S
    return on
  }
  const runAt = (t: number): JourneyRun => {
    if (playerCovers(t)) return run
    if (!Number.isFinite(t)) return run
    const k = Math.floor(t / NPC_PERIOD_S)
    const kStart = k * NPC_PERIOD_S
    const tau = t - kStart
    if (tau >= 0 && tau < npcRun.end && npcOn(k, t)) {
      npcRun.start = kStart
      return npcRun
    }
    return run
  }
  const carLocal = (i: number, t: number, out: THREE.Matrix4) => carAtS(track, leadS(runAt(t), t, L) - i * CART_GAP, out)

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
      // NPC 不碰玩家走位、发车计时与 seatT；landed（含渲染端离座起身段）锁停站位姿不随车走
      const { car, k } = seatOf(ctx.slot ?? 0)
      if (ctx.stage === 'landed') {
        carAtS(track, PARK_S - car * CART_GAP, cm)
        const e = CART_EYES[k]
        out.set(e[0], e[1], e[2]).applyMatrix4(cm).applyMatrix4(m)
        fwd.set(CART_LOOK[0], CART_LOOK[1], CART_LOOK[2]).transformDirection(cm).transformDirection(m)
        return true
      }
      seatAt(car, k, t, out, fwd)
      return true
    }
    const stage = ctx?.stage ?? 'ride'
    const prevStage = lastStage
    const prevT = lastT
    // 必须在 build / runAt / seatAt 之前写，期闩才能看到「玩家正在上座」
    lastStage = stage
    lastT = t
    const { car, k } = seatOf(ctx?.slot ?? 0)
    if (stage === 'seating' && (prevStage !== 'seating' || !path || t - prevT > 1.5)) build(t, car, k)
    if (stage === 'ride' && prevStage !== 'ride') {
      const active = runAt(t)
      if (active === npcRun && t - npcRun.start >= 0) {
        // 此刻有在跑的 NPC 一期：玩家这一趟直接采用它，编组连续无跳变
        run.start = npcRun.start
        run.dep = npcRun.dep
        run.end = npcRun.end
      } else {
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
    }
    if (stage === 'landed') path = null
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
    moving: t => leadS(runAt(t), t, L) !== PARK_S,
    seat,
  }
  bound = train
  boundRunAt = runAt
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

/** V2-A 线 NPC 上下座走线（停站位姿；left 按纯时间表给上座预算：下次发车前 NPC_BOARD_WIN_S 内开窗、夹到 NPC_LEFT_MAX_S，窗外 0）。 */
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
  left(t) {
    if (!Number.isFinite(t)) return 0
    const k = Math.floor(t / NPC_PERIOD_S)
    const kStart = k * NPC_PERIOD_S
    const tau = t - kStart
    const nextDep = (tau < NPC_DEP_S ? kStart : kStart + NPC_PERIOD_S) + NPC_DEP_S
    const due = nextDep - t
    // 窗外给 0（npcBoardMps → NaN，留在上座点等开窗）
    if (due > NPC_BOARD_WIN_S) return 0
    return Math.max(0, Math.min(due, NPC_LEFT_MAX_S))
  },
}

/**
 * V2-A 线 NPC 上下车钩子（rideMovingHook，index.ts mount 时挂）：本机玩家这一趟或 NPC 班期内 = true
 * → NPC 不新上座、坐好的跟车跑完再下、落站的不在开动中起身；其余停站 = false（坐好的等发车、开过一趟的下车）；未绑定或 t 非有限 = null。
 * 离站闩：NPC 期次 left ≤ 下次发车 − t，上座总时长 ≤ left − NPC_BOARD_MARGIN_S → 发车前已坐好；
 * 玩家这一趟由 npcBoardEnd 推迟发车，left 上限 26.2 保证夹紧 run.end − 12 前坐好。零分配。
 */
export function journeyNpcMoving(_slot: number, t: number): boolean | null {
  if (!bound || !boundRunAt || !Number.isFinite(t)) return null
  const r = boundRunAt(t)
  const tau = t - r.start
  return tau >= 0 && tau < r.end
}
