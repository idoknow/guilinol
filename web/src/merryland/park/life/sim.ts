/**
 * 笑满天生命层游客纯模拟（L0 纯逻辑，零 THREE / DOM）：
 * - 按档位确定性生成游客，沿园路图步行并按路宽固定左右偏移（对向错开）；
 * - 路由结果按 (起点边, 目的地) 做 LRU(<=256) 缓存，每步零堆分配；
 * - 支持设施排队 / 按周期放行游玩 / 驻足拍照 / 座椅休息 / 离园重生、近远圈降频与夜间亮处偏好。
 */
import type {
  PlayerQueueState,
  CrowdSim,
  CrowdTierConfig,
  GuestActivity,
  GuestAgent,
  MldTier,
  PathEdge,
  PathEdgeKind,
  PathGraph,
  PathQuery,
  PathRoute,
} from '../core/types.ts'
import { QUEUE_ROUNDS } from '../core/types.ts'
import type { XZ } from '../survey.ts'
import { rideMoving, type BigRideId } from './ride-phase.ts'
import { onStair } from '../relief.ts'
import { STAIR_NPC_PACE } from './gait-rules.ts'
import type { FlowSeatBuf, FlowSeatInfo } from './seated.ts'
import { createExitFile, spreadSeats, stackOffset } from './platform.ts'
export { spreadSeats, stackOffset } from './platform.ts'
import { peerQueueArc, type FlowPeerState } from '../play/peers.ts'
import { ARCH_OUT_M, bigAdmitDue, createRider, FLOW_WALK_MPS, flowGeoExtra, loadWindow, rideMovingHook, windowStartAt, withFlowGeo, type Pose, type Rider, type RiderEnv, type RiderGeo, type RideStage, type SeatCtx } from '../play/ride-flow.ts'
import { flowJoinRoad, joinVia } from './join-road.ts'
import { planBoarding, PLAYER_GROUP, publishBatch, publishQueue, queueSlots, RECRUIT_M, rideParty, rollGroupSize, seatLayout, type BatchSeat, type QueueEntry } from './ride-groups.ts'
import { budgetShare, demandGain, demandTierOf, ENROUTE_NEAR_M, ENROUTE_WEIGHT, FAR_FLOOR_M, farFloor, fillNeed, localScale, npcBatch, QUEUE_BUDGET, queueBand, reach, setpoint, type DemandTier, type QueueBand } from './demand.ts'

export const CROWD_TIER: Readonly<Record<MldTier, CrowdTierConfig>> = {
  desktop: { simulated: 480, nearDraw: 120, midDraw: 300, nearHz: 30, farHz: 2 },
  mobile: { simulated: 240, nearDraw: 50, midDraw: 120, nearHz: 30, farHz: 2 },
}

export interface CrowdDestination {
  id: string
  at: XZ
  weight: number
  kind: 'attraction' | 'linger' | 'photo' | 'bench' | 'exit'
  queue?: readonly XZ[]
  capacity?: number
  /** 排队上限 = 几批容量（core/types QUEUE_ROUNDS[项目 kind]，与迷宫满额同口径）；缺省按乘坐类 2 批。 */
  rounds?: number
  cycleS?: number
  land?: string
  /** IDOK-644 V1 乘坐流程（项目开关打开的才有）：NPC 与玩家同一套状态机，走牌坊 → 迷宫 → 上客闸 → 上座 → 出口通道。 */
  flow?: CrowdFlow
}

export interface CrowdFlow {
  readonly geo: RiderGeo
  /** 大设施：按停稳窗放行、转完才下（ride-phase）。 */
  readonly big?: BigRideId
  /** 非大设施乘坐时长。 */
  readonly rideS: number
}

export interface CrowdSimOptions {
  paths: PathQuery
  destinations: readonly CrowdDestination[]
  tier: MldTier
  seed?: number
  /** 近圈全速更新半径（米，默认 90）。 */
  nearRadiusM?: number
  /** 重生点列表（缺省用目的地园路入口）。 */
  spawn?: readonly XZ[]
  /** 园区动画时钟（atmo.uTime；大设施停稳窗按它算）。缺省 = 仿真自身时间。 */
  rideClock?: () => number
}

const DEFAULT_SEED = 20260644
const DEFAULT_NEAR_RADIUS_M = 90
const MAX_ROUTE_CACHE = 256
const QUEUE_SPACING_M = 0.7
/** 玩家在 queueIds 里的哨兵（游客下标从 0 起）。 */
const PLAYER = -1
/**
 * V2 上下车时序（V1-RIDE-FLOW.md「V2 上下车时序（12-05）」）：小设施（非 big）放行只放离队首 ≤ reachM 的 NPC，
 * 更远的连同其后整组留到下一班（还在迷宫深处往前走的，放了也赶不上同班发车）。玩家不截。
 * reachM = max(REACH_M, 一班满座排紧的队长 capacity × 0.7 m)：排紧的整班照放（不掉运力），只截掉队的。
 */
const REACH_M = 10
/**
 * 同班一起开：坐好的乘客（NPC 与同班玩家）等同班全坐好（落座过渡走完）再一起进 ride；放行后最多等这么久（防有人卡在路上），
 * 到点先走坐好的，没坐好的改编进新一班、等载具回站再走（boardLatch）。
 */
const HOLD_MAX_S = 45
/**
 * 上一班开走后至少 rideS + BACK_GAP_S 秒才放下一班开（一船 / 一车的小设施：上一班没回站，下一班坐好也不开）。
 * 画舫船班时钟 40 s、开船超 40.5 s 才认新一班（mantuoluo.cruise/seat.ts cruiseSession）：rideS 40 + 1 > 40.5，新一班从码头起航。
 */
const BACK_GAP_S = 1
const reachM = (capacity: number): number => Math.max(REACH_M, capacity * QUEUE_SPACING_M)
/** 钩子一直说「在开」的兜底（秒）：上座点干等 / 车上坐着超过它就按没挂钩子算（远超正常一趟，只防插件卡死）。 */
const stuckS = (rideS: number): number => Math.max(3 * rideS, 90)
/** 玩家在队时该项目的发车间隔（秒，夹住长周期演出 / 观光车，不让玩家干等几分钟）与入队后首发最迟（秒）。 */
const PLAYER_CYCLE_MIN_S = 12
const PLAYER_CYCLE_MAX_S = 20
const PLAYER_FIRST_DISPATCH_S = 8
/**
 * §5.2 第 21 条：非大设施流程项目玩家在队时发车间隔上限（秒）：≥ 所有非大设施 rideS 40 + BACK_GAP_S 1 + 上下客，
 * 且与 west.journey 的 NPC_PERIOD_S = 60 对齐（移动档梦幻旅程入队不发车修复）。
 */
export const FLOW_PLAYER_CYCLE_MAX_S = 60
/** ② 队内相邻间距下限（米）：同组贴合 GROUP_PACK（0.6 × 0.7）；NPC 间 0.58 m；涉及玩家 0.80 m（吸收 puppet 0 滞后 vs NPC settleK 阻尼差与过弯弦长，放行跟走不贴身）。 */
const GAP_SAME_GROUP = 0.42
const GAP_QUEUE = 0.58
const GAP_PLAYER = 0.80
/**
 * 自由排队（12-10，flow-session 玩家自己走、不再 puppet）：flowPlayerFree 最近一次报到后这么久内算「在自由走」
 * （排队按物理弧长重排、放行也看玩家走不走得到、放行后队首闸前给虚位间距）；纯 sim 单测不报 = 旧口径。
 */
const FREE_LIVE_S = 0.5
/** 物理重排滞回（米）：前后相邻的人和玩家弧长反超超过它才换队序。 */
const REORDER_HYST_M = 0.35
/**
 * 倒走让位：玩家往回走、身后的人在这个弧长差内（身后的人被 GAP_PLAYER 逼退时正好落在里面）持续 YIELD_S 秒，
 * 就换到那人身后（他补上来，玩家接着往外走；不把整条队往后推）。
 */
const YIELD_GAP_M = GAP_PLAYER + 0.15
const YIELD_S = 0.2
/** 白天离园基准速率：每分钟 ~1%（夜间 >0.5 时翻倍）。 */
const BASE_LEAVE_RATE_PER_S = 0.01 / 60
/** 开场直接落在所选目的地（排队 / 驻足 / 拍照 / 长椅）的游客比例：园子是「开园已久」，不是刚开门。 */
const SEED_AT_DEST = 0.5
/**
 * 人群跟随：玩家身边（r 内）游客少于 want 时，每 0.5 s 把至多 perTick 个远处游客（超出画人距离，看不见）挪到玩家附近、
 * 视野外的目的地并直接落位（排队 / 驻足 / 拍照 / 长椅）。移动档只模拟 200 人也能走到哪都有人；
 * 瞬移（入园首帧、切机位）时一次补满、不看视野（画面本来就切了）。
 */
const FOLLOW_TICK_S = 0.5
const FOLLOW_MIN_R = 24
/** 瞬移（新机位 / 传送）时画面还没人看过：近到 6 m 的目的地也可放人，视野内的目的地权重 ×4，免得画面主体空场。 */
const FOLLOW_TELEPORT_MIN_R = 6
const FOLLOW_TELEPORT_IN_VIEW_W = 4
/** 目的地方向与相机朝向夹角余弦上限：> 72° 才算视野外（横向半视场 ≤ 50°，留 20° 余量）。 */
const FOLLOW_OFF_VIEW_COS = 0.3
const FOLLOW_OFF_VIEW_ANG = Math.acos(FOLLOW_OFF_VIEW_COS)
/** 补人出生点离估计相机至少这么远（米）：方向又在视锥外 → 两档都看不见凭空出现。 */
export const SPAWN_MIN_CAM_M = 15
/** 上座点错开权重每秒变化量：1 s 渐入渐出（load → seating 不跳；0.1 s 一步最多挪 0.085 m）。 */
const STACK_FADE_PER_S = 1

/** 出生点 (sx,sz) 对相机 (ex,ez) / 朝向 facing 看不见：离相机 ≥ SPAWN_MIN_CAM_M，且方向余弦 ≤ FOLLOW_OFF_VIEW_COS（两档视野都在此锥内）。 */
export function spawnHidden(sx: number, sz: number, ex: number, ez: number, facing: readonly [number, number]): boolean {
  const vx = sx - ex
  const vz = sz - ez
  const vl = Math.hypot(vx, vz)
  if (!(vl >= SPAWN_MIN_CAM_M)) return false
  return (vx * facing[0] + vz * facing[1]) / vl <= FOLLOW_OFF_VIEW_COS
}

/** 从远处挪来补队、落地就往队里走的人：落点离视野边至少这么远（路宽偏移 ≤ 1.4 m + 第一步），落地走一步不跨进画面。 */
const FOLLOW_WALK_IN_M = 2
const FOLLOW_TELEPORT_M = 40
/** 补队先补近处的队（画面正中那条）：按差额 × 1 / (1 + (距离 / 此值)²) 挑。 */
const FOLLOW_QUEUE_NEAR_M = 35
/** 附近改道去补队的闲逛路人离那条队至多这么远（约 1 分钟走到）。 */
const FOLLOW_REDIRECT_M = 70
/**
 * 队伍补人（V2 排队）：max(r, FAR_FLOOR_M) 内的项目不到设定点（demand.fillNeed：已排 + 近处在途，远处在途的不占缺口 demand.ENROUTE_NEAR_M）时，
 * 每轮先从远处挪人进队，再补 r 内附近人数，走到 / 传送到新区域不用干等几分钟队才长起来。只从 queueDonorM 外挑人（看不见）。
 * 平时每 0.5 s 至多 perTick 人，落到离那条队最近的视野外路点自己走进去。瞬移（切镜头）时队按远近先补眼前那条：
 * 先从远处挪人直接进队尾（至多 want − 附近人数 + cutQueue），再把附近闲人直接排进队尾（附近人数不变）；剩下的缺口由平时补队慢慢走进去。
 * cutQueue：瞬移（切镜头）时为补队还可多从远处挪进队尾的人数（附近总人数可超 want 这么多）；移动档 want 36 不够一条热门大队的设定点（极限旋转 96 队位设定点约 60 人），
 * 桌面 want 70 够且三角余量紧，所以只有移动档放开；移动档画人名额本身有上限（crowd.ts LIFE_DRAW.mobile near 34 / mid 80），三角不会因此涨过上限。
 * queueDonorM：桌面 = 画人半径 LIFE_DRAW.desktop.midR 190 + 20 m；移动 = LIFE_DRAW.mobile.midR 130 + 6 m（V2 midcrowd：画人按玩家位置截 midR，
 * 圈外的人一帧都不画；原 +20 m 让 130–150 m 那圈的队（城堡切木马时西部 htl / 西游记队尾，约 43 人）既画不出来又挪不动，中景只剩 34.5 人）。
 * 中景圈（V2 midcrowd，仅移动档）：midIn–FAR_FLOOR_M（= LIFE_DRAW.mobile nearR 42 – midR 130，低模色块圈）人数少于 cutMid 时，
 * 瞬移那一下从 queueDonorM 外挪人补到 cutMid，落在 r + 2 m – midR − 8 m 的驻足 / 拍照 / 长椅点（画面本来就切了；视野内权重同 FOLLOW_TELEPORT_IN_VIEW_W）。
 * 落点在 r 外：瞬移那一下 r 内人数上限（want + cutQueue）不变。平时不补（平时补队优先，见 QFLOW-PLAN「中景人流」）。桌面 cutMid 0。
 */
export const FOLLOW: Readonly<
  Record<MldTier, { readonly r: number; readonly want: number; readonly perTick: number; readonly queueDonorM: number; readonly cutQueue: number; readonly midIn: number; readonly cutMid: number }>
> = {
  desktop: { r: 130, want: 84, perTick: 2, queueDonorM: 210, cutQueue: 0, midIn: 60, cutMid: 0 },
  mobile: { r: 90, want: 43, perTick: 2, queueDonorM: 136, cutQueue: 40, midIn: 42, cutMid: 50 },
}
/** 中景圈补人落点：r 外留 2 m（瞬移那一下 r 内人数不变），midR 内留 8 m（驻足散开 / 走一步不出圈）。 */
const MID_PLACE_IN_PAD_M = 2
const MID_PLACE_OUT_PAD_M = 8
const AVOID_FERRY: readonly PathEdgeKind[] = ['ferry']

interface RouteSeg {
  readonly edgeId: number
  readonly s0: number
  readonly s1: number
  readonly dir: 1 | -1
}

interface CachedRoute {
  readonly segs: readonly RouteSeg[]
  /** rest[k] = 第 k 段之后各段路长之和（米）：游客还剩多少路 = 当前段剩余 + rest[segIdx]。 */
  readonly rest: Float64Array
}

function routeRest(segs: readonly RouteSeg[]): Float64Array {
  const rest = new Float64Array(segs.length)
  for (let k = segs.length - 2; k >= 0; k--) rest[k] = rest[k + 1] + Math.abs(segs[k + 1].s1 - segs[k + 1].s0)
  return rest
}

interface DestState {
  readonly index: number
  readonly spec: CrowdDestination
  readonly roadEdge: number
  readonly roadS: number
  readonly roadX: number
  readonly roadZ: number
  readonly anchorX: number
  readonly anchorZ: number
  readonly atDistToRoad: number
  readonly compId: number
  readonly capacity: number
  /** 玩家前面至多 rounds 批（只等 0–rounds 轮）；没登记需求档的项目 NPC 也至多 rounds 批。 */
  readonly rounds: number
  /** 需求档（demand.ts；null = 没登记，不调控）。 */
  readonly tier: DemandTier | null
  /**
   * NPC 排队上限：登记了需求档的 = 迷宫队位数（折线长 / 0.7 m，V2 迷宫占满 50–80% 按它算）；没登记的 = min(队位数, rounds × capacity)。
   */
  readonly slots: number
  readonly cycleS: number
  readonly queuePts: readonly XZ[]
  readonly queueCumLen: Float64Array
  readonly queueTotalLen: number
  readonly rideX: number
  readonly rideZ: number
  readonly rideYaw: number
  readonly queueIds: number[]
  nextDispatchAt: number
  /** 最近一次实际放行时刻（秒，初值 -Infinity）：防 clampPlayerDispatch 把两班间隔压到 < every。 */
  lastDispatchAt: number
  /** V1 乘坐流程：本项目所有在流程里的游客（排队起到出口闸外）。 */
  readonly flow?: CrowdFlow
  readonly riders?: Map<number, Rider>
  readonly flowEnv?: RiderEnv
  /** 上客路长（米）：大设施按「走到上座点 ≈ 停稳」放行。 */
  readonly boardLen: number
  lastWindow: number
  /** 还在上客 / 在 ride 的 NPC（按 batchOf 分班；放行时剔掉已下车 / 离开的）。 */
  readonly batch: number[]
  /** 同班一起开（boardLatch）：最近放开的班号（这班坐好的下一帧一起进 ride）与放开时刻。 */
  goSerial: number
  goneAt: number
  /** moving 钩子按座位逐帧缓存（hookT = 问时的乘坐时钟，同一时刻 hookV 有效：-1 null / 0 false / 1 true），一座一帧最多问一次。 */
  readonly hookT: Float64Array
  readonly hookV: Int8Array
}

interface SpawnState {
  readonly edge: number
  readonly s: number
  readonly x: number
  readonly z: number
  readonly compId: number
}

interface PoseScratch {
  x: number
  z: number
  yaw: number
}

function polyLen(pts: readonly XZ[]): number {
  let L = 0
  for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])
  return L
}

/** 流程项目的游客环境：已登记 npcSeat 时读真座位（乘坐中不读，由渲染端画），否则回退上座点；大设施按时钟判转 / 停。 */
function flowState(spec: CrowdDestination): { flow?: CrowdFlow; riders?: Map<number, Rider>; flowEnv?: RiderEnv; boardLen: number } {
  const f = spec.flow
  if (!f) return { boardLen: 0 }
  const b = f.geo.board
  const end = b[b.length - 1]
  const prev = b[b.length - 2] ?? end
  const yaw = Math.atan2(-(end[0] - prev[0]), -(end[1] - prev[1]))
  const flowEnv: RiderEnv = {
    seat(out: Pose, ctx: SeatCtx) {
      const ns = flowGeoExtra.get(spec.id)?.npcSeat
      if (ns) {
        // 乘坐中不读：ride-flow readSeat 回退 = 原地（NPC 乘坐中由渲染端按活座位画，位姿不用动，省 CPU）
        if (ctx.stage === 'ride') return false
        const t = flowEnv.now
        if (t !== undefined && Number.isFinite(t) && ns(out, ctx, t)) return true
      }
      out.x = end[0]
      out.z = end[1]
      out.y = 0
      out.yaw = yaw
      return true
    },
    moving: null,
    ground: () => 0,
  }
  return {
    flow: f,
    riders: new Map(),
    boardLen: polyLen(b) + polyLen(f.geo.queue.slice(0, 2)),
    flowEnv,
  }
}

/** 流程阶段 → 游客活动（排队 / 进站 / 车上隐去 / 出站）。 */
function flowActivity(st: RideStage): GuestActivity {
  switch (st) {
    case 'queue':
      return 'queue'
    case 'gate':
    case 'load':
      return 'board'
    case 'exit':
    case 'leaving':
      return 'exit'
    default:
      return 'ride'
  }
}

/** 确定性 32-bit PRNG（Mulberry32）。 */
function createRng(seed: number): () => number {
  let state = seed | 0
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** 宿主朝向约定（同 contract.yawFacing）：0 = 朝 −Z，朝 (−sin, −cos) 看。 */
function yawFacing(dx: number, dz: number): number {
  const y = Math.atan2(-dx, -dz)
  return y === 0 ? 0 : y
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v
}

/** 计算点在单条边折线上的最近弧长 s。 */
function projectToEdgeS(edge: PathEdge, x: number, z: number): number {
  const pts = edge.points
  let acc = 0
  let bestS = 0
  let bestD2 = Infinity
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]
    const b = pts[i]
    const vx = b[0] - a[0]
    const vz = b[1] - a[1]
    const l2 = vx * vx + vz * vz
    const len = Math.sqrt(l2)
    if (len < 1e-8) continue
    const t = clamp(((x - a[0]) * vx + (z - a[1]) * vz) / l2, 0, 1)
    const dx = x - (a[0] + vx * t)
    const dz = z - (a[1] + vz * t)
    const d2 = dx * dx + dz * dz
    if (d2 < bestD2) {
      bestD2 = d2
      bestS = acc + t * len
    }
    acc += len
  }
  return clamp(bestS, 0, edge.lengthM)
}

/** 预计算折线各顶点的累计弧长。 */
function buildPolylineCumLen(pts: readonly XZ[]): Float64Array {
  const cum = new Float64Array(pts.length)
  let acc = 0
  for (let i = 1; i < pts.length; i++) {
    acc += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])
    cum[i] = acc
  }
  return cum
}

/** 计算无向园路图的连通分量 id（可选跳过 ferry 边）。 */
function computeNodeComponents(graph: PathGraph, skipFerry: boolean): Int32Array {
  const n = graph.nodes.length
  const comp = new Int32Array(n)
  comp.fill(-1)
  const queue = new Int32Array(n)
  let cid = 0
  for (let start = 0; start < n; start++) {
    if (comp[start] !== -1) continue
    let head = 0
    let tail = 0
    comp[start] = cid
    queue[tail++] = start
    while (head < tail) {
      const u = queue[head++]
      const adj = graph.adjacency[u]
      if (!adj) continue
      for (let i = 0; i < adj.length; i++) {
        const e = graph.edges[adj[i]]
        if (!e || (skipFerry && e.kind === 'ferry')) continue
        const v = e.a === u ? e.b : e.a
        if (comp[v] === -1) {
          comp[v] = cid
          queue[tail++] = v
        }
      }
    }
    cid++
  }
  return comp
}

/** 沿路线折线判断两个候选节点谁更早被经过（用于平行双边歧义消解）。 */
function earlierNodeOnPoints(graph: PathGraph, pts: readonly XZ[], nA: number, nB: number): number {
  const a = graph.nodes[nA]
  const b = graph.nodes[nB]
  let idxA = pts.length
  let idxB = pts.length
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]
    if (idxA === pts.length && Math.hypot(p[0] - a.x, p[1] - a.z) < 0.25) idxA = i
    if (idxB === pts.length && Math.hypot(p[0] - b.x, p[1] - b.z) < 0.25) idxB = i
  }
  return idxA <= idxB ? nA : nB
}

/** 将 PathRoute 编译为逐边弧长段列表，供同一 (起点边, 目的地) 零分配复用。 */
function compileRouteSegments(
  graph: PathGraph,
  route: PathRoute,
  startEdgeId: number,
  destX: number,
  destZ: number,
): RouteSeg[] {
  const eids = route.edges
  const k = eids.length
  if (k === 0) return []

  const lastPt = route.points.length > 0 ? route.points[route.points.length - 1] : null
  const firstPt = route.points.length > 0 ? route.points[0] : null
  const endX = lastPt ? lastPt[0] : destX
  const endZ = lastPt ? lastPt[1] : destZ

  if (k === 1) {
    const e0 = graph.edges[eids[0]]
    if (!e0) return []
    const s0 = firstPt ? projectToEdgeS(e0, firstPt[0], firstPt[1]) : e0.lengthM * 0.5
    const s1 = projectToEdgeS(e0, endX, endZ)
    return [{ edgeId: e0.id, s0, s1, dir: s1 >= s0 ? 1 : -1 }]
  }

  const segs: RouteSeg[] = []
  const e0 = graph.edges[eids[0]]
  const e1 = graph.edges[eids[1]]
  if (!e0 || !e1) return []

  const aMatch = e0.a === e1.a || e0.a === e1.b
  const bMatch = e0.b === e1.a || e0.b === e1.b
  let node1: number
  if (aMatch && !bMatch) {
    node1 = e0.a
  } else if (bMatch && !aMatch) {
    node1 = e0.b
  } else if (aMatch && bMatch) {
    node1 = earlierNodeOnPoints(graph, route.points, e0.a, e0.b)
  } else {
    const na = graph.nodes[e0.a]
    const nb = graph.nodes[e0.b]
    const p1 = e1.points[0]
    node1 =
      Math.hypot(na.x - p1[0], na.z - p1[1]) <= Math.hypot(nb.x - p1[0], nb.z - p1[1])
        ? e0.a
        : e0.b
  }

  // 若重合边导致 route.edges[0] 不是 startEdgeId 且与入口节点相连，补上前导段保证连续
  if (e0.id !== startEdgeId) {
    const se = graph.edges[startEdgeId]
    const entryNode = node1 === e0.a ? e0.b : e0.a
    if (se && (se.a === entryNode || se.b === entryNode)) {
      const seS1 = entryNode === se.a ? 0 : se.lengthM
      segs.push({
        edgeId: se.id,
        s0: se.lengthM * 0.5,
        s1: seS1,
        dir: seS1 >= se.lengthM * 0.5 ? 1 : -1,
      })
    }
  }

  const s0First =
    e0.id === startEdgeId
      ? e0.lengthM * 0.5
      : firstPt
        ? projectToEdgeS(e0, firstPt[0], firstPt[1])
        : node1 === e0.a
          ? e0.lengthM
          : 0
  const s1First = node1 === e0.a ? 0 : e0.lengthM
  segs.push({
    edgeId: e0.id,
    s0: s0First,
    s1: s1First,
    dir: s1First >= s0First ? 1 : -1,
  })

  let prevNode = node1
  for (let i = 1; i < k - 1; i++) {
    const ei = graph.edges[eids[i]]
    if (!ei) break
    let enterNode = prevNode
    if (enterNode !== ei.a && enterNode !== ei.b) {
      const nextE = graph.edges[eids[i + 1]]
      if (nextE && (ei.a === nextE.a || ei.a === nextE.b)) {
        enterNode = ei.b
      } else {
        enterNode = ei.a
      }
    }
    const exitNode = enterNode === ei.a ? ei.b : ei.a
    const s0 = enterNode === ei.a ? 0 : ei.lengthM
    const s1 = exitNode === ei.a ? 0 : ei.lengthM
    segs.push({ edgeId: ei.id, s0, s1, dir: s1 >= s0 ? 1 : -1 })
    prevNode = exitNode
  }

  const eLast = graph.edges[eids[k - 1]]
  if (eLast) {
    let s0 = 0
    if (prevNode === eLast.a) {
      s0 = 0
    } else if (prevNode === eLast.b) {
      s0 = eLast.lengthM
    } else {
      const prevSeg = segs[segs.length - 1]
      const pe = graph.edges[prevSeg.edgeId]
      const pn = graph.nodes[prevSeg.s1 === 0 ? pe.a : pe.b]
      s0 = projectToEdgeS(eLast, pn.x, pn.z)
    }
    const s1 = projectToEdgeS(eLast, endX, endZ)
    const dir: 1 | -1 =
      Math.abs(s1 - s0) > 1e-6 ? (s1 >= s0 ? 1 : -1) : prevNode === eLast.a ? 1 : -1
    segs.push({ edgeId: eLast.id, s0, s1, dir })
  }

  return segs
}

/** 沿排队折线定位第 slot 位游客（每格 0.7 m，溢出队尾时在末段紧凑错排；back = 队头离 pts[0] 的退让，同 RiderGeo.headBackM）。 */
function sampleQueueSlot(
  pts: readonly XZ[],
  cumLen: Float64Array,
  totalLen: number,
  slot: number,
  out: PoseScratch,
  back = 0,
): void {
  if (pts.length === 0) {
    out.x = 0
    out.z = 0
    out.yaw = 0
    return
  }
  if (pts.length === 1 || totalLen < 1e-5) {
    const angle = (slot % 8) * (Math.PI * 0.25)
    const rad = slot === 0 ? 0 : 0.35
    out.x = pts[0][0] + Math.cos(angle) * rad
    out.z = pts[0][1] + Math.sin(angle) * rad
    out.yaw = 0
    return
  }

  const rawDist = slot * QUEUE_SPACING_M + back
  let dist = rawDist
  let sideOff = 0
  if (rawDist > totalLen) {
    const baseSlots = Math.floor(totalLen / QUEUE_SPACING_M)
    const over = slot - baseSlots
    const foldBack = ((over >> 1) % 3) * 0.45
    dist = Math.max(0, totalLen - Math.min(totalLen, foldBack))
    sideOff = (over % 2 === 0 ? 1 : -1) * 0.35
  }

  let segIdx = pts.length - 2
  for (let i = 0; i < pts.length - 1; i++) {
    if (cumLen[i + 1] >= dist) {
      segIdx = i
      break
    }
  }
  const a = pts[segIdx]
  const b = pts[segIdx + 1]
  const segLen = cumLen[segIdx + 1] - cumLen[segIdx]
  const t = segLen > 1e-8 ? clamp((dist - cumLen[segIdx]) / segLen, 0, 1) : 0
  const tx = segLen > 1e-8 ? (b[0] - a[0]) / segLen : 1
  const tz = segLen > 1e-8 ? (b[1] - a[1]) / segLen : 0

  out.x = a[0] + (b[0] - a[0]) * t + -tz * sideOff
  out.z = a[1] + (b[1] - a[1]) * t + tx * sideOff
  // 队头在 pts[0]，故排队者面向折线切向反方向 (-tx, -tz)
  out.yaw = yawFacing(-tx, -tz)
}

/** 零分配原地快速排序（按距离升序，等距按 agent id 升序）。 */
function sortNearBuffers(idxs: Int32Array, dist2s: Float64Array, lo: number, hi: number): void {
  if (hi - lo <= 16) {
    for (let i = lo + 1; i <= hi; i++) {
      const keyIdx = idxs[i]
      const keyD2 = dist2s[i]
      let j = i - 1
      while (j >= lo && (dist2s[j] > keyD2 || (dist2s[j] === keyD2 && idxs[j] > keyIdx))) {
        idxs[j + 1] = idxs[j]
        dist2s[j + 1] = dist2s[j]
        j--
      }
      idxs[j + 1] = keyIdx
      dist2s[j + 1] = keyD2
    }
    return
  }

  const mid = (lo + hi) >> 1
  const pivotD2 = dist2s[mid]
  const pivotIdx = idxs[mid]
  let i = lo
  let j = hi
  while (i <= j) {
    while (dist2s[i] < pivotD2 || (dist2s[i] === pivotD2 && idxs[i] < pivotIdx)) i++
    while (dist2s[j] > pivotD2 || (dist2s[j] === pivotD2 && idxs[j] > pivotIdx)) j--
    if (i <= j) {
      const ti = idxs[i]
      idxs[i] = idxs[j]
      idxs[j] = ti
      const td = dist2s[i]
      dist2s[i] = dist2s[j]
      dist2s[j] = td
      i++
      j--
    }
  }
  if (lo < j) sortNearBuffers(idxs, dist2s, lo, j)
  if (i < hi) sortNearBuffers(idxs, dist2s, i, hi)
}

/**
 * V2 上下车时序：玩家（flow-session）这一帧的 env.moving（小设施；big 宿主自己按停稳窗算）。
 * id = 项目 id，r = 玩家的 Rider（读阶段 / 座位号 / 计时），settled = 上一步落座过渡已走完（位姿到座位），
 * now = 本帧乘坐时钟（同 rideClock；sim 没给 rideClock 时用它，与本帧 NPC 问钩子同一时刻，钩子按座位一帧只问一次）。
 * 每帧 rider.step 前调一次：同时把玩家进度报给 sim（同班一起开把玩家算进未坐稳人数）。
 */
export type FlowPlayerMoving = (id: string, r: Rider, settled: boolean, now?: number) => boolean | null

/** 自由排队（12-10）：flow-session 玩家自己走时报给 sim 的两件事（只有 createCrowdSim 有；宿主按可选方法调）。 */
export interface FlowFreeApi {
  /** 在流程里每帧报一次；ghost = 已放行、还没过队首闸时离队首闸的剩余弧长（NaN = 无），队首的人照它停在玩家身后。 */
  flowPlayerFree(ghost: number): void
  /** 放行后玩家自己走开：同班不再等他。 */
  flowPlayerDrop(): void
  /** 取走上次以来玩家（自由走）从身后越过到前面的那个 NPC 下标（-1 = 没有）：插队信号。 */
  flowPlayerPassed(): number
  /**
   * 联机别的真人（12-10，只读，step 开头取一次；null / 空表 = 行为同改前）：按各自弧长排先后，
   * NPC 对每个真人让路（身后的停在真人弧长 + 0.8 m），真人身后的人（NPC、本机玩家）这班都不放。
   */
  setQueuePeers(src: (() => readonly Readonly<FlowPeerState>[]) | null): void
  /** 离场单列（12-10 晚）：玩家在项目 id 离座 / 出口段每帧报 exitLeft（NaN = 不在），返回他的下限（前人身后停；-Infinity = 无限制），身后的 NPC 停在他身后。 */
  flowPlayerExit(id: string, left: number): number
}

const NO_PEERS: readonly Readonly<FlowPeerState>[] = Object.freeze([]) as readonly Readonly<FlowPeerState>[]

/** 创建笑满天园区游客纯模拟实例。 */
export function createCrowdSim(opts: CrowdSimOptions): CrowdSim & {
  nearAgents(focus: XZ, radius: number, max: number, out?: GuestAgent[]): GuestAgent[]
  activityCounts(): Record<GuestActivity, number>
  /** V2-A 真人乘客：流程游客此刻坐哪（项目 id / 阶段 / 乘坐秒数 / 本批座位号）；不在流程里 null。 */
  flowSeat(i: number, out?: FlowSeatBuf): FlowSeatInfo | null
  /** V2 同班分组：游客此刻的组 id（-1 = 单人 / 不在组里）。 */
  flowGroup(i: number): number
  /** V2 上下车时序：排队中离队首还有多少米（不在排队 = 0）。 */
  flowLeft(i: number): number
  flowPlayerMoving: FlowPlayerMoving
} & FlowFreeApi {
  const { paths, destinations, tier } = opts
  const graph = paths.graph
  const tierCfg = CROWD_TIER[tier]
  const count = tierCfg.simulated
  const nearRadiusM = opts.nearRadiusM ?? DEFAULT_NEAR_RADIUS_M
  const nearR2 = nearRadiusM * nearRadiusM
  const farPeriod = 1 / tierCfg.farHz
  const rng = createRng(opts.seed ?? DEFAULT_SEED)

  const landComp = computeNodeComponents(graph, true)
  const destCount = destinations.length
  const destStride = Math.max(1, destCount)
  const destById = new Map<string, number>()
  const destStates: DestState[] = []
  const destCompSet = new Set<number>()

  let maxBrightWeight = 0
  for (let i = 0; i < destCount; i++) {
    const d = destinations[i]
    if ((d.kind === 'photo' || d.kind === 'linger') && d.weight > maxBrightWeight) {
      maxBrightWeight = d.weight
    }
  }
  const dayWeights = new Float64Array(destCount)
  const nightWeights = new Float64Array(destCount)
  const exitWeights = new Float64Array(destCount)
  let hasExitDest = false

  for (let i = 0; i < destCount; i++) {
    const spec = destinations[i]
    destById.set(spec.id, i)
    const hit = spec.flow ? flowJoinRoad(paths, spec.flow.geo) : paths.nearest(spec.at[0], spec.at[1])
    const roadEdge = hit ? hit.edge : 0
    const roadS = hit ? hit.s : 0
    const roadPt = graph.edges.length > 0 ? paths.pointAt(roadEdge, roadS) : { x: spec.at[0], z: spec.at[1], dx: 1, dz: 0 }
    const atDistToRoad = hit ? hit.dist : 0
    const anchorX = atDistToRoad <= 2.2 ? spec.at[0] : roadPt.x
    const anchorZ = atDistToRoad <= 2.2 ? spec.at[1] : roadPt.z
    const edgeObj = graph.edges[roadEdge]
    const compId = edgeObj ? landComp[edgeObj.a] : 0
    destCompSet.add(compId)

    const capacity = Math.max(1, Math.floor(spec.capacity ?? 12))
    const rounds = Math.max(1, Math.floor(spec.rounds ?? QUEUE_ROUNDS.ride))
    const cycleS = Math.max(1, spec.cycleS ?? 25)
    const demandTier = demandTierOf(spec.id)

    // 排队折线：未提供时沿入口园路边向内生成默认折线，确保始终贴路
    let queuePts: readonly XZ[]
    if (spec.queue && spec.queue.length >= 2) {
      queuePts = spec.queue
    } else if (edgeObj && edgeObj.lengthM > 0.5) {
      const span = Math.min(14, edgeObj.lengthM)
      const tailS = roadS >= span ? roadS - span : Math.min(edgeObj.lengthM, roadS + span)
      const tailPt = paths.pointAt(roadEdge, tailS)
      queuePts = [
        [roadPt.x, roadPt.z],
        [tailPt.x, tailPt.z],
      ]
    } else {
      queuePts = [[anchorX, anchorZ]]
    }
    const queueCumLen = buildPolylineCumLen(queuePts)
    const queueTotalLen = queueCumLen.length > 0 ? queueCumLen[queueCumLen.length - 1] : 0
    const mazeSlots = Math.floor(queueTotalLen / QUEUE_SPACING_M + 1e-6)

    // 游玩占位：优先队头（需在园路 3.5 m 内），否则回退入口园路点，确保单测范围合法
    const headPt = queuePts[0]
    const headNear = headPt ? paths.nearest(headPt[0], headPt[1], 3.5) : null
    const rideX = headNear && headPt ? headPt[0] : anchorX
    const rideZ = headNear && headPt ? headPt[1] : anchorZ
    const rdx = spec.at[0] - rideX
    const rdz = spec.at[1] - rideZ
    const rideYaw = rdx * rdx + rdz * rdz > 1e-4 ? yawFacing(rdx, rdz) : yawFacing(roadPt.dx, roadPt.dz)

    destStates.push({
      index: i,
      spec,
      roadEdge,
      roadS,
      roadX: roadPt.x,
      roadZ: roadPt.z,
      anchorX,
      anchorZ,
      atDistToRoad,
      compId,
      capacity,
      rounds,
      tier: demandTier,
      slots: demandTier ? mazeSlots : Math.min(mazeSlots, rounds * capacity),
      cycleS,
      queuePts,
      queueCumLen,
      queueTotalLen,
      rideX,
      rideZ,
      rideYaw,
      queueIds: [],
      nextDispatchAt: cycleS,
      lastDispatchAt: -Infinity,
      ...flowState(spec),
      lastWindow: -1,
      batch: [],
      goSerial: -1,
      goneAt: -Infinity,
      hookT: new Float64Array(Math.max(1, capacity)).fill(NaN),
      hookV: new Int8Array(Math.max(1, capacity)),
    })

    const w = Math.max(0, spec.weight)
    if (spec.kind === 'exit') {
      hasExitDest = true
      exitWeights[i] = w > 0 ? w : 1
    } else {
      dayWeights[i] = w
      if (spec.kind === 'photo' || spec.kind === 'linger') {
        const brightRatio = maxBrightWeight > 0 ? w / maxBrightWeight : 1
        nightWeights[i] = w * (1 + 2.5 * brightRatio * brightRatio)
      } else if (spec.kind === 'bench') {
        nightWeights[i] = w * 0.7
      } else {
        nightWeights[i] = w * 0.85
      }
    }
  }

  // 初始散布边集：按边长加权，优先选择与目的地同连通分量的非渡船边
  const walkEdges: PathEdge[] = []
  for (let i = 0; i < graph.edges.length; i++) {
    const e = graph.edges[i]
    if (e.kind === 'ferry' || e.lengthM <= 1e-4) continue
    if (destCompSet.size === 0 || destCompSet.has(landComp[e.a])) {
      walkEdges.push(e)
    }
  }
  if (walkEdges.length === 0) {
    for (let i = 0; i < graph.edges.length; i++) {
      if (graph.edges[i].lengthM > 1e-4) walkEdges.push(graph.edges[i])
    }
  }
  const edgeCumLen = new Float64Array(walkEdges.length)
  let totalWalkLen = 0
  for (let i = 0; i < walkEdges.length; i++) {
    totalWalkLen += walkEdges[i].lengthM
    edgeCumLen[i] = totalWalkLen
  }

  // 预处理重生点（缺省用目的地园路入口）
  const spawns: SpawnState[] = []
  const rawSpawns = opts.spawn && opts.spawn.length > 0 ? opts.spawn : null
  if (rawSpawns) {
    for (let i = 0; i < rawSpawns.length; i++) {
      const sp = rawSpawns[i]
      const hit = paths.nearest(sp[0], sp[1])
      if (!hit) continue
      const pt = paths.pointAt(hit.edge, hit.s)
      const e = graph.edges[hit.edge]
      spawns.push({ edge: hit.edge, s: hit.s, x: pt.x, z: pt.z, compId: e ? landComp[e.a] : 0 })
    }
  } else {
    for (let i = 0; i < destStates.length; i++) {
      const d = destStates[i]
      spawns.push({ edge: d.roadEdge, s: d.roadS, x: d.roadX, z: d.roadZ, compId: d.compId })
    }
  }
  if (spawns.length === 0 && walkEdges.length > 0) {
    const e0 = walkEdges[0]
    const pt = paths.pointAt(e0.id, e0.lengthM * 0.5)
    spawns.push({ edge: e0.id, s: e0.lengthM * 0.5, x: pt.x, z: pt.z, compId: landComp[e0.a] })
  }

  const follow = FOLLOW[tier]
  const donorR2 = (tierCfg.midDraw + 20) ** 2
  const queueDonorR2 = follow.queueDonorM ** 2
  const queueScanR2 = Math.max(follow.r, FAR_FLOOR_M[tier]) ** 2
  const followCand = new Int32Array(destStride)
  const followCum = new Float64Array(destStride)
  const queueCand = new Int32Array(destStride)
  const queueCum = new Float64Array(destStride)
  let followClock = 0
  let followDonor = 0
  let lastFx = Number.NaN
  let lastFz = Number.NaN

  // LRU 路线缓存（key = startEdgeId * destStride + destIdx，容量 <= 256）
  const routeCache = new Map<number, CachedRoute | null>()
  const tmpFrom: [number, number] = [0, 0]
  const tmpTo: [number, number] = [0, 0]
  const tmpPose: PoseScratch = { x: 0, z: 0, yaw: 0 }

  function getCachedRoute(startEdgeId: number, destIdx: number): CachedRoute | null {
    const key = startEdgeId * destStride + destIdx
    if (routeCache.has(key)) {
      const hit = routeCache.get(key) ?? null
      routeCache.delete(key)
      routeCache.set(key, hit)
      return hit
    }
    const startEdge = graph.edges[startEdgeId]
    const dest = destStates[destIdx]
    if (!startEdge || !dest) return null

    const midPt = paths.pointAt(startEdgeId, startEdge.lengthM * 0.5)
    tmpFrom[0] = midPt.x
    tmpFrom[1] = midPt.z
    tmpTo[0] = dest.roadX
    tmpTo[1] = dest.roadZ

    let rawRoute = paths.route(tmpFrom, tmpTo, AVOID_FERRY)
    if (!rawRoute) rawRoute = paths.route(tmpFrom, tmpTo)
    const segs = rawRoute && rawRoute.edges.length > 0 ? compileRouteSegments(graph, rawRoute, startEdgeId, dest.roadX, dest.roadZ) : null
    const entry: CachedRoute | null = segs ? { segs, rest: routeRest(segs) } : null

    if (routeCache.size >= MAX_ROUTE_CACHE) {
      const oldest = routeCache.keys().next()
      if (!oldest.done) routeCache.delete(oldest.value)
    }
    routeCache.set(key, entry)
    return entry
  }

  // 平行状态缓冲（全部预分配，step 期间零分配）
  const agents: GuestAgent[] = new Array(count)
  const laneOffset = new Float64Array(count)
  const destIdxArr = new Int32Array(count)
  const routeArr: (CachedRoute | null)[] = new Array(count)
  const segIdxArr = new Int32Array(count)
  const lastDirArr = new Int8Array(count)
  const lastUpdateAt = new Float64Array(count)
  const nextFarAt = new Float64Array(count)
  const lastChoiceAt = new Float64Array(count)
  const nearIdxBuf = new Int32Array(count)
  const nearDist2Buf = new Float64Array(count)

  let simTime = 0

  function randomSpeed(): number {
    return rng() < 0.1 ? 0.7 + rng() * 0.4 : 0.9 + rng() * 0.6
  }

  function sampleInitialEdgeAndS(): { edge: number; s: number } {
    if (walkEdges.length === 0) return { edge: 0, s: 0 }
    const u = rng() * totalWalkLen
    let lo = 0
    let hi = walkEdges.length - 1
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (edgeCumLen[mid] < u) lo = mid + 1
      else hi = mid
    }
    const prev = lo > 0 ? edgeCumLen[lo - 1] : 0
    const e = walkEdges[lo]
    return { edge: e.id, s: clamp(u - prev, 0, e.lengthM) }
  }

  function updateWalkPose(i: number, dir: 1 | -1): void {
    const a = agents[i]
    const e = graph.edges[a.edge]
    if (!e) return
    const pt = paths.pointAt(a.edge, a.s)
    const dx = dir > 0 ? pt.dx : -pt.dx
    const dz = dir > 0 ? pt.dz : -pt.dz
    // 园区坐标 x 东 z 南：行进方向 (dx, dz) 的右侧法向为 (-dz, dx)，对向自然错开
    const maxLat = Math.max(0.2, Math.min(1.4, e.widthM * 0.5 - 0.3))
    const lat = clamp(laneOffset[i], -maxLat, maxLat)
    a.x = pt.x + -dz * lat
    a.z = pt.z + dx * lat
    a.yaw = yawFacing(dx, dz)
  }

  function pickExitDest(compId: number): number {
    let total = 0
    for (let i = 0; i < destCount; i++) {
      if (exitWeights[i] > 0 && destStates[i].compId === compId) total += exitWeights[i]
    }
    const filterComp = total > 0
    if (!filterComp) {
      for (let i = 0; i < destCount; i++) total += exitWeights[i]
    }
    if (total <= 0) return -1
    let r = rng() * total
    let fallback = -1
    for (let i = 0; i < destCount; i++) {
      const w = exitWeights[i]
      if (w <= 0 || (filterComp && destStates[i].compId !== compId)) continue
      fallback = i
      r -= w
      if (r <= 0) return i
    }
    return fallback
  }

  /**
   * 挑下一站（排除 excludeIdx、同连通分量优先）：基础权重 × 远近衰减（demand.reach，偏近处）；
   * 项目再乘需求增益（demand.demandGain：已排 + 在路上的人到目标上沿就是 0，排满的项目没人再往那走）。
   */
  function pickRegularDest(compId: number, excludeIdx: number, night: number, x: number, z: number): number {
    const base = night > 0.5 ? nightWeights : dayWeights
    for (let i = 0; i < destCount; i++) {
      const d = destStates[i]
      if (d.spec.kind === 'exit') {
        pickW[i] = 0
        continue
      }
      let w = base[i]
      if (w > 0 && d.spec.kind === 'attraction') w *= attractionGain(d, night)
      pickW[i] = w > 0 ? w * reach(Math.hypot(d.roadX - x, d.roadZ - z)) : 0
    }
    const weights = pickW
    let total = 0
    let eligibleCount = 0
    for (let i = 0; i < destCount; i++) {
      if (destStates[i].spec.kind === 'exit') continue
      if (destStates[i].compId !== compId) continue
      if (i === excludeIdx) continue
      eligibleCount++
      total += weights[i]
    }
    // 若同分量仅剩 excludeIdx 或无同分量目标，则依次放宽约束
    let allowExclude = false
    let filterComp = true
    if (eligibleCount === 0) {
      allowExclude = true
      for (let i = 0; i < destCount; i++) {
        if (destStates[i].spec.kind === 'exit') continue
        if (destStates[i].compId !== compId) continue
        eligibleCount++
        total += weights[i]
      }
    }
    if (eligibleCount === 0) {
      filterComp = false
      for (let i = 0; i < destCount; i++) {
        if (destStates[i].spec.kind === 'exit') continue
        eligibleCount++
        total += weights[i]
      }
    }
    if (eligibleCount === 0) return -1

    const uniform = total <= 0
    let r = rng() * (uniform ? eligibleCount : total)
    let fallback = -1
    for (let i = 0; i < destCount; i++) {
      if (destStates[i].spec.kind === 'exit') continue
      if (filterComp && destStates[i].compId !== compId) continue
      if (!allowExclude && i === excludeIdx) continue
      fallback = i
      r -= uniform ? 1 : weights[i]
      if (r <= 0) return i
    }
    return fallback
  }

  function assignRouteToDest(i: number, destIdx: number, activity: 'walk' | 'leave'): boolean {
    const a = agents[i]
    const cached = getCachedRoute(a.edge, destIdx)
    if (!cached || cached.segs.length === 0) return false
    const firstSeg = cached.segs[0]
    if (firstSeg.edgeId !== a.edge) {
      a.edge = firstSeg.edgeId
      a.s = firstSeg.s0
    }
    const dir: 1 | -1 =
      Math.abs(firstSeg.s1 - a.s) > 1e-6 ? (firstSeg.s1 >= a.s ? 1 : -1) : firstSeg.dir
    a.activity = activity
    a.target = destStates[destIdx].spec.id
    a.until = Infinity
    destIdxArr[i] = destIdx
    setEnroute(i, activity === 'walk' && destStates[destIdx].spec.kind === 'attraction' ? destIdx : -1)
    routeArr[i] = cached
    segIdxArr[i] = 0
    lastDirArr[i] = dir
    updateWalkPose(i, dir)
    return true
  }

  // ── 玩家排队（哨兵 PLAYER 进 queueIds，与游客同一条队、同一套放行）──
  let playerDest = -1
  let playerBoarded: string | null = null
  const playerPose = { x: 0, z: 0, yaw: 0 }
  /** ② 玩家离队首的物理剩余弧长（joinQueue / playerQueue 传入；牌坊外入队 = 队长 + 牌坊外 1 m）。 */
  let playerLeftState = 0
  /** 玩家物理弧长是否有真 rider 在报（flow-session 每帧 playerQueue(qArc)）；没有（纯 sim 单测）按落位队位估算。 */
  let playerLeftLive = false
  /** ② 玩家 queue 段剩余弧长下限（syncQueueCaps 前到后传播；0 = 队首无限制）。 */
  let playerCapLeft = 0
  /** 第 21 条：玩家本队是否已等过至少一班满员发车（后续班次保持 ≤60 s 节奏不再等 4 分钟）。 */
  let playerMultiRound = false
  /** ② 同帧按队序前置步进标记（消除队内 1 帧跟车波滞后，零分配）。 */
  const queueStepped = new Uint32Array(count)
  let stepTick = 0
  const npcQueued = (d: DestState): number => d.queueIds.length - (playerDest === d.index ? 1 : 0)
  /** 正走去各项目排队的游客数；enrouteOf[i] = 游客 i 正走向的项目下标（-1 = 不是去排队）。 */
  const enroute = new Int32Array(destStride)
  const enrouteOf = new Int32Array(count).fill(-1)
  /** 跟随补队派去的游客（不论远近都算进缺口，换目的地即清）。 */
  const fillOf = new Uint8Array(count)
  function setEnroute(i: number, di: number): void {
    const prev = enrouteOf[i]
    if (prev === di) return
    if (prev >= 0) enroute[prev]--
    enrouteOf[i] = di
    if (di >= 0) enroute[di]++
    fillOf[i] = 0
  }
  /** 各项目近处在途人数（demand.ENROUTE_NEAR_M 内 + 补队派去的）：每轮跟随开头重数，期间派人就地加。 */
  const nearEnroute = new Int32Array(destStride)
  /** 游客 i 沿当前路线还剩几米园路（没路线 = 0）。 */
  function routeLeft(i: number): number {
    const r = routeArr[i]
    const k = segIdxArr[i]
    if (!r || k >= r.segs.length) return 0
    return Math.abs(r.segs[k].s1 - agents[i].s) + r.rest[k]
  }
  function countNearEnroute(): void {
    nearEnroute.fill(0)
    for (let i = 0; i < count; i++) {
      const di = enrouteOf[i]
      if (di >= 0 && (fillOf[i] || routeLeft(i) <= ENROUTE_NEAR_M)) nearEnroute[di]++
    }
  }
  /** 跟随把游客 i 派去补队 di（已 assignRouteToDest）：记成近处在途。 */
  function markFill(i: number, di: number): void {
    fillOf[i] = 1
    nearEnroute[di]++
  }
  const bandBuf: QueueBand = { lo: 0, hi: 0 }
  const pickW = new Float64Array(destStride)
  let curFx = Number.NaN
  let curFz = Number.NaN
  /**
   * 各队目标系数 = 离玩家远近（demand.localScale：画不到的远处队目标降下来，人留给玩家身边的队）
   * × 人数预算份额（demand.budgetShare：低模圈 FAR_FLOOR_M 里的远队先发保底名额做低模占位、不清空，其余由近到远分）。
   * step 开头按玩家位置重算（allotQueues）；没登记需求档的不用。
   */
  const queueScale = new Float64Array(destStride).fill(1)
  const queueShare = new Float64Array(destStride)
  const queueNeed = new Float64Array(destStride)
  const queueFull = new Float64Array(destStride)
  const queueFloor = new Float64Array(destStride)
  const queueDist = new Float64Array(destStride)
  /** 带需求档的队下标，按离玩家园路点远近排（插入排序：玩家走动时近乎有序，几乎不挪）。 */
  const queueOrder = Int32Array.from(destStates.filter(d => d.tier).map(d => d.index))
  const queueBudget = QUEUE_BUDGET * count
  function allotQueues(fx: number, fz: number, night: number): void {
    const n = queueOrder.length
    for (let k = 0; k < n; k++) {
      const d = destStates[queueOrder[k]]
      const dist = Math.hypot(d.roadX - fx, d.roadZ - fz)
      const s = localScale(dist, tier)
      const full = setpoint(queueBand(d.tier!, d.slots, night, bandBuf, 1))
      const floor = farFloor(full, dist, tier)
      queueDist[d.index] = dist
      queueScale[d.index] = s
      queueFull[d.index] = full
      queueFloor[d.index] = floor
      queueNeed[d.index] = Math.max(full * s, floor)
    }
    for (let k = 1; k < n; k++) {
      const v = queueOrder[k]
      let j = k - 1
      while (j >= 0 && queueDist[queueOrder[j]] > queueDist[v]) {
        queueOrder[j + 1] = queueOrder[j]
        j--
      }
      queueOrder[j + 1] = v
    }
    budgetShare(queueOrder, n, queueNeed, queueBudget, queueShare, queueFloor)
    for (let k = 0; k < n; k++) {
      const i = queueOrder[k]
      queueScale[i] = queueFull[i] > 0 ? Math.min(1, (queueNeed[i] * queueShare[i]) / queueFull[i]) : queueScale[i] * queueShare[i]
    }
  }
  const scaleOf = (d: DestState): number => (Number.isFinite(curFx) ? queueScale[d.index] : 1)
  /** 项目此刻的选点增益（已排游客 + 在路上的人 → demand.demandGain，到目标上沿 = 0）。 */
  function attractionGain(d: DestState, night: number): number {
    if (!d.tier) return 1
    queueBand(d.tier, d.slots, night, bandBuf, scaleOf(d))
    return demandGain(npcQueued(d) + ENROUTE_WEIGHT * enroute[d.index], bandBuf, d.tier)
  }
  /**
   * 队 d 还要补几人（demand.fillNeed：补到设定点、不超上沿；没登记需求档的为 0）：
   * 排着的 + 近处在途的算已补上，远处在途的不占缺口（demand.ENROUTE_NEAR_M）。只在 followPlayer 里用（nearEnroute 每轮开头重数）。
   */
  function queueDeficit(d: DestState, night: number): number {
    if (!d.tier) return 0
    queueBand(d.tier, d.slots, night, bandBuf, scaleOf(d))
    return Math.max(fillNeed(npcQueued(d) + nearEnroute[d.index], bandBuf), playerSeatGap(d))
  }
  /** 玩家排着这条流程项目队：按本班空座补（容量 − 玩家 − 远端同伴 − 已排 − 近处在途），不超队位上限；否则 0。 */
  function playerSeatGap(d: DestState): number {
    if (playerDest !== d.index || !d.flow) return 0
    const queued = npcQueued(d)
    const gap = d.capacity - 1 - rideParty().length - queued - nearEnroute[d.index]
    return Math.max(0, Math.min(gap, d.slots - queued))
  }
  /** 本班最多放几个 NPC（demand.npcBatch）；玩家在这条队里 → 满座放行（玩家只等 0–rounds 轮）。 */
  let curNight = 0
  /** 各项目上次放 NPC 上车的时刻（npcBatch 攒人用）。 */
  const lastRelease = new Float64Array(destStride).fill(-Infinity)
  function batchCap(d: DestState): number {
    if (playerDest === d.index || !d.tier) return d.capacity
    queueBand(d.tier, d.slots, curNight, bandBuf, scaleOf(d))
    const n = npcBatch(npcQueued(d), d.capacity, bandBuf, simTime - lastRelease[d.index])
    if (n > 0) lastRelease[d.index] = simTime
    return n
  }
  /** 还能再排一个游客：折线没排满，且游客不超过上限 slots。 */
  const canQueue = (d: DestState): boolean => (d.queueIds.length + 1) * QUEUE_SPACING_M <= d.queueTotalLen && npcQueued(d) < d.slots
  /**
   * 第 21 条：判断玩家所在非大设施是否已满足收紧周期条件（零分配）：
   * 已跨班 / 玩家物理排在第 2+ 班 / 第 1 班全员已走到 reachM 内满载就绪；
   * 玩家在第 1 班且 EMPTYCAR 补人还在路上时不提前发车，免得甩下补人发空车。
   */
  function batchReadyForPlayer(d: DestState): boolean {
    if (playerMultiRound) return true
    const q = d.queueIds
    if (q.length < d.capacity) return false
    const pIdx = q.indexOf(PLAYER)
    if (pIdx >= d.capacity) {
      playerMultiRound = true
      return true
    }
    const lim = reachM(d.capacity)
    for (let k = 0; k < d.capacity; k++) {
      const aid = q[k]
      if (aid !== PLAYER && (d.riders!.get(aid)?.left ?? Infinity) > lim) return false
    }
    return true
  }
  const dispatchEvery = (d: DestState): number => {
    if (playerDest !== d.index) return d.cycleS
    if (!d.flow) return clamp(d.cycleS, PLAYER_CYCLE_MIN_S, PLAYER_CYCLE_MAX_S)
    // 第 21 条：非大设施流程项目排到多班或首班满载就绪时发车间隔封顶 60 s；
    // 首班仍在等 EMPTYCAR 补人走近时保持原周期，不发空车
    if (!d.flow.big && batchReadyForPlayer(d)) {
      return Math.min(d.cycleS, Math.max(FLOW_PLAYER_CYCLE_MAX_S, Math.ceil(d.flow.rideS + 15)))
    }
    return d.cycleS
  }
  /** 第 21 条：玩家在多班或满载就绪的非大设施队列时收紧过长等待，但严守距上一班放行 ≥ every 防撞车/叠座。 */
  function clampPlayerDispatch(d: DestState): void {
    if (playerDest !== d.index || !d.flow || d.flow.big) return
    if (!batchReadyForPlayer(d)) return
    const every = dispatchEvery(d)
    const wait = d.nextDispatchAt - simTime
    if (wait > every) {
      d.nextDispatchAt = Math.min(
        d.nextDispatchAt,
        Math.max(d.lastDispatchAt + every, simTime + Math.max(15, wait % every)),
      )
    }
  }
  const rideClock = opts.rideClock ?? (() => simTime)
  /** 本轮被放行的玩家：项目 id + 本批座位号（读一次即清）。 */
  let playerSeat = 0

  // ── V2 同班分组（ride-groups.ts）：只管流程项目；组 id 存 grpOf（-1 = 单人），队列里同组挨着 ──
  const grpOf = new Int32Array(count).fill(-1)
  /** 游客所在班号（全园唯一；-1 = 不在哪班）与放行时刻（同班一起开最多等 HOLD_MAX_S）。 */
  const batchOf = new Int32Array(count).fill(-1)
  /** 上座点错开权重（0..1，flowStep 渐变）与复用的偏移缓冲。 */
  const stackW = new Float32Array(count)
  const stackTmp = { x: 0, z: 0 }
  const admitAt = new Float64Array(count)
  let serialN = 0
  /**
   * 玩家所在班（同班一起开把玩家也算进去）：项目下标（-1 = 不在哪班）/ 班号 / 放行时刻 /
   * 阶段（flow-session 每帧经 flowPlayerMoving 报：0 = 还没坐稳，1 = 坐稳了，2 = 在 ride，3 = 走了）/ 最近一次报的 simTime。
   */
  let pDest = -1
  let pSerial = -1
  let pAdmitAt = 0
  let pPhase = 3
  let pSeenAt = -Infinity
  /** 自由排队：最近一次 flowPlayerFree 的 simTime；放行后还在队首闸前的离队首剩余弧长（NaN = 无）；倒走让位起算时刻与上一帧弧长。 */
  let pFreeAt = -Infinity
  let pGhostLeft = NaN
  let pYieldSince = -1
  let pPrevLeft = 0
  /** 刚让过位的那人（还没从玩家身边走过去之前，不因为「他在玩家身后」又把玩家换回他前面，防来回换）。 */
  let pYieldId = -1
  /** 上次 flowPlayerPassed 以来玩家越过的那个 NPC（-1 = 没有）。 */
  let pPassed = -1
  /** 联机别的真人：源与本帧快照（step 开头取一次；没接 = 空表）。 */
  let peerSrc: (() => readonly Readonly<FlowPeerState>[]) | null = null
  let peersNow: readonly Readonly<FlowPeerState>[] = NO_PEERS
  const exitFile = createExitFile()
  /** 排在 left 处的 NPC：前面（弧长更小）最近那位真人的弧长 + GAP_PLAYER（没有 = -Infinity）。 */
  function peerCap(d: DestState, left: number): number {
    let c = -Infinity
    for (let i = 0; i < peersNow.length; i++) {
      const a = peerQueueArc(peersNow[i], d.spec.id)
      if (a < left && a + GAP_PLAYER > c) c = a + GAP_PLAYER
    }
    return c
  }
  /** d 这条队里最靠前那位真人的弧长（NaN = 没有）。 */
  function peerFront(d: DestState): number {
    let m = Infinity
    for (let i = 0; i < peersNow.length; i++) {
      const a = peerQueueArc(peersNow[i], d.spec.id)
      if (a < m) m = a
    }
    return m < Infinity ? m : NaN
  }
  /** d 这条队里弧长小于 left 的真人数。 */
  function peersAhead(d: DestState, left: number): number {
    let n = 0
    for (let i = 0; i < peersNow.length; i++) if (peerQueueArc(peersNow[i], d.spec.id) < left) n++
    return n
  }
  const freeLive = (): boolean => simTime - pFreeAt <= FREE_LIVE_S
  /** 已放行玩家还没过 d 的队首闸：队里最前面的人照这个弧长 + GAP_PLAYER 停（NaN = 不管）。 */
  const ghostOf = (d: DestState): number => (pDest === d.index && playerDest !== d.index && pPhase === 0 && freeLive() && pGhostLeft > 0 ? pGhostLeft : NaN)
  /** 分组用独立随机流（不扰动主 rng 的游客选点序列）。 */
  const grng = createRng((opts.seed ?? DEFAULT_SEED) ^ 0x5bd1e995)
  let nextGroup = 0
  /** 开场 / 跟随直接落位（画面外）时与队尾成组：每个项目当前在凑的组与还差几人。 */
  const seedGrp = new Int32Array(destCount).fill(-1)
  const seedLeft = new Int32Array(destCount)
  /** 已放行过的组（后到的掉队组员不再往队里插，单独排队尾）；超 4096 清一次。 */
  const boardedGroups = new Set<number>()
  /** 开场散布中：不拉伴（开场直接落位的另按 seedGrp 成组，免得同伴一个落位一个还在半路）。 */
  let seeding = true
  const slotBuf: number[] = []
  const entryBuf: QueueEntry[] = []
  function entriesOf(d: DestState): QueueEntry[] {
    entryBuf.length = 0
    for (const aid of d.queueIds) entryBuf.push(aid === PLAYER ? { id: PLAYER, group: PLAYER_GROUP, size: 1 + rideParty().length } : { id: aid, group: grpOf[aid] })
    return entryBuf
  }
  /** 流程项目重排队位：同组往组心收拢（queueSlots），玩家按整数队位。 */
  function reslot(d: DestState): void {
    const q = d.queueIds
    const e = entriesOf(d)
    const s = queueSlots(e, slotBuf)
    publishQueue(d.spec.id, e)
    for (let k = 0; k < q.length; k++) {
      if (q[k] === PLAYER) placeInQueue(PLAYER, d, k)
      else d.riders!.get(q[k])?.setSlot(s[k])
    }
    syncQueueCaps(d)
  }
  /** ② 队内成员离队首的物理剩余弧长（PLAYER = flow-session 报的 playerLeft，没真 rider 在报按落位队位 k × 0.7 估；NPC = rider.qArc）。 */
  function leftOf(d: DestState, aid: number, k: number): number {
    if (aid !== PLAYER) return d.riders!.get(aid)?.qArc ?? Infinity
    return playerLeftLive ? playerLeftState : Math.min(k * QUEUE_SPACING_M, d.queueTotalLen)
  }
  /**
   * ② 每帧队距下限（零分配）：从前到后传播 cap = 前人 left + gap（同组 0.42 / NPC 间 0.58 / 涉及玩家 0.80），
   * 链式单调防连环穿模；前人刚入队还在远方（反超后人 > 3 m）时不强行逼退已站好的后人。
   */
  function syncQueueCaps(d: DestState): void {
    const q = d.queueIds
    // 放行后还在队首闸前的玩家（自由走）当虚位前人：队首的人停在他身后 GAP_PLAYER
    const ghost = ghostOf(d)
    let hasPrev = !Number.isNaN(ghost)
    let prevLeft = hasPrev ? ghost : 0
    let prevAid = PLAYER
    for (let k = 0; k < q.length; k++) {
      const aid = q[k]
      const cur = leftOf(d, aid, k)
      if (!Number.isFinite(cur)) continue
      if (!hasPrev) {
        if (aid === PLAYER) playerCapLeft = peersNow.length ? Math.max(0, peerCap(d, cur)) : 0
        else d.riders?.get(aid)?.setCap(peersNow.length ? Math.max(0, peerCap(d, cur)) : 0)
        prevLeft = cur
        hasPrev = true
      } else {
        const hasPlayer = aid === PLAYER || prevAid === PLAYER
        const sameGrp = !hasPlayer && grpOf[aid] >= 0 && grpOf[aid] === grpOf[prevAid]
        const gap = hasPlayer ? GAP_PLAYER : sameGrp ? GAP_SAME_GROUP : GAP_QUEUE
        const adv = prevLeft + gap
        const far = adv > cur + 3
        const cap = far ? cur : adv
        if (aid === PLAYER) playerCapLeft = peersNow.length ? Math.max(cap, peerCap(d, cur)) : cap
        else d.riders?.get(aid)?.setCap(peersNow.length ? Math.max(cap, peerCap(d, cur)) : cap)
        prevLeft = far ? cur : Math.max(cur, adv)
      }
      prevAid = aid
    }
  }
  /** 游客进流程项目的队：组员后到插到本组最后一人身后；直接落位的按比例与队尾凑组。 */
  function joinFlowQueue(i: number, d: DestState, snap: boolean): void {
    const q = d.queueIds
    let at = q.length
    if (grpOf[i] >= 0 && boardedGroups.has(grpOf[i])) grpOf[i] = -1
    const g = grpOf[i]
    if (g >= 0) {
      for (let k = q.length - 1; k >= 0; k--) {
        if (q[k] !== PLAYER && grpOf[q[k]] === g) {
          at = k + 1
          break
        }
      }
    } else if (snap) {
      const tail = q.length > 0 ? q[q.length - 1] : PLAYER
      if (seedLeft[d.index] > 0 && tail !== PLAYER && grpOf[tail] === seedGrp[d.index]) {
        grpOf[i] = seedGrp[d.index]
        seedLeft[d.index]--
      } else {
        const n = Math.min(rollGroupSize(grng()), d.capacity)
        seedLeft[d.index] = n - 1
        if (n > 1) {
          grpOf[i] = nextGroup++
          seedGrp[d.index] = grpOf[i]
        }
      }
    }
    // ② 后到同组 NPC 不插到物理上已更靠前的人之前：插入点那人离队首比新 NPC 初始 left 还近 → 解组排队尾
    if (!snap && at < q.length) {
      const a = agents[i]
      const arch = d.flow!.geo.arch
      const ax = arch.x + Math.sin(arch.yaw) * ARCH_OUT_M
      const az = arch.z + Math.cos(arch.yaw) * ARCH_OUT_M
      const newLeft = Math.hypot(a.x - ax, a.z - az) + ARCH_OUT_M + d.queueTotalLen
      if (leftOf(d, q[at], at) < newLeft - 0.5) {
        at = q.length
        grpOf[i] = -1
      }
    }
    // 掉队组员不插到玩家前面（玩家「前面 N 人」只减不增）：玩家在插入点之后就单独排队尾
    if (at < q.length && playerDest === d.index && q.indexOf(PLAYER) >= at) {
      at = q.length
      grpOf[i] = -1
    }
    if (!snap && at === q.length) seedLeft[d.index] = 0
    q.splice(at, 0, i)
    const s = queueSlots(entriesOf(d), slotBuf)
    flowJoin(i, d, s[at], snap)
    reslot(d)
  }
  /** 出发去流程项目：身边 RECRUIT_M 内正在逛的游客按比例结伴同去（同速、同目的地，一起进牌坊）。 */
  const recruitIdx: number[] = []
  const recruitD2: number[] = []
  function recruit(i: number, destIdx: number): void {
    if (seeding || grpOf[i] >= 0 || !destStates[destIdx]?.flow) return
    const want = Math.min(rollGroupSize(grng()), destStates[destIdx].capacity) - 1
    if (want <= 0) return
    const a = agents[i]
    recruitIdx.length = 0
    recruitD2.length = 0
    const r2 = RECRUIT_M * RECRUIT_M
    for (let j = 0; j < count; j++) {
      const b = agents[j]
      if (j === i || !b || b.activity !== 'walk' || grpOf[j] >= 0) continue
      const d2 = (b.x - a.x) ** 2 + (b.z - a.z) ** 2
      if (d2 > r2) continue
      let k = recruitIdx.length
      while (k > 0 && recruitD2[k - 1] > d2) k--
      recruitIdx.splice(k, 0, j)
      recruitD2.splice(k, 0, d2)
      if (recruitIdx.length > want) {
        recruitIdx.length = want
        recruitD2.length = want
      }
    }
    if (recruitIdx.length === 0) return
    const g = nextGroup++
    grpOf[i] = g
    for (const j of recruitIdx) {
      grpOf[j] = g
      if (!assignRouteToDest(j, destIdx, 'walk')) {
        grpOf[j] = -1
        continue
      }
      agents[j].speed = a.speed
      lastChoiceAt[j] = simTime
    }
  }

  /** 流程项目：游客入队（snap = 不在画面里，直接站到队位）。 */
  function flowJoin(i: number, d: DestState, slot: number, snap: boolean): void {
    const f = d.flow
    if (!f || !d.riders) return
    const a = agents[i]
    const minMps = playerDest === d.index ? 1.25 : 1.1
    const r = createRider(withFlowGeo(f.geo, d.spec.id), { rideS: f.rideS, auto: true, exitLine: true, walkMps: Math.min(FLOW_WALK_MPS, Math.max(minMps, a.speed)) })
    const from = { x: a.x, y: 0, z: a.z, yaw: a.yaw }
    if (snap) {
      sampleQueueSlot(d.queuePts, d.queueCumLen, d.queueTotalLen, slot, tmpPose, Math.min(Math.max(0, f.geo.headBackM ?? 0), QUEUE_SPACING_M))
      from.x = tmpPose.x
      from.z = tmpPose.z
      from.yaw = tmpPose.yaw
    }
    r.join(from, slot, snap ? undefined : false, snap ? undefined : joinVia(f.geo, from, d.roadX, d.roadZ))
    d.riders.set(i, r)
    stackW[i] = 0
    a.x = r.pose.x
    a.z = r.pose.z
    a.yaw = r.pose.yaw
  }

  /** 流程项目放行一批：按组分座（ride-groups planBoarding：不拆组、放不下整组等下一班、单人补空），玩家也在其中就记下座位号。 */
  function flowAdmit(d: DestState): void {
    const q = d.queueIds
    const layout = seatLayout(d.spec.id, d.capacity)
    // 只把队首够 batchCap 个 NPC 的整组交给分座（组不拆；切口之后的人原样留队）
    const entries = entriesOf(d).slice()
    const take = batchCap(d)
    let cut = entries.length
    let n = 0
    for (let k = 0; k < entries.length; k++) {
      const e = entries[k]
      const newGroup = k === 0 || e.group < 0 || e.group !== entries[k - 1].group
      if (newGroup && n >= take) {
        cut = k
        break
      }
      if (e.id !== PLAYER) n++
    }
    // 走不到的这班不放（小设施）：离队首 > reachM 的 NPC 起（整组退到组头）留到下一班；玩家报着真弧长（flow-session 每帧报）同 NPC 截
    // 没报弧长（旧接口 / 没真 rider）的玩家不截：排在切口后也照放；报了的放了也是隔着前面没放的人走过去，所以同 NPC 看走不走得到
    const pFree = playerLeftLive
    let reach = cut
    // 联机真人还在这条队里（排队 / 闸前）：排在他身后的人（NPC、自由走的本机玩家）这班都不放，谁也挤不掉别人的队位
    const pf = peersNow.length ? peerFront(d) : NaN
    if (!d.flow?.big || !Number.isNaN(pf)) {
      const lim = d.flow?.big ? pf : !Number.isNaN(pf) ? Math.min(pf, reachM(d.capacity)) : reachM(d.capacity)
      for (let k = 0; k < cut; k++) {
        const e = entries[k]
        const lk = e.id === PLAYER ? (pFree ? playerLeftState : 0) : (d.riders?.get(e.id)?.left ?? 0)
        if (!(lk > lim)) continue
        reach = k
        while (reach > 0 && e.group >= 0 && entries[reach - 1].group === e.group) reach--
        break
      }
    }
    const pick = entries.slice(0, reach)
    if (!pFree) for (let k = reach; k < cut; k++) if (entries[k].id === PLAYER) pick.push(entries[k])
    const plan = planBoarding(pick, layout)
    if (plan.picks.length === 0 && pick.length > 0 && pick[0].id !== PLAYER && pick[0].group >= 0) {
      // 队首整组比一班座位还多（旧组 / 改过容量）：拆成单人，不然整条队永远放不出人
      const g = pick[0].group
      let sz = 0
      for (let k = 0; k < pick.length; k++) if (pick[k].id !== PLAYER && pick[k].group === g) sz++
      if (sz > layout.capacity) {
        for (let k = 0; k < pick.length; k++) if (pick[k].id !== PLAYER && pick[k].group === g) grpOf[pick[k].id] = -1
      }
    }
    const seats: BatchSeat[] = []
    // 玩家那班坐不满：座号均匀撒开（只在放行瞬间分配；NPC 自己的班不动）
    let ss: number[][] | null = null
    if (plan.picks.some(p => p.id === PLAYER)) {
      ss = plan.picks.map(p => p.seats.slice())
      spreadSeats(ss, plan.picks.map(p => (p.id === PLAYER ? PLAYER_GROUP : grpOf[p.id])), layout)
    }
    // 本班放出了人（NPC 或玩家）才开新班号；上一班还在上客的人留在 batch 里照等自己那班（不被新班顶掉）
    let serial = -1
    for (let pk = 0; pk < plan.picks.length; pk++) {
      const p = plan.picks[pk]
      const pSeats = ss ? ss[pk] : p.seats
      const aid = p.id
      if (aid === PLAYER) {
        playerBoarded = d.spec.id
        playerSeat = pSeats[0]
        playerDest = -1
        playerLeftLive = false
        playerCapLeft = 0
        playerMultiRound = false
        if (serial < 0) {
          serial = ++serialN
          pruneBatch(d)
        }
        pDest = d.index
        pSerial = serial
        pAdmitAt = simTime
        pPhase = 0
        seats.push({ seat: pSeats[0], kind: 'player', id: PLAYER, group: PLAYER_GROUP })
        for (let k = 1; k < pSeats.length; k++) seats.push({ seat: pSeats[k], kind: 'remote', id: k - 1, group: PLAYER_GROUP })
        continue
      }
      const r = d.riders!.get(aid)
      if (r?.admit(pSeats[0])) {
        agents[aid].activity = 'board'
        if (serial < 0) {
          serial = ++serialN
          pruneBatch(d)
        }
        batchOf[aid] = serial
        admitAt[aid] = simTime
        d.batch.push(aid)
      }
      seats.push({ seat: pSeats[0], kind: 'npc', id: aid, group: grpOf[aid] })
      if (grpOf[aid] >= 0) {
        if (boardedGroups.size > 4096) boardedGroups.clear()
        boardedGroups.add(grpOf[aid])
      }
    }
    const taken = new Set<number>()
    for (const p of plan.picks) taken.add(p.id)
    const rest = q.filter(aid => !taken.has(aid))
    q.length = 0
    for (const aid of rest) q.push(aid)
    // 本班放行后玩家仍留在队里（多班/错过首发）→ 锁定多班节奏，下一班不退回 240 s
    if (playerDest === d.index && !d.flow!.big) playerMultiRound = true
    reslot(d)
    if (seats.length > 0) publishBatch(d.spec.id, layout, seats)
  }

  /** 流程项目逐游客推进；出口闸外 released → 回园路继续逛。 */
  function flowStep(i: number, d: DestState, dt: number, night: number): void {
    const a = agents[i]
    const r = d.riders!.get(i)!
    const env = d.flowEnv!
    ;(env as { moving: boolean | null }).moving = stepMoving(i, d, r)
    // 离座走线按此刻乘坐时钟现算座位（不靠渲染侧读座，项目不在画面里也对）
    ;(env as { now?: number }).now = rideClock()
    r.step(dt, env)
    // 上座点同点叠人：load 段按座号错开 0.6 m，权重 0.5 s 渐入渐出（进 seating 不跳）
    let w = stackW[i]
    w += clamp((r.stage === 'load' ? 1 : 0) - w, -STACK_FADE_PER_S * dt, STACK_FADE_PER_S * dt)
    stackW[i] = w
    a.x = r.pose.x
    a.z = r.pose.z
    if (w > 0) {
      // 方向取上客道末段（每个项目固定）：走线拐弯 / 进 seating 转身时偏移不跟着转，不会一帧横跳
      const b = d.flow!.geo.board
      const e = b[b.length - 1]
      const q = b[b.length - 2] ?? e
      stackOffset(r.slot, Math.atan2(-(e[0] - q[0]), -(e[1] - q[1])), stackTmp)
      a.x += w * stackTmp.x
      a.z += w * stackTmp.z
    }
    a.yaw = r.pose.yaw
    if (r.stage === 'idle') {
      stackW[i] = 0
      d.riders!.delete(i)
      grpOf[i] = -1
      batchOf[i] = -1
      const hit = paths.nearest(a.x, a.z)
      if (hit) {
        a.edge = hit.edge
        a.s = hit.s
      }
      a.activity = 'walk'
      startNextLeg(i, d.index, night, true)
      return
    }
    a.activity = flowActivity(r.stage)
  }

  /**
   * 本帧给这位游客的 env.moving（V2 上下车时序）：
   * - big：照停稳窗时钟（不变）；
   * - 小设施挂了 rideMovingHook（如卡丁车）：load / seating / ride / landed 段每帧每座位最多问一次（askHook，玩家与 NPC 共用缓存）
   *   （true = 在开：不上座、到点不下；false = 停着：坐好的等发车、开过一趟的下车）；
   *   防卡死：钩子说「停着」但这一段已满 rideS（车一直没开）/ 说「在开」但在上座点干等或车上坐满 stuckS，就按没挂钩子算；
   *   ride 段「停着」只在开过之后才下（ride-flow `moved && moving === false`），发车前的车位倒数 / 等灯不会被当成到站；
   * - 没挂钩子 / 钩子给 null：照 rideS 计时；seating 段坐好的等本班被放开（boardLatch，goSerial）再一起进 ride。
   */
  function stepMoving(i: number, d: DestState, r: Rider): boolean | null {
    const f = d.flow!
    if (f.big) return rideMoving(f.big, rideClock())
    const st = r.stage
    if (st !== 'load' && st !== 'seating' && st !== 'ride' && st !== 'landed') return null
    const m = guardHook(askHook(d, r.slot), st, r, f.rideS)
    if (m === null && st === 'seating' && batchOf[i] >= 0 && batchOf[i] !== d.goSerial) return false
    return m
  }

  /**
   * 问 rideMovingHook（没挂 = null）；同一座位同一时刻只问一次（hookT / hookV 按座位缓存，玩家与 NPC 共用）。
   * 缓存按乘坐时钟 t 记（不按 simTime）：玩家在 sim.step 前问、NPC 在 step 里问，同一帧 t 相同、simTime 差一步。
   */
  function askHook(d: DestState, k: number, t = rideClock()): boolean | null {
    const hook = rideMovingHook.get(d.spec.id)
    if (!hook) return null
    if (k >= 0 && k < d.hookT.length && d.hookT[k] === t) {
      const v = d.hookV[k]
      return v < 0 ? null : v === 1
    }
    const m = hook(k, t)
    if (k >= 0 && k < d.hookT.length) {
      d.hookT[k] = t
      d.hookV[k] = m === null ? -1 : m ? 1 : 0
    }
    return m
  }

  /** 钩子防卡死：「停着」但这一段已满 rideS / 「在开」但上座点干等或车上坐满 stuckS → 按没挂钩子算（null）。 */
  function guardHook(m: boolean | null, st: RideStage, r: Rider, rideS: number): boolean | null {
    if (m === false && (st === 'ride' ? r.rideT : r.stageT) >= rideS) return null
    if (m === true && (st === 'ride' ? r.rideT : st === 'load' ? r.stageT : 0) >= stuckS(rideS)) return null
    return m
  }

  /** 这位 NPC 还没坐稳（在过闸 / 上座点 / 按本次落座时长 rider.seatS 还没走完）：本帧步进完后算，下一步一定落座完才算稳。 */
  const unsettled = (rm: Rider): boolean => {
    const st = rm.stage
    return st === 'gate' || st === 'load' || (st === 'seating' && rm.stageT < rm.seatS - 1e-6)
  }
  /** 玩家在 d 的 s 班里、还在上客（没坐稳 / 坐稳了等开）。 */
  const playerIn = (d: DestState, s: number): boolean => pDest === d.index && pSerial === s && pPhase < 2
  /** 玩家正在 d 上 ride（1 s 没报过 = 会话已不在，不算，免得卡住放行）。 */
  const playerRiding = (d: DestState): boolean => pDest === d.index && pPhase === 2 && simTime - pSeenAt <= 1

  /** 共用载具（没挂钩子、照 rideS 计时的小设施）上还有人在 ride：batch 里的 NPC 或玩家。 */
  function anyRiding(d: DestState): boolean {
    if (playerRiding(d)) return true
    const b = d.batch
    for (let k = 0; k < b.length; k++) if (d.riders!.get(b[k])?.stage === 'ride') return true
    return false
  }

  /**
   * 同班一起开（小设施，每帧全员步进完后按项目判一次；放开的班下一帧一起进 ride，帧号一致、跟步进顺序无关）：
   * - 没挂钩子（共用载具，照 rideS 计时）且还有人在 ride（大帧 / 远圈降频让上一班晚进 ride、晚回站）→ 谁都不放，
   *   并把 goneAt 顺延到「最后一位还在 ride」（下车后再隔 BACK_GAP_S 才放下一班）；挂了钩子的每座一车、由钩子管，不在这挡；
   * - 上一班放开后不满 rideS + BACK_GAP_S（载具还没回站）→ 谁都不放；
   * - 否则逐个看待开班（班号从小到大）：全员（含同班玩家）都坐稳 → 就绪；放行满 HOLD_MAX_S 且有人坐稳 → 没坐稳的改编进新一班
   *   （admitAt = 现在，等这一趟回站再走），坐稳的就绪；一个都没坐稳 / 没满 HOLD_MAX_S 还有人没坐稳 → 这一班接着等。
   * - 就绪的几班并成最小那一班一起放开（载具回站时码头上坐稳的人一趟走，不让后一班干等再一趟）。
   * 只扫 batch（预分配数组原地读写），不分配。
   */
  function boardLatch(d: DestState): void {
    const f = d.flow!
    if (!rideMovingHook.has(d.spec.id) && anyRiding(d)) {
      d.goneAt = Math.max(d.goneAt, simTime - f.rideS)
      return
    }
    if (simTime < d.goneAt + f.rideS + BACK_GAP_S) return
    const b = d.batch
    const pIn = pDest === d.index && pPhase < 2 && pSerial >= 0
    if (b.length === 0 && !pIn) return
    let prev = -1
    let go = -1
    for (;;) {
      // 下一个待开班号（> prev 的最小值；上次放开的那班不再判）
      let s = Infinity
      for (let k = 0; k < b.length; k++) {
        const sm = batchOf[b[k]]
        if (sm > prev && sm < s && sm !== d.goSerial) {
          const st = d.riders!.get(b[k])?.stage
          if (st === 'gate' || st === 'load' || st === 'seating') s = sm
        }
      }
      if (pIn && pSerial > prev && pSerial < s && pSerial !== d.goSerial) s = pSerial
      if (s === Infinity) break
      prev = s
      let un = 0
      let ok = 0
      let at = Infinity
      for (let k = 0; k < b.length; k++) {
        const m = b[k]
        if (batchOf[m] !== s) continue
        const rm = d.riders!.get(m)
        if (!rm) continue
        at = admitAt[m]
        if (unsettled(rm)) un++
        else if (rm.stage === 'seating') ok++
      }
      if (playerIn(d, s)) {
        at = pAdmitAt
        if (pPhase === 0) un++
        else ok++
      }
      if (ok === 0) continue
      if (un > 0) {
        if (simTime - at < HOLD_MAX_S) continue
        splitLate(d, s)
      }
      if (go < 0) {
        go = s
        continue
      }
      // 并进最小的就绪班（坐稳的才在 s 班里：没坐稳的 splitLate 已挪走）
      for (let k = 0; k < b.length; k++) if (batchOf[b[k]] === s) batchOf[b[k]] = go
      if (playerIn(d, s)) pSerial = go
    }
    if (go < 0) return
    d.goSerial = go
    d.goneAt = simTime
  }

  /** s 班放行满 HOLD_MAX_S：还没坐稳的（含玩家）改编进新一班、从现在起重新计 HOLD_MAX_S；载具回站前 boardLatch 不放它。 */
  function splitLate(d: DestState, s: number): void {
    const s2 = ++serialN
    const b = d.batch
    for (let k = 0; k < b.length; k++) {
      const m = b[k]
      const rm = batchOf[m] === s ? d.riders!.get(m) : undefined
      if (!rm || !unsettled(rm)) continue
      batchOf[m] = s2
      admitAt[m] = simTime
    }
    if (playerIn(d, s) && pPhase === 0) {
      pSerial = s2
      pAdmitAt = simTime
    }
  }

  /**
   * 玩家这一帧的 env.moving（flow-session 在 rider.step 前调；big 不走这里）。顺带报玩家进度：settled = 上一步落座过渡已走完。
   * - load / seating / ride / landed 段问 rideMovingHook（同 NPC、同一份按座位缓存，防卡死同 guardHook）：车在开不上座，开过一趟停稳才下；
   * - seating 段：钩子说「在开」→ 跟车进 ride（车已开出，不能再被同班锁在座位过渡里）；
   *   「停着」/ 不知道 → 只看同班一起开（玩家坐好也等本班放开，boardLatch）。「停着」不当成「等车开」：
   *   卡丁车大奖赛「乘坐段开始 + 1 s」才亮灯发车、玩家进 ride 才能开车，在 seating 等「车开了」会互等。
   */
  function flowPlayerMoving(id: string, r: Rider, settled: boolean, now?: number): boolean | null {
    const idx = destById.get(id)
    const d = idx === undefined ? undefined : destStates[idx]
    const f = d?.flow
    if (!d || !f || f.big) return null
    const st = r.stage
    if (pDest === d.index) {
      pPhase = st === 'gate' || st === 'load' || (st === 'seating' && !settled) ? 0 : st === 'seating' ? 1 : st === 'ride' ? 2 : 3
      pSeenAt = simTime
    }
    if (st !== 'load' && st !== 'seating' && st !== 'ride' && st !== 'landed') return null
    const m = guardHook(askHook(d, r.slot, opts.rideClock ? rideClock() : (now ?? simTime)), st, r, f.rideS)
    if (st !== 'seating' || m === true) return m
    return pDest === d.index && pSerial >= 0 && pSerial !== d.goSerial ? false : null
  }

  /** 放行开新班前：batch 里只留还在上客（gate / load / seating）或在 ride（共用载具没回站，boardLatch 要看）的人，原地压紧不分配。 */
  function pruneBatch(d: DestState): void {
    const b = d.batch
    let w = 0
    for (let k = 0; k < b.length; k++) {
      const m = b[k]
      const st = batchOf[m] >= 0 ? d.riders!.get(m)?.stage : undefined
      if (st === 'gate' || st === 'load' || st === 'seating' || st === 'ride') b[w++] = m
    }
    b.length = w
  }

  function startNextLeg(i: number, excludeIdx: number, night: number, allowLeave: boolean): void {
    const a = agents[i]
    const curEdge = graph.edges[a.edge]
    const compId = curEdge ? landComp[curEdge.a] : 0

    if (allowLeave && hasExitDest) {
      const dtChoice = Math.max(15, simTime - lastChoiceAt[i])
      const leaveRate = night > 0.5 ? BASE_LEAVE_RATE_PER_S * 2 : BASE_LEAVE_RATE_PER_S
      const pLeave = 1 - Math.exp(-leaveRate * dtChoice)
      if (rng() < pLeave) {
        const exitIdx = pickExitDest(compId)
        if (exitIdx >= 0 && assignRouteToDest(i, exitIdx, 'leave')) {
          lastChoiceAt[i] = simTime
          return
        }
      }
    }

    const nextIdx = pickRegularDest(compId, excludeIdx, night, a.x, a.z)
    if (nextIdx >= 0 && assignRouteToDest(i, nextIdx, 'walk')) {
      lastChoiceAt[i] = simTime
      recruit(i, nextIdx)
      return
    }

    // 兜底：若目标不可达或无目的地，则短暂原地驻足后重试
    setEnroute(i, -1)
    a.activity = 'linger'
    a.until = simTime + 8 + rng() * 12
    routeArr[i] = null
    segIdxArr[i] = 0
    lastChoiceAt[i] = simTime
  }

  function placeInQueue(aid: number, d: DestState, slot: number): void {
    if (d.flow && aid !== PLAYER) {
      d.riders!.get(aid)?.setSlot(slot)
      return
    }
    sampleQueueSlot(d.queuePts, d.queueCumLen, d.queueTotalLen, slot, tmpPose)
    if (aid === PLAYER) {
      playerPose.x = tmpPose.x
      playerPose.z = tmpPose.z
      playerPose.yaw = tmpPose.yaw
      return
    }
    const a = agents[aid]
    a.x = tmpPose.x
    a.z = tmpPose.z
    a.yaw = tmpPose.yaw
    a.edge = d.roadEdge
    a.s = d.roadS
  }

  function placeAtStationary(i: number, d: DestState, kind: 'linger' | 'photo' | 'bench'): void {
    const a = agents[i]
    a.edge = d.roadEdge
    a.s = d.roadS

    if (d.atDistToRoad <= 2.2) {
      // 目的地紧贴园路或广场：在锚点周围小半径散布并夹紧总偏离 <= 2.5 m
      const maxSpread = Math.min(0.85, Math.max(0.25, 2.5 - d.atDistToRoad))
      const angle = rng() * Math.PI * 2
      const rad = (kind === 'photo' ? 0.35 : 0.15) + rng() * (maxSpread - 0.15)
      a.x = d.anchorX + Math.cos(angle) * rad
      a.z = d.anchorZ + Math.sin(angle) * rad
    } else {
      // 目的地是路外建筑中心：停在入口园路附近，避免穿建筑与越界
      const e = graph.edges[d.roadEdge]
      const sOff = e ? clamp(d.roadS + (rng() * 2 - 1) * 1.1, 0, e.lengthM) : d.roadS
      const pt = e ? paths.pointAt(d.roadEdge, sOff) : { x: d.roadX, z: d.roadZ, dx: 1, dz: 0 }
      const maxLat = e ? Math.max(0.2, Math.min(0.9, e.widthM * 0.5 - 0.25)) : 0.4
      const lat = clamp(laneOffset[i] * 0.65, -maxLat, maxLat)
      a.x = pt.x + -pt.dz * lat
      a.z = pt.z + pt.dx * lat
      a.s = sOff
    }

    const dx = d.spec.at[0] - a.x
    const dz = d.spec.at[1] - a.z
    if (kind === 'photo' || kind === 'linger') {
      if (dx * dx + dz * dz > 1e-4) {
        a.yaw = yawFacing(dx, dz)
      }
    } else {
      // bench 座椅：若目标与点不重合则面向路侧/景点
      const pt = graph.edges[d.roadEdge] ? paths.pointAt(d.roadEdge, a.s) : null
      if (pt) {
        const towardRoadX = pt.x - a.x
        const towardRoadZ = pt.z - a.z
        a.yaw =
          towardRoadX * towardRoadX + towardRoadZ * towardRoadZ > 1e-4
            ? yawFacing(towardRoadX, towardRoadZ)
            : yawFacing(-pt.dz, pt.dx)
      }
    }
  }

  function respawnAgent(i: number, night: number): void {
    const a = agents[i]
    grpOf[i] = -1
    if (spawns.length > 0) {
      const sp = spawns[(rng() * spawns.length) | 0]
      a.edge = sp.edge
      a.s = sp.s
      a.x = sp.x
      a.z = sp.z
    }
    a.look = (rng() * 256) | 0
    a.speed = randomSpeed()
    lastChoiceAt[i] = simTime
    startNextLeg(i, -1, night, false)
  }

  /** onArrive 的调用方是「直接落位」（开场散布 / 人群跟随，画面外）：流程项目直接站进队位。 */
  let arriveSnap = false
  function onArrive(i: number, destIdx: number, night: number): void {
    const a = agents[i]
    const d = destStates[destIdx]
    routeArr[i] = null
    segIdxArr[i] = 0
    setEnroute(i, -1)

    if (!d) {
      startNextLeg(i, -1, night, false)
      return
    }

    if (a.activity === 'leave' || d.spec.kind === 'exit') {
      respawnAgent(i, night)
      return
    }

    if (d.spec.kind === 'attraction' && !canQueue(d)) {
      // 队满（到上限 slots 或迷宫排满）：路过不停，直接改去别处，不在迷宫口堆人、不往队尾硬塞
      grpOf[i] = -1
      startNextLeg(i, d.index, night, false)
      return
    }

    if (d.spec.kind === 'attraction') {
      a.activity = 'queue'
      a.target = d.spec.id
      a.until = Infinity
      if (d.flow) {
        joinFlowQueue(i, d, arriveSnap)
        return
      }
      grpOf[i] = -1
      const slot = d.queueIds.length
      d.queueIds.push(i)
      placeInQueue(i, d, slot)
      return
    }

    if (d.spec.kind === 'bench') {
      a.activity = 'sit'
      a.target = d.spec.id
      a.until = simTime + 30 + rng() * 60
      placeAtStationary(i, d, 'bench')
      return
    }

    const act: 'photo' | 'linger' = d.spec.kind === 'photo' ? 'photo' : 'linger'
    a.activity = act
    a.target = d.spec.id
    a.until = simTime + 8 + rng() * 32
    placeAtStationary(i, d, act)
  }

  function advanceAlongRoute(i: number, moveDist: number, night: number): void {
    const a = agents[i]
    const route = routeArr[i]
    if (!route || route.segs.length === 0) {
      onArrive(i, destIdxArr[i], night)
      return
    }

    let rem = moveDist
    let segIdx = segIdxArr[i]
    const segs = route.segs
    let dir: 1 | -1 = lastDirArr[i] >= 0 ? 1 : -1

    while (rem >= 0 && segIdx < segs.length) {
      const seg = segs[segIdx]
      const delta = seg.s1 - a.s
      const toEnd = Math.abs(delta)
      dir = toEnd > 1e-6 ? (delta >= 0 ? 1 : -1) : seg.dir

      if (rem < toEnd) {
        a.s += dir * rem
        segIdxArr[i] = segIdx
        lastDirArr[i] = dir
        updateWalkPose(i, dir)
        return
      }

      rem -= toEnd
      a.s = seg.s1
      segIdx++
      if (segIdx < segs.length) {
        const nextSeg = segs[segIdx]
        a.edge = nextSeg.edgeId
        a.s = nextSeg.s0
      } else {
        segIdxArr[i] = segIdx
        lastDirArr[i] = dir
        onArrive(i, destIdxArr[i], night)
        return
      }
    }
  }

  function dispatchAttraction(d: DestState): void {
    const q = d.queueIds
    const qLen = q.length
    if (qLen === 0) return
    const cap = batchCap(d)
    const batch = qLen < cap ? qLen : cap
    for (let k = 0; k < batch; k++) {
      const aid = q[k]
      if (aid === PLAYER) {
        playerBoarded = d.spec.id
        playerDest = -1
        continue
      }
      const a = agents[aid]
      a.activity = 'ride'
      a.target = d.spec.id
      a.until = simTime + d.cycleS
      a.edge = d.roadEdge
      a.s = d.roadS
      a.x = d.rideX
      a.z = d.rideZ
      a.yaw = d.rideYaw
      routeArr[aid] = null
      segIdxArr[aid] = 0
      lastUpdateAt[aid] = simTime
    }
    const remain = qLen - batch
    for (let k = 0; k < remain; k++) {
      const aid = q[k + batch]
      q[k] = aid
      placeInQueue(aid, d, k)
    }
    q.length = remain
  }

  function flowDestOf(i: number): DestState | undefined {
    const di = destIdxArr[i]
    const d = di >= 0 ? destStates[di] : undefined
    return d?.riders?.has(i) ? d : undefined
  }

  /** 台阶踏步上放慢（a.speed 不动：同伴招募 / 乘坐步速照抄它）。 */
  function stairPace(x: number, z: number): number {
    return onStair(x, z) ? STAIR_NPC_PACE : 1
  }

  function stepOneAgent(i: number, agentDt: number, night: number): void {
    const a = agents[i]
    const act = a.activity
    if (act === 'walk' || act === 'leave') {
      advanceAlongRoute(i, a.speed * agentDt * stairPace(a.x, a.z), night)
      return
    }
    const fd = act === 'queue' || act === 'board' || act === 'ride' || act === 'exit' ? flowDestOf(i) : undefined
    if (fd) {
      flowStep(i, fd, agentDt, night)
      return
    }
    if (act === 'queue') {
      return
    }
    // linger / photo / sit / ride：到点后选下一个目的地出发
    if (simTime >= a.until) {
      const remDt = Math.min(agentDt, simTime - a.until)
      const prevDest = destIdxArr[i]
      startNextLeg(i, prevDest, night, true)
      if (remDt > 1e-4 && (a.activity === 'walk' || a.activity === 'leave')) {
        advanceAlongRoute(i, a.speed * remDt * stairPace(a.x, a.z), night)
      }
    }
  }

  // 初始化全体游客
  for (let i = 0; i < count; i++) {
    const initPos = sampleInitialEdgeAndS()
    const look = (rng() * 256) | 0
    const speed = randomSpeed()
    const latMag = 0.4 + rng() * 1.0
    // 偏向行进方向右侧且正负分布（±0.4–1.4 m），使对向人流自然错开
    const latSign = rng() < 0.75 ? 1 : -1
    laneOffset[i] = latSign * latMag

    const pt =
      graph.edges.length > 0
        ? paths.pointAt(initPos.edge, initPos.s)
        : { x: 0, z: 0, dx: 0, dz: -1 }
    const agent: GuestAgent = {
      id: i,
      x: pt.x,
      z: pt.z,
      yaw: yawFacing(pt.dx, pt.dz),
      activity: 'walk',
      edge: initPos.edge,
      s: initPos.s,
      speed,
      look,
      until: Infinity,
    }
    agents[i] = agent
    destIdxArr[i] = -1
    routeArr[i] = null
    segIdxArr[i] = 0
    lastDirArr[i] = 1
    lastUpdateAt[i] = 0
    // 远圈唤醒相位均匀错峰，避免每 1/farHz 出现整批更新尖峰
    nextFarAt[i] = count > 0 ? ((i + 1) / count) * farPeriod : farPeriod
    lastChoiceAt[i] = 0

    startNextLeg(i, -1, 0, false)
    // 只靠预热从路上走过去，园区最远端（月老阁湖心岛）进园时几乎没人（宿主 11-30 机位 27 实测 1 人）：
    // 一半游客开场即在目的地，排队、驻足点一进园就有人。
    const di = destIdxArr[i]
    const seed = agent.activity === 'walk' && di >= 0 && rng() < SEED_AT_DEST ? destStates[di] : undefined
    // 排队只落到折线排满为止，不往园路外溢。
    if (seed && (seed.spec.kind !== 'attraction' || canQueue(seed))) {
      const d = seed
      agent.edge = d.roadEdge
      agent.s = d.roadS
      agent.x = d.roadX
      agent.z = d.roadZ
      arriveSnap = true
      onArrive(i, di, 0)
      arriveSnap = false
    }
  }
  seeding = false

  function followPlayer(fx: number, fz: number, facing: XZ, night: number, teleport: boolean): void {
    const r2 = follow.r * follow.r
    let local = 0
    for (let i = 0; i < count; i++) {
      const dx = agents[i].x - fx
      const dz = agents[i].z - fz
      if (dx * dx + dz * dz <= r2) local++
    }
    const localNeed = follow.want - local
    countNearEnroute()
    // 候选目的地：玩家 24 m–r 环内（瞬移时 6 m 起）、非出口；平时只挑视野外的（相机约在玩家身后 6 m），瞬移时反而偏向视野内。
    // 另记 max(r, FAR_FLOOR_M) 内缺人的队（demand.fillNeed 差额：算上近处在途的人、远处在途的不算，不看视野）：每轮先补这些队，再补附近人数。
    const w = night > 0.5 ? nightWeights : dayWeights
    const ex = fx - facing[0] * 6
    const ez = fz - facing[1] * 6
    const minR = teleport ? FOLLOW_TELEPORT_MIN_R : FOLLOW_MIN_R
    let nc = 0
    let total = 0
    let nq = 0
    let qNeed = 0
    let qW = 0
    for (let k = 0; k < destCount; k++) {
      const d = destStates[k]
      if (d.spec.kind === 'exit' || !(w[k] > 0)) continue
      const dx = d.roadX - fx
      const dz = d.roadZ - fz
      const dd = dx * dx + dz * dz
      if (dd > queueScanR2) continue
      if (d.tier && canQueue(d)) {
        const deficit = queueDeficit(d, night)
        if (deficit >= 1) {
          qNeed += deficit
          qW += deficit / (1 + dd / (FOLLOW_QUEUE_NEAR_M * FOLLOW_QUEUE_NEAR_M))
          queueCand[nq] = k
          queueCum[nq++] = qW
        }
      }
      if (dd > r2) continue
      // 项目按需求增益（缺人的队优先，到目标上沿的不再往里放）
      const wk = d.spec.kind === 'attraction' ? w[k] * attractionGain(d, night) : w[k]
      if (!(wk > 0) || dd < minR * minR) continue
      const inView = inViewOf(d, ex, ez, facing)
      if (!teleport && inView) continue
      total += teleport && inView ? wk * FOLLOW_TELEPORT_IN_VIEW_W : wk
      followCand[nc] = k
      followCum[nc++] = total
    }
    // 先补缺人的队，再补附近人数。瞬移时队按远近先补眼前那条：先从远处挪人直接进队尾（至多 want − 附近人数 + cutQueue），
    // 再把附近闲人直接排进队尾（附近人数不变），剩下的缺口留给平时补队。平时每 0.5 s 至多 perTick 人从远处走进去补队。
    const cap = teleport ? follow.want : follow.perTick
    let qn = Math.min(Math.floor(qNeed), teleport ? follow.want + follow.cutQueue : follow.perTick)
    let moved = 0
    while (qn > 0) {
      // 瞬移时按离玩家远近先补眼前那条；平时按差额（近处优先）随机抽，补够 / 排满的队换一条
      let ti = -1
      if (teleport) {
        let bestD2 = Infinity
        for (let c = 0; c < nq; c++) {
          const t = destStates[queueCand[c]]
          if (!canQueue(t) || queueDeficit(t, night) < 1) continue
          const d2 = (t.roadX - fx) ** 2 + (t.roadZ - fz) ** 2
          if (d2 < bestD2) {
            bestD2 = d2
            ti = t.index
          }
        }
      } else {
        for (let tries = 0; tries < 4 && ti < 0; tries++) {
          const pick = rng() * qW
          let c = 0
          while (c < nq - 1 && queueCum[c] < pick) c++
          const t = destStates[queueCand[c]]
          if (canQueue(t) && queueDeficit(t, night) >= 1) ti = t.index
        }
      }
      if (ti < 0) break
      // 平时先定视野外落点再取人（取到的人必须马上 relocate：shedFarTail 让出的人已不在队里）；没有落点就不取，走下面让路人改道
      const sp = teleport ? -1 : nearestCand(nc, destStates[ti], ex, ez, facing)
      const i = (teleport ? moved < localNeed + follow.cutQueue : sp >= 0) ? nextDonor(fx, fz, queueDonorR2) : -1
      if (i < 0) {
        // 瞬移时画面本来就是新的：把附近闲人直接排进队尾（附近人数不变，不新增人）；闲人已含路人，没有就停。平时让路人改道走过去
        if (teleport) {
          const j = nearestIdle(destStates[ti], fx, fz, r2)
          if (j < 0) break
          relocate(j, ti)
          arriveSnap = true
          onArrive(j, ti, night)
          arriveSnap = false
          qn--
          continue
        }
        const j = nearestWalker(destStates[ti], fx, fz, r2)
        if (j < 0 || !assignRouteToDest(j, ti, 'walk')) break
        markFill(j, ti)
        qn--
        continue
      }
      qn--
      moved++
      // 瞬移（画面本来就切了）：直接进队尾；平时落在离那条队最近的视野外路点，自己走进去排（迷宫可能在画面里）
      if (teleport) {
        relocate(i, ti)
        arriveSnap = true
        onArrive(i, ti, night)
        arriveSnap = false
        continue
      }
      relocate(i, sp)
      if (assignRouteToDest(i, ti, 'walk')) {
        markFill(i, ti)
        continue
      }
      arriveSnap = true
      onArrive(i, sp, night)
      arriveSnap = false
    }
    let need = Math.min(localNeed, cap) - moved
    if (need <= 0 || nc === 0) return
    let miss = 0
    while (need > 0) {
      const pick = rng() * total
      let c = 0
      while (c < nc - 1 && followCum[c] < pick) c++
      const di = followCand[c]
      const d = destStates[di]
      // 候选权重是本轮开头算的：期间排到目标上沿的项目跳过（瞬移一次补满时不往一个队里灌）。
      // 跳过的候选从累计权重里剔掉再抽：只 continue 不剔时，附近候选全排满 → need 永不减、nextDonor 总有人 → 死循环卡主线程（12-06 tpfreeze）。
      // 每剔一个就少一个候选，miss 上限 = 候选数兜底（零宽候选被浮点边界抽中时也一定收手）。
      if (d.spec.kind === 'attraction' && (!canQueue(d) || !(attractionGain(d, night) > 0))) {
        const wc = followCum[c] - (c > 0 ? followCum[c - 1] : 0)
        for (let k = c; k < nc; k++) followCum[k] -= wc
        total -= wc
        if (!(total > 1e-9) || ++miss > nc) return
        continue
      }
      const i = nextDonor(fx, fz, donorR2)
      if (i < 0) return
      need--
      relocate(i, di)
      arriveSnap = true
      onArrive(i, di, night)
      arriveSnap = false
    }
  }

  /**
   * 轮流挑下一个可挪的远处游客（离玩家超过 √minR2、不在排队 / 乘坐 / 上下车 / 离园）；
   * 没有闲着的远处游客时让远处超设定点的队尾（shedFarTail），都没有返回 -1。
   */
  function nextDonor(fx: number, fz: number, minR2: number): number {
    for (let scanned = 0; scanned < count; scanned++) {
      const i = followDonor
      followDonor = (followDonor + 1) % count
      const a = agents[i]
      if (a.activity === 'queue' || a.activity === 'ride' || a.activity === 'board' || a.activity === 'exit') continue
      const dx = a.x - fx
      const dz = a.z - fz
      if (dx * dx + dz * dz > minR2) return i
    }
    return shedFarTail(fx, fz, minR2)
  }

  /**
   * 没有闲着的远处游客可挪时，从看不见的远处（队尾离玩家超 √minR2）排得超过设定点的队里，让队尾一人出来当补位：
   * 玩家走过的旧机位，瞬移补进去的人只能靠放行慢慢消，全园能挪的人会被锁光，切到新机位就补不上（12-06 城堡切木马：木马 120 s 队位 28% → 12%）。
   * 由远到近找；只动队尾（前面排的人队位不变），不动玩家、已放行的班、还没站进队的；让到设定点为止。没有返回 -1。调用方必须马上 relocate 这人。
   */
  function shedFarTail(fx: number, fz: number, minR2: number): number {
    for (let k = queueOrder.length - 1; k >= 0; k--) {
      const d = destStates[queueOrder[k]]
      const q = d.queueIds
      if (q.length === 0 || d.index === playerDest) continue
      const j = q[q.length - 1]
      if (j === PLAYER || batchOf[j] >= 0) continue
      const a = agents[j]
      if (a.activity !== 'queue') continue
      const dx = a.x - fx
      const dz = a.z - fz
      if (dx * dx + dz * dz <= minR2) continue
      queueBand(d.tier!, d.slots, curNight, bandBuf, scaleOf(d))
      if (npcQueued(d) - 1 < setpoint(bandBuf)) continue
      q.pop()
      if (d.flow) {
        d.riders!.delete(j)
        reslot(d)
      }
      grpOf[j] = -1
      batchOf[j] = -1
      return j
    }
    return -1
  }

  const midIn2 = follow.midIn * follow.midIn
  const midOut2 = FAR_FLOOR_M[tier] ** 2
  const midPlaceIn2 = (follow.r + MID_PLACE_IN_PAD_M) ** 2
  const midPlaceOut2 = (FAR_FLOOR_M[tier] - MID_PLACE_OUT_PAD_M) ** 2
  /**
   * 中景圈（FOLLOW.cutMid）：瞬移那一下（画面本来就切了），midIn–FAR_FLOOR_M 圈里少于 cutMid 人时，
   * 从 queueDonorM 外（看不见：闲人，没有就让远处超设定点的队尾 shedFarTail）挪人补到 cutMid，落在 r + 2 m – midR − 8 m 的驻足 / 拍照 / 长椅点。
   * 排在补队、补附近人数之后（它们先挑人）；不进队（队伍名额由 allotQueues 管）。循环每轮 need-- 或 return。
   */
  function cutMidRing(fx: number, fz: number, facing: XZ, night: number): void {
    if (!(follow.cutMid > 0)) return
    let ring = 0
    for (let i = 0; i < count; i++) {
      const dx = agents[i].x - fx
      const dz = agents[i].z - fz
      const d2 = dx * dx + dz * dz
      if (d2 > midIn2 && d2 <= midOut2) ring++
    }
    let need = follow.cutMid - ring
    if (need <= 0) return
    const w = night > 0.5 ? nightWeights : dayWeights
    const ex = fx - facing[0] * 6
    const ez = fz - facing[1] * 6
    let nc = 0
    let total = 0
    for (let k = 0; k < destCount; k++) {
      const d = destStates[k]
      const kind = d.spec.kind
      if (kind === 'exit' || kind === 'attraction' || !(w[k] > 0)) continue
      const dd = (d.roadX - fx) ** 2 + (d.roadZ - fz) ** 2
      if (dd <= midPlaceIn2 || dd > midPlaceOut2) continue
      total += inViewOf(d, ex, ez, facing) ? w[k] * FOLLOW_TELEPORT_IN_VIEW_W : w[k]
      followCand[nc] = k
      followCum[nc++] = total
    }
    if (nc === 0) return
    while (need > 0) {
      const i = nextDonor(fx, fz, queueDonorR2)
      if (i < 0) return
      need--
      const pick = rng() * total
      let c = 0
      while (c < nc - 1 && followCum[c] < pick) c++
      const di = followCand[c]
      relocate(i, di)
      arriveSnap = true
      onArrive(i, di, night)
      arriveSnap = false
    }
  }

  /** 玩家 √r2 内、离队 t 最近（FOLLOW_REDIRECT_M 内，很快走到）的闲逛路人（在走路、不是去排队、不在同班组里、不是去出口）；没有返回 -1。 */
  function nearestWalker(t: DestState, fx: number, fz: number, r2: number): number {
    let best = -1
    let bestD = FOLLOW_REDIRECT_M * FOLLOW_REDIRECT_M
    for (let j = 0; j < count; j++) {
      const a = agents[j]
      if (a.activity !== 'walk' || enrouteOf[j] >= 0 || grpOf[j] >= 0) continue
      const dj = destIdxArr[j]
      if (dj >= 0 && destStates[dj].spec.kind === 'exit') continue
      if ((a.x - fx) ** 2 + (a.z - fz) ** 2 > r2) continue
      const sd = (a.x - t.roadX) ** 2 + (a.z - t.roadZ) ** 2
      if (sd < bestD) {
        bestD = sd
        best = j
      }
    }
    return best
  }

  /** 玩家 √r2 内、离队 t 园路点 FOLLOW_REDIRECT_M 内最近的闲人（逛 / 驻足 / 拍照 / 坐着，不去排队、不在同班组、不去出口）；没有返回 -1。 */
  function nearestIdle(t: DestState, fx: number, fz: number, r2: number): number {
    let best = -1
    let bestD = FOLLOW_REDIRECT_M * FOLLOW_REDIRECT_M
    for (let j = 0; j < count; j++) {
      const a = agents[j]
      const act = a.activity
      if ((act !== 'walk' && act !== 'linger' && act !== 'photo' && act !== 'sit') || enrouteOf[j] >= 0 || grpOf[j] >= 0) continue
      const dj = destIdxArr[j]
      if (dj >= 0 && destStates[dj].spec.kind === 'exit') continue
      if ((a.x - fx) ** 2 + (a.z - fz) ** 2 > r2) continue
      const sd = (a.x - t.roadX) ** 2 + (a.z - t.roadZ) ** 2
      if (sd < bestD) {
        bestD = sd
        best = j
      }
    }
    return best
  }

  /** 把游客挪到目的地 di 的路点（走路状态，路线待定）。 */
  function relocate(i: number, di: number): void {
    const a = agents[i]
    const d = destStates[di]
    grpOf[i] = -1
    a.activity = 'walk'
    a.edge = d.roadEdge
    a.s = d.roadS
    a.x = d.roadX
    a.z = d.roadZ
    destIdxArr[i] = di
    routeArr[i] = null
    segIdxArr[i] = 0
    lastUpdateAt[i] = simTime
  }

  /** 目的地路点在相机视野里（相机约在玩家身后 6 m：ex / ez）。 */
  function inViewOf(d: DestState, ex: number, ez: number, facing: XZ): boolean {
    return viewCos(d, ex, ez, facing) > FOLLOW_OFF_VIEW_COS
  }

  /** 目的地路点方向与相机朝向的夹角余弦（贴着相机算 -1，当作视野外）。 */
  function viewCos(d: DestState, ex: number, ez: number, facing: XZ): number {
    const vx = d.roadX - ex
    const vz = d.roadZ - ez
    const vl = Math.hypot(vx, vz)
    return vl > 1e-3 ? (vx * facing[0] + vz * facing[1]) / vl : -1
  }

  /** 目的地路点在视野外离视野边（FOLLOW_OFF_VIEW_COS 那条射线）多远，米；视野内为负。 */
  function offViewM(d: DestState, ex: number, ez: number, facing: XZ): number {
    const vl = Math.hypot(d.roadX - ex, d.roadZ - ez)
    const off = Math.acos(clamp(viewCos(d, ex, ez, facing), -1, 1)) - FOLLOW_OFF_VIEW_ANG
    return vl * Math.sin(Math.min(Math.PI / 2, off))
  }

  /** 候选（视野外，且离视野边至少 FOLLOW_WALK_IN_M）里离 t 最近的目的地下标（排除 t 自己）；没有返回 -1。 */
  function nearestCand(nc: number, t: DestState, ex: number, ez: number, facing: XZ): number {
    let best = -1
    let bestD = Infinity
    for (let m = 0; m < nc; m++) {
      const sp = destStates[followCand[m]]
      if (sp.index === t.index || offViewM(sp, ex, ez, facing) < FOLLOW_WALK_IN_M || !spawnHidden(sp.roadX, sp.roadZ, ex, ez, facing)) continue
      const sd = (sp.roadX - t.roadX) ** 2 + (sp.roadZ - t.roadZ) ** 2
      if (sd < bestD) {
        bestD = sd
        best = sp.index
      }
    }
    return best
  }

  /** 单游客按近/远节流推进（提升至 sim 作用域，避免 step() 每帧分配闭包）。 */
  function tickAgent(i: number, fx: number, fz: number, nFactor: number): void {
    const a = agents[i]
    const dx = a.x - fx
    const dz = a.z - fz
    const d2 = dx * dx + dz * dz
    if (d2 <= nearR2) {
      const agentDt = simTime - lastUpdateAt[i]
      lastUpdateAt[i] = simTime
      nextFarAt[i] = simTime + farPeriod
      if (agentDt > 0) stepOneAgent(i, agentDt, nFactor)
    } else if (simTime >= nextFarAt[i]) {
      const agentDt = simTime - lastUpdateAt[i]
      lastUpdateAt[i] = simTime
      const periods = Math.floor((simTime - nextFarAt[i]) / farPeriod) + 1
      nextFarAt[i] += periods * farPeriod
      if (agentDt > 0) stepOneAgent(i, agentDt, nFactor)
    }
  }

  function step(dt: number, focus: XZ, night: number, facing?: XZ): void {
    if (!(dt > 0) || !Number.isFinite(dt)) return
    const nFactor = clamp(night, 0, 1)
    curNight = nFactor
    simTime += dt

    const fx = focus[0]
    const fz = focus[1]
    curFx = fx
    curFz = fz
    allotQueues(fx, fz, nFactor)
    if (facing) {
      const teleport = !Number.isFinite(lastFx) || Math.hypot(fx - lastFx, fz - lastFz) > FOLLOW_TELEPORT_M
      lastFx = fx
      lastFz = fz
      followClock -= dt
      if (teleport || followClock <= 0) {
        followClock = FOLLOW_TICK_S
        followPlayer(fx, fz, facing, nFactor, teleport)
        if (teleport) cutMidRing(fx, fz, facing, nFactor)
      }
    }

    // ② 同帧按队序从前到后传递 cap 并步进队列成员：消除 1 帧跟车滞后与间距膨胀，零分配
    stepTick = (stepTick + 1) >>> 0
    if (stepTick === 0) {
      queueStepped.fill(0)
      stepTick = 1
    }
    peersNow = peerSrc ? peerSrc() : NO_PEERS
    // 离场单列：各项目离座 / 出口段的人按离出口终点的剩余米数排成一列（platform.ts），NPC 步进前定好下限
    for (const d of destStates) if (d.flow && d.riders?.size) exitFile.sync(d.spec.id, d.flow.geo.exitPath, d.flow.geo.exitGate, d.riders, peersNow, simTime)
    for (let di = 0; di < destCount; di++) {
      const d = destStates[di]
      if (!d.flow || d.queueIds.length === 0) continue
      const q = d.queueIds
      const ghost = ghostOf(d)
      let hasPrev = !Number.isNaN(ghost)
      let prevLeft = hasPrev ? ghost : 0
      let prevAid = PLAYER
      for (let k = 0; k < q.length; k++) {
        const aid = q[k]
        const before = leftOf(d, aid, k)
        if (!Number.isFinite(before)) continue
        let gap = GAP_QUEUE
        if (!hasPrev) {
          if (aid === PLAYER) playerCapLeft = peersNow.length ? Math.max(0, peerCap(d, before)) : 0
          else d.riders?.get(aid)?.setCap(peersNow.length ? Math.max(0, peerCap(d, before)) : 0)
        } else {
          const hasPlayer = aid === PLAYER || prevAid === PLAYER
          const sameGrp = !hasPlayer && grpOf[aid] >= 0 && grpOf[aid] === grpOf[prevAid]
          gap = hasPlayer ? GAP_PLAYER : sameGrp ? GAP_SAME_GROUP : GAP_QUEUE
          const adv = prevLeft + gap
          const far = adv > before + 3
          const cap = far ? before : adv
          if (aid === PLAYER) playerCapLeft = peersNow.length ? Math.max(cap, peerCap(d, before)) : cap
          else d.riders?.get(aid)?.setCap(peersNow.length ? Math.max(cap, peerCap(d, before)) : cap)
        }
        if (aid !== PLAYER && queueStepped[aid] !== stepTick) {
          queueStepped[aid] = stepTick
          tickAgent(aid, fx, fz, nFactor)
          // tickAgent 若触发超时脱队（splice），后继左移至 q[k]，回退重处理防漏步与穿模
          if (q[k] !== aid) {
            k--
            continue
          }
        }
        const after = leftOf(d, aid, k)
        if (!Number.isFinite(after)) continue
        if (!hasPrev) {
          prevLeft = after
          hasPrev = true
        } else {
          const adv = prevLeft + gap
          const far = adv > after + 3
          prevLeft = far ? after : Math.max(after, adv)
        }
        prevAid = aid
      }
    }

    for (let i = 0; i < count; i++) {
      if (queueStepped[i] === stepTick) continue
      tickAgent(i, fx, fz, nFactor)
    }

    // 新入队者或玩家状态兜底同步一次队距下限（零分配）
    for (let i = 0; i < destCount; i++) {
      const d = destStates[i]
      if (d.flow && d.queueIds.length > 0) syncQueueCaps(d)
    }

    // 按设施周期统一放行排队游客
    for (let i = 0; i < destCount; i++) {
      const d = destStates[i]
      if (d.spec.kind !== 'attraction') continue
      const big = d.flow?.big
      if (big) {
        // 大设施：一个停稳窗放一批，走到上座点时正好停稳
        const now = rideClock()
        if (d.queueIds.length > 0 && bigAdmitDue(big, now, d.boardLen / FLOW_WALK_MPS)) {
          const w = windowStartAt(big, now)
          if (w !== d.lastWindow) {
            d.lastWindow = w
            d.lastDispatchAt = simTime
            flowAdmit(d)
          }
        }
        continue
      }
      // 同班一起开：全员步进完后按项目判一次放不放（放开的班下一帧一起进 ride）
      if (d.flow) boardLatch(d)
      clampPlayerDispatch(d)
      if (simTime >= d.nextDispatchAt) {
        if (d.queueIds.length > 0) {
          d.lastDispatchAt = simTime
          if (d.flow) flowAdmit(d)
          else dispatchAttraction(d)
        }
        const every = dispatchEvery(d)
        const periods = Math.floor((simTime - d.nextDispatchAt) / every) + 1
        d.nextDispatchAt += periods * every
      }
    }
  }

  function queueLength(attractionId: string): number {
    const idx = destById.get(attractionId)
    if (idx === undefined) return 0
    const d = destStates[idx]
    return d.spec.kind === 'attraction' ? npcQueued(d) : 0
  }

  function leaveQueue(): void {
    if (playerDest < 0) return
    const d = destStates[playerDest]
    playerDest = -1
    playerLeftLive = false
    playerCapLeft = 0
    playerMultiRound = false
    pYieldSince = -1
    pYieldId = -1
    const q = d.queueIds
    const at = q.indexOf(PLAYER)
    if (at < 0) return
    q.splice(at, 1)
    if (d.flow) reslot(d)
    else for (let k = at; k < q.length; k++) placeInQueue(q[k], d, k)
  }

  /**
   * 玩家入队（② 绝不插队）：不传 playerLeft = 排在队尾；传有限 playerLeft ≥ 0（离队首剩余弧长）= 按物理位置就地插入
   * （③ 排队区内按 F）：前面只数物理上更靠前的人；插入点落在同组中间顺移到组末（不拆组），远方掉队组员解组留在玩家身后。
   */
  function joinQueue(attractionId: string, playerLeft?: number): number {
    const idx = destById.get(attractionId)
    const d = idx === undefined ? undefined : destStates[idx]
    if (!d || d.spec.kind !== 'attraction') return -1
    leaveQueue()
    playerBoarded = null
    pDest = -1
    pGhostLeft = NaN
    pPassed = -1
    pPrevLeft = playerLeft !== undefined && Number.isFinite(playerLeft) ? playerLeft : d.queueTotalLen
    const q = d.queueIds
    seedLeft[d.index] = 0
    playerDest = d.index
    let slot = q.length
    if (d.flow && playerLeft !== undefined && Number.isFinite(playerLeft) && playerLeft >= 0) {
      playerLeftState = playerLeft
      playerLeftLive = true
      slot = 0
      while (slot < q.length && leftOf(d, q[slot], slot) < playerLeft) slot++
      // 插入点落在同组中间：仅并排容差（≤ 0.15 m）内的同组员顺移；已在玩家身后的组员解组留身后，禁止迎面穿玩家
      if (slot > 0 && slot < q.length && q[slot - 1] !== PLAYER && q[slot] !== PLAYER) {
        const g = grpOf[q[slot - 1]]
        if (g >= 0 && grpOf[q[slot]] === g) {
          while (slot < q.length && q[slot] !== PLAYER && grpOf[q[slot]] === g && leftOf(d, q[slot], slot) <= playerLeft + 0.15) slot++
          for (let k = slot; k < q.length && q[k] !== PLAYER && grpOf[q[k]] === g; k++) grpOf[q[k]] = -1
        }
      }
    } else {
      playerLeftState = d.queueTotalLen + ARCH_OUT_M
      playerLeftLive = false
    }
    if (slot === q.length) {
      q.push(PLAYER)
      placeInQueue(PLAYER, d, slot)
      if (d.flow) syncQueueCaps(d)
    } else {
      // 只有流程项目的物理就地插入会走到这里（非流程恒排队尾）
      q.splice(slot, 0, PLAYER)
      reslot(d)
    }
    // 旧流程：玩家入队后最迟 8 s 首发；V1 流程项目不提速，只把长周期非大设施的发车间隔封顶（第 21 条）
    if (!d.flow) d.nextDispatchAt = Math.min(d.nextDispatchAt, simTime + PLAYER_FIRST_DISPATCH_S)
    else clampPlayerDispatch(d)
    return slot
  }

  /**
   * 自由排队：玩家队序跟身体走（每次 playerQueue 至多换一位，零分配；换了才 reslot）。
   * 前一位物理上落后玩家 > REORDER_HYST_M → 玩家换到他前面；后一位物理上超前 > REORDER_HYST_M → 换到他后面；
   * 玩家倒走顶到后一位（弧长差 < YIELD_GAP_M）持续 YIELD_S → 让位换到他后面（他补上来）。换进同组中间的，玩家身后的同组员解组。
   */
  function reorderPlayer(d: DestState): void {
    const q = d.queueIds
    const at = q.indexOf(PLAYER)
    if (at < 0) return
    const me = playerLeftState
    if (at > 0) {
      const pid = q[at - 1]
      const pl = leftOf(d, pid, at - 1)
      if (pid === pYieldId) {
        if (!(pl > me)) pYieldId = -1
      } else if (Number.isFinite(pl) && pl > me + REORDER_HYST_M) {
        swapPlayer(d, at, at - 1)
        pPassed = pid
        return
      }
    }
    if (at + 1 < q.length) {
      const nl = leftOf(d, q[at + 1], at + 1)
      if (Number.isFinite(nl)) {
        if (nl < me - REORDER_HYST_M) {
          swapPlayer(d, at, at + 1)
          return
        }
        if (nl - me < YIELD_GAP_M && me > pPrevLeft + 1e-4) {
          if (pYieldSince < 0) pYieldSince = simTime
          else if (simTime - pYieldSince >= YIELD_S) {
            const id = q[at + 1]
            swapPlayer(d, at, at + 1)
            pYieldId = id
          }
          return
        }
      }
    }
    pYieldSince = -1
  }
  function swapPlayer(d: DestState, at: number, to: number): void {
    const q = d.queueIds
    q[at] = q[to]
    q[to] = PLAYER
    pYieldSince = -1
    pYieldId = -1
    if (to > 0 && to + 1 < q.length && q[to - 1] !== PLAYER && q[to + 1] !== PLAYER) {
      const g = grpOf[q[to - 1]]
      if (g >= 0 && grpOf[q[to + 1]] === g) for (let k = to + 1; k < q.length && q[k] !== PLAYER && grpOf[q[k]] === g; k++) grpOf[q[k]] = -1
    }
    reslot(d)
  }
  /** 自由排队：flow-session 每帧报一次（在流程里就报）；ghost = 已放行、还没过队首闸时离队首闸的剩余弧长（NaN = 无）。 */
  function flowPlayerFree(ghost: number): void {
    pFreeAt = simTime
    pGhostLeft = ghost
  }
  /** 放行后玩家自己走开（上座点前放弃本班）：同班不再等他、队首闸前虚位撤掉。 */
  function flowPlayerPassed(): number {
    const i = pPassed
    pPassed = -1
    return i
  }
  const flowPlayerExit = (id: string, left: number): number => exitFile.player(id, left, simTime)
  function setQueuePeers(src: (() => readonly Readonly<FlowPeerState>[]) | null): void {
    peerSrc = src
    if (!src) peersNow = NO_PEERS
  }
  function flowPlayerDrop(): void {
    pGhostLeft = NaN
    if (pDest < 0) return
    pPhase = 3
    pSerial = -1
  }

  function playerQueue(playerLeft?: number): PlayerQueueState | null {
    if (playerBoarded) {
      const id = playerBoarded
      playerBoarded = null
      return { id, boarded: true, ahead: 0, round: 0, etaS: 0, x: playerPose.x, z: playerPose.z, yaw: playerPose.yaw, seat: playerSeat }
    }
    if (playerDest < 0) return null
    const d = destStates[playerDest]
    if (playerLeft !== undefined && Number.isFinite(playerLeft) && playerLeft >= 0) {
      const wasLive = playerLeftLive
      playerLeftState = playerLeft
      playerLeftLive = true
      if (d.flow && freeLive()) reorderPlayer(d)
      else if (!wasLive && d.flow) syncQueueCaps(d)
      pPrevLeft = playerLeft
    }
    // 前面人数 = 队序里排在前的 + 弧长更靠前的联机真人
    const ahead = Math.max(0, d.queueIds.indexOf(PLAYER)) + (peersNow.length && playerLeftLive ? peersAhead(d, playerLeftState) : 0)
    const round = Math.floor(ahead / d.capacity) + 1
    const big = d.flow?.big
    const etaS = big
      ? (() => {
          const w = loadWindow(big, rideClock())
          return (w.open ? 0 : w.in) + (round - 1) * d.cycleS
        })()
      : Math.max(0, d.nextDispatchAt - simTime) + (round - 1) * dispatchEvery(d)
    return { id: d.spec.id, boarded: false, ahead, round, etaS, x: playerPose.x, z: playerPose.z, yaw: playerPose.yaw, capLeft: playerCapLeft }
  }

  function nearAgents(focus: XZ, radius: number, max: number, out?: GuestAgent[]): GuestAgent[] {
    const res = out ?? []
    res.length = 0
    if (max <= 0 || radius < 0 || count === 0) return res

    const fx = focus[0]
    const fz = focus[1]
    const r2 = radius * radius
    let matched = 0
    for (let i = 0; i < count; i++) {
      const a = agents[i]
      const dx = a.x - fx
      const dz = a.z - fz
      const d2 = dx * dx + dz * dz
      if (d2 <= r2) {
        nearIdxBuf[matched] = i
        nearDist2Buf[matched] = d2
        matched++
      }
    }
    if (matched > 1) sortNearBuffers(nearIdxBuf, nearDist2Buf, 0, matched - 1)
    const take = matched < max ? matched : max
    for (let k = 0; k < take; k++) {
      res.push(agents[nearIdxBuf[k]])
    }
    return res
  }

  function activityCounts(): Record<GuestActivity, number> {
    const counts: Record<GuestActivity, number> = {
      walk: 0,
      queue: 0,
      linger: 0,
      photo: 0,
      sit: 0,
      ride: 0,
      leave: 0,
      board: 0,
      exit: 0,
    }
    for (let i = 0; i < count; i++) {
      counts[agents[i].activity]++
    }
    return counts
  }

  function flowStage(i: number): RideStage | null {
    return flowDestOf(i)?.riders!.get(i)!.stage ?? null
  }

  function flowSeat(i: number, out?: FlowSeatBuf): FlowSeatInfo | null {
    const d = flowDestOf(i)
    const r = d?.riders!.get(i)
    if (!d || !r) return null
    const h = Math.max(0, r.pose.y)
    if (out) {
      out.id = d.spec.id
      out.stage = r.stage
      out.rideT = r.rideT
      out.slot = r.slot
      out.stageT = r.stageT
      out.x = r.pose.x
      out.z = r.pose.z
      out.h = h
      return out
    }
    return { id: d.spec.id, stage: r.stage, rideT: r.rideT, slot: r.slot, stageT: r.stageT, x: r.pose.x, z: r.pose.z, h }
  }

  function flowMoving(i: number): boolean {
    const r = flowDestOf(i)?.riders!.get(i)
    if (!r) return false
    const st = r.stage
    return st === 'gate' || st === 'exit' || st === 'leaving' || (st === 'queue' && r.gap > 0.03)
  }

  return {
    agents,
    step,
    queueLength,
    joinQueue,
    leaveQueue,
    playerQueue,
    flowStage,
    flowMoving,
    flowSeat,
    flowGroup: (i: number) => grpOf[i] ?? -1,
    flowLeft: (i: number) => flowDestOf(i)?.riders!.get(i)?.left ?? 0,
    flowPlayerMoving,
    flowPlayerFree,
    flowPlayerDrop,
    flowPlayerPassed,
    setQueuePeers,
    flowPlayerExit,
    nearAgents,
    activityCounts,
  }
}
