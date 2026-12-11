/**
 * IDOK-644 V1 乘坐流程：项目围合规划（纯函数，无 three 依赖）。规则见 `web/src/merryland/V1-RIDE-FLOW.md`。
 *
 * 排队区 Q = 迷宫盒（迷宫自带栏）+ 引道（队首口 H0 → 上客点 E，两侧 ±0.66 m 栏）。
 * 引道横穿园路时：路面不设栏，迷宫侧路缘设「队首闸」，站台侧路缘设「上客闸」，轮到时脚本走过。
 * 站台区 R = 占地外扩 ∪ 上座 / 下客点 ∪ 两条站台引道 ∪ 出口通道，扣园路 / 水面 / 迷宫 / 引道 / 别家占地；
 * 0.25 m 栅格 marching squares 取边界，外侧是水面 / 已有栏 / 障碍的段不立栏，其余立栏；出口通道到路缘设单向出口闸。
 * 站台区只取上座点所在台面（reliefHeight 同高、离放坡 / 台沿 ≥ 0.5 m）且不压台阶 / 火山岩：围栏不跨台边。
 */
import { MLD_SITES, wallBox, type MldCircleObstacle, type MldObstacle, type MldSite } from '../../contract.ts'
import { insideObstacle, isWater, reliefWallAt, type MldOneWay } from '../../collision.ts'
import type { AttractionSpec, StationBox } from '../core/types.ts'
import { gameClaims } from '../play/games/sites.ts'
import { GATE_HEAD_BACK_M, type RiderGeo } from '../play/ride-flow.ts'
import type { XZ } from '../survey.ts'
import { reliefHeight, reliefMark } from '../relief.ts'
import { firstAtEdge, planExitPath, platformRoute } from './exit-path.ts'
import { ARCH_CLEAR_M, ARCH_PILLAR_M, MAZE_LEVEL_TOL_M, MAZE_PITCH_M, MAZE_TURN_M, inSite, inZone, mazeObstacles, segDist, type MazePlan, type MazePose, type MazeZone } from './queue-maze.ts'

/** 引道半宽 = 半条队道。 */
export const LANE_HALF_M = MAZE_PITCH_M / 2
/** 站台区离路缘至少这么远（栏不压路）。 */
export const ROAD_KEEP_M = 0.4
/** 引道栏离路缘至少这么远，否则算「横穿园路」。 */
export const RAIL_ROAD_M = 0.15
const PAD_M = 1.5
const SPOT_R_M = 1.6
const STRIP_HALF_M = 1.2
export const EXIT_HALF_M = 0.8
const CELL_M = 0.25
/** 边界段离已有栏 / 闸 ≤ 这么近就不再立栏（缝 < 玩家直径 0.7 m）。 */
const WALL_TOL_M = 0.45
/** 闸杆两端多伸出（压住栏端）。 */
const GATE_OVER_M = 0.12
const SEG_MAX_M = 2.5
const DP_TOL_M = 0.2
/** 出口闸放在出口折线 edgeDist = 这个值处（站台区内侧，紧贴路缘）。 */
const EXIT_GATE_EDGE_M = 0.45
/** 占地内（含实体设施内）视作离路缘这么远：路网伸进设施的支线不算园路。 */
const SITE_ED_M = 1.5
/** 横穿：上客闸放在最后一次离开路面后离路缘 ≥ 这个值处。 */
const LOAD_GATE_ED_M = 0.4
/** 牌坊外这么远起算到园路的公共通道。 */
const APRON_OUT_M = 1.0
/** 设计出口点在路边时，出口终点优先落在它附近这么远内。 */
const EXIT_NEAR_X_M = 4
/** 出口闸外通道半宽（< 出口闸半长 EXIT_HALF_M + GATE_OVER_M = 0.92）。 */
const EXIT_OUT_HALF_M = 0.6
/** 迷宫操作亭半边长（与 queue-maze 亭碰撞盒一致）。 */
const BOOTH_HALF_M = 0.8
/** 迷宫亭与上客线 / 出口线最小净距。 */
const BOOTH_WALK_M = 0.5
/** 迷宫亭与闸杆最小净距。 */
const BOOTH_GATE_M = 0.3
/** 迷宫亭挪位选址时的外扩安全余量。 */
const BOOTH_MARGIN_M = 0.15

/** 站台区同台面探针：格心 + 四向 0.5 m。 */
const LEVEL_PROBE: readonly XZ[] = [[0, 0], [0.5, 0], [-0.5, 0], [0, 0.5], [0, -0.5]]

export const CROSSING_EXEMPTIONS: readonly string[] = ['mantuoluo.cruise', 'mantuoluo.yuelao', 'pirate.storm']

export type FlowGateKind = 'head' | 'load' | 'exit'

export interface FlowGate {
  readonly kind: FlowGateKind
  /** 闸杆两端（含 GATE_OVER_M）。 */
  readonly a: XZ
  readonly b: XZ
  readonly x: number
  readonly z: number
  /** 通行方向（进站 / 出站）yaw = atan2(dx, dz)。 */
  readonly yaw: number
  /** 净宽一半。 */
  readonly half: number
}

export interface FenceSeg {
  readonly a: XZ
  readonly b: XZ
}

export interface Enclosure {
  readonly id: string
  /** 排队折线：队首（队首闸 / 上客闸）→ … → 牌坊。sim 队列与玩家队位都用它。 */
  readonly queue: readonly XZ[]
  /** 上客路：队首 → （过路）→ 上客闸 → 上座点。 */
  readonly board: readonly XZ[]
  readonly load: XZ
  readonly unload: XZ
  /** 下客点 → 出口闸 → 园路（末点在路面上）。 */
  readonly exitPath: readonly XZ[]
  readonly gates: readonly FlowGate[]
  /** 引道两侧栏（排队区一部分）。 */
  readonly corridor: readonly FenceSeg[]
  /** 站台区外围栏。 */
  readonly fence: readonly FenceSeg[]
  /** 引道是否横穿园路（两道闸）。 */
  readonly crossing: boolean
  /** 牌坊（排队唯一入口）。 */
  readonly arch: XZ
  /** 迷宫操作亭新位（亭压上客线 / 出口线 / 闸 / 栏 / 台阶时挪；null = 放不下不画；undefined = 不动）。 */
  readonly booth?: MazePose | null
}

/** 项目开关里与围合有关的字段（park/mods/host.ts RideFlowConfig 的子集）。 */
export interface EnclosureFlow {
  readonly stationBox?: StationBox
  readonly stations?: readonly StationBox[]
  readonly load?: XZ
  readonly unload?: XZ
  readonly exit?: XZ
}

export interface EnclosureCtx {
  readonly edgeDist: (x: number, z: number) => number
  /** 静态障碍（spec 障碍，不含旧排队栏）。 */
  readonly extra: readonly MldObstacle[]
  readonly mazes: ReadonlyMap<string, MazePlan>
  readonly attractions: readonly AttractionSpec[]
  /** 排障：规划失败原因。 */
  readonly debug?: (id: string, msg: string) => void
  /** 按项目开关：给了就只围这些项目（id → 覆盖字段）；缺省 = 有迷宫的都围（单测 / 全园体检）。 */
  readonly flows?: ReadonlyMap<string, EnclosureFlow>
}

// ── 小工具 ──────────────────────────────────────────────────────────────

const sub = (a: XZ, b: XZ): XZ => [a[0] - b[0], a[1] - b[1]]
const len = (v: XZ) => Math.hypot(v[0], v[1])
const norm = (v: XZ): XZ => {
  const L = len(v) || 1
  return [v[0] / L, v[1] / L]
}

function cumLen(pts: readonly XZ[]): number[] {
  const out = [0]
  for (let i = 1; i < pts.length; i++) out.push(out[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]))
  return out
}

/** 折线弧长 s 处的点与切向（沿折线正向）。 */
export function polyAt(pts: readonly XZ[], cum: readonly number[], s: number): { p: XZ; dir: XZ } {
  if (pts.length < 2) return { p: pts[0], dir: [0, 1] }
  const total = cum[cum.length - 1]
  const t = Math.max(0, Math.min(total, s))
  let i = 1
  while (i < pts.length - 1 && cum[i] < t) i++
  const a = pts[i - 1]
  const b = pts[i]
  const L = cum[i] - cum[i - 1]
  const k = L > 1e-9 ? (t - cum[i - 1]) / L : 0
  const dir = L > 1e-9 ? [(b[0] - a[0]) / L, (b[1] - a[1]) / L] as XZ : [0, 1] as XZ
  return { p: [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k], dir }
}

/** 折线等距偏移（左正，斜接）。 */
function offsetLine(pts: readonly XZ[], d: number): XZ[] {
  const out: XZ[] = []
  for (let i = 0; i < pts.length; i++) {
    const nPrev = i > 0 ? leftN(pts[i - 1], pts[i]) : null
    const nNext = i < pts.length - 1 ? leftN(pts[i], pts[i + 1]) : null
    let n: XZ
    let k = d
    if (nPrev && nNext) {
      n = norm([nPrev[0] + nNext[0], nPrev[1] + nNext[1]])
      k = d / Math.max(0.35, n[0] * nPrev[0] + n[1] * nPrev[1])
    } else n = (nPrev ?? nNext)!
    out.push([pts[i][0] + n[0] * k, pts[i][1] + n[1] * k])
  }
  return out
}

function leftN(a: XZ, b: XZ): XZ {
  const d = norm(sub(b, a))
  return [-d[1], d[0]]
}

/** 点到线段距离；flatA = a 端平头（投影在 a 之前视为不在带内）。 */
function capsuleDist(p: XZ, a: XZ, b: XZ, flatA = false): number {
  const dx = b[0] - a[0]
  const dz = b[1] - a[1]
  const L2 = dx * dx + dz * dz
  let t = L2 > 1e-12 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / L2 : 0
  if (flatA && t < 0) return Infinity
  t = Math.max(0, Math.min(1, t))
  return Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dz * t)
}

function polyCapsuleDist(p: XZ, pts: readonly XZ[], flatFirst = false): number {
  let d = Infinity
  for (let i = 1; i < pts.length; i++) d = Math.min(d, capsuleDist(p, pts[i - 1], pts[i], flatFirst && i === 1))
  return d
}

function polyMinDist(p: XZ, pts: readonly XZ[]): number {
  if (pts.length === 0) return Infinity
  if (pts.length === 1) return Math.hypot(p[0] - pts[0][0], p[1] - pts[0][1])
  return polyCapsuleDist(p, pts)
}

const BOOTH_GRID: readonly number[] = [-1, -0.5, 0, 0.5, 1]
const GEOM_EPS = 1e-9

/** 亭局部 5×5 网格采样（局部 +x = (cos yaw, -sin yaw)，局部 +z = (sin yaw, cos yaw)）。 */
function boothSamples(pose: MazePose, half: number): XZ[] {
  const c = Math.cos(pose.yaw)
  const s = Math.sin(pose.yaw)
  const out: XZ[] = []
  for (let i = 0; i < BOOTH_GRID.length; i++) {
    const u = BOOTH_GRID[i] * half
    for (let j = 0; j < BOOTH_GRID.length; j++) {
      const v = BOOTH_GRID[j] * half
      out.push([pose.x + u * c + v * s, pose.z - u * s + v * c])
    }
  }
  return out
}

/** 线段 [a, b] 与旋转盒（中心 pose、半边长 half）相交判定（Liang–Barsky，端点在边算相交，零长段退化为点判）。 */
function segHitsBox(a: XZ, b: XZ, pose: MazePose, half: number): boolean {
  const c = Math.cos(pose.yaw)
  const s = Math.sin(pose.yaw)
  const ax = a[0] - pose.x
  const az = a[1] - pose.z
  const bx = b[0] - pose.x
  const bz = b[1] - pose.z
  const u0 = ax * c - az * s
  const v0 = ax * s + az * c
  const u1 = bx * c - bz * s
  const v1 = bx * s + bz * c
  const h = half + GEOM_EPS
  const du = u1 - u0
  const dv = v1 - v0
  if (Math.abs(du) <= 1e-12 && Math.abs(dv) <= 1e-12) {
    return u0 >= -h && u0 <= h && v0 >= -h && v0 <= h
  }
  let t0 = 0
  let t1 = 1
  const clip = (p: number, q: number): boolean => {
    if (Math.abs(p) <= 1e-12) return q >= 0
    const r = q / p
    if (p < 0) {
      if (r > t1) return false
      if (r > t0) t0 = r
    } else {
      if (r < t0) return false
      if (r < t1) t1 = r
    }
    return true
  }
  return clip(-du, u0 + h) && clip(du, h - u0) && clip(-dv, v0 + h) && clip(dv, h - v0) && t0 <= t1
}

/** 从 p 朝 c 推进，直到挪了 ≥ minMove 且离路缘 ≥ minEd（最多 maxMove）。 */
function pushToward(p: XZ, c: XZ, ed: (x: number, z: number) => number, minEd: number, minMove: number, maxMove: number): XZ {
  const d = sub(c, p)
  const L = len(d)
  if (L < 1e-6) return p
  const u: XZ = [d[0] / L, d[1] / L]
  const lim = Math.min(maxMove, L)
  for (let s = minMove; s <= lim + 1e-9; s += 0.1) {
    const q: XZ = [p[0] + u[0] * s, p[1] + u[1] * s]
    if (ed(q[0], q[1]) >= minEd) return q
  }
  return [p[0] + u[0] * lim, p[1] + u[1] * lim]
}

function gateOf(kind: FlowGateKind, c: XZ, fwd: XZ, half: number): FlowGate {
  const f = norm(fwd)
  const lat: XZ = [-f[1], f[0]]
  const h = half + GATE_OVER_M
  return {
    kind,
    a: [c[0] - lat[0] * h, c[1] - lat[1] * h],
    b: [c[0] + lat[0] * h, c[1] + lat[1] * h],
    x: c[0],
    z: c[1],
    yaw: Math.atan2(f[0], f[1]),
    half,
  }
}

/** Douglas–Peucker。 */
function simplify(pts: readonly XZ[], tol: number): XZ[] {
  if (pts.length <= 2) return [...pts]
  const keep = new Uint8Array(pts.length)
  keep[0] = keep[pts.length - 1] = 1
  const stack: [number, number][] = [[0, pts.length - 1]]
  while (stack.length) {
    const [i, j] = stack.pop()!
    let best = -1
    let bd = tol
    for (let k = i + 1; k < j; k++) {
      const d = segDist(pts[k], pts[i], pts[j])
      if (d > bd) {
        bd = d
        best = k
      }
    }
    if (best >= 0) {
      keep[best] = 1
      stack.push([i, best], [best, j])
    }
  }
  return pts.filter((_, k) => keep[k])
}

function splitSegs(pts: readonly XZ[], out: FenceSeg[]): void {
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]
    const b = pts[i]
    const L = Math.hypot(b[0] - a[0], b[1] - a[1])
    if (L < 0.05) continue
    const n = Math.max(1, Math.ceil(L / SEG_MAX_M))
    for (let k = 0; k < n; k++) {
      out.push({
        a: [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n],
        b: [a[0] + ((b[0] - a[0]) * (k + 1)) / n, a[1] + ((b[1] - a[1]) * (k + 1)) / n],
      })
    }
  }
}

// ── 主流程 ──────────────────────────────────────────────────────────────

/** 牌坊柱当成两段短墙（判断「已有栏」用）。 */
function archWalls(m: MazePlan): FenceSeg[] {
  const A = m.arch
  const cx = Math.cos(A.yaw)
  const sx = -Math.sin(A.yaw)
  const out: FenceSeg[] = []
  for (const e of [-1, 1]) {
    const o = ARCH_CLEAR_M / 2 + ARCH_PILLAR_M / 2
    const c: XZ = [A.x + cx * o * e, A.z + sx * o * e]
    const fx = Math.sin(A.yaw) * (ARCH_PILLAR_M / 2)
    const fz = Math.cos(A.yaw) * (ARCH_PILLAR_M / 2)
    out.push({ a: [c[0] - fx, c[1] - fz], b: [c[0] + fx, c[1] + fz] })
  }
  return out
}

export function planEnclosures(ctx: EnclosureCtx): Map<string, Enclosure> {
  const out = new Map<string, Enclosure>()
  for (const a of ctx.attractions) {
    // 商店（威尼斯）由自己的插件全权管，框架不接管
    if (a.kind === 'stall') continue
    if (ctx.flows && !ctx.flows.has(a.id)) continue
    const m = ctx.mazes.get(a.id)
    if (!m) continue
    const e = planEnclosure(a, m, ctx, ctx.flows?.get(a.id))
    if (e) out.set(a.id, e)
  }
  // 挪位亭终检：单项目规划时别家围合还没出，全部出齐后再查别家栏 / 闸 / 引道 / 上客线 / 出口线与别家新亭，撞了就不画
  for (const [id, e] of out) {
    const b = e.booth
    if (!b) continue
    const pts = boothSamples(b, BOOTH_HALF_M)
    let hit = false
    for (const [oid, o] of out) {
      if (oid === id) continue
      if (
        o.fence.some(s => segHitsBox(s.a, s.b, b, BOOTH_HALF_M)) ||
        o.corridor.some(s => segHitsBox(s.a, s.b, b, BOOTH_HALF_M)) ||
        o.gates.some(g => segHitsBox(g.a, g.b, b, BOOTH_HALF_M)) ||
        pts.some(p => polyMinDist(p, o.board) < BOOTH_WALK_M || polyMinDist(p, o.exitPath) < BOOTH_WALK_M) ||
        (o.booth && Math.hypot(o.booth.x - b.x, o.booth.z - b.z) < BOOTH_HALF_M * 2 * Math.SQRT2 + BOOTH_MARGIN_M)
      ) {
        hit = true
        break
      }
    }
    if (hit) {
      out.set(id, { ...e, booth: null })
      ctx.debug?.(id, '迷宫亭新位撞别家围合 / 新亭，不画')
    }
  }
  return out
}

export function planEnclosure(a: AttractionSpec, maze: MazePlan, ctx: EnclosureCtx, cfg?: EnclosureFlow): Enclosure | null {
  const P = MAZE_PITCH_M
  const f = maze.frame
  const W = (u: number, v: number): XZ => [f.o[0] + f.u[0] * u + f.v[0] * v, f.o[1] + f.u[1] * u + f.v[1] * v]
  const H0 = W(0, P / 2)
  const hi = maze.queue.findIndex(p => Math.hypot(p[0] - H0[0], p[1] - H0[1]) < 0.02)
  if (hi < 0) {
    ctx.debug?.(a.id, '排队折线里找不到队首口 H0')
    return null
  }
  const conn = maze.queue.slice(0, hi + 1) // E … H0
  const E = conn[0]

  const site = a.site ? (MLD_SITES as Record<string, MldSite>)[a.site] : undefined
  const ctr: XZ = site ? [site.x, site.z] : E
  /** 运动包络 + 额外站台块（都按占地同口径外扩 PAD_M 进站台区）。 */
  const env0 = cfg?.stationBox ?? a.stationBox
  const boxes: StationBox[] = [...(env0 ? [env0] : []), ...(cfg?.stations ?? [])]
  const ownObs = a.site ? `site-${a.site}` : ''
  // 路网有支线伸进设施中心（木马 / 海盗船 / 码头…）：自家占地内、任何实体占地内都不算路面（= 站台）。
  const ed = (x: number, z: number): number => {
    const d = ctx.edgeDist(x, z)
    if (d >= SITE_ED_M) return d
    if ((site && inSite(site, x, z, 0)) || insideObstacle(x, z, 0)?.startsWith('site-')) return SITE_ED_M
    return d
  }

  // 1. H0 → 引道 → E 是公共队列；E 之后进站。名单内的旧布局才按两侧路缘切分闸位。
  const A: XZ[] = [H0]
  for (let i = hi - 1; i >= 0; i--) A.push(conn[i])
  A.push(ctr)
  const Ad = A.filter((p, i) => i === 0 || Math.hypot(p[0] - A[i - 1][0], p[1] - A[i - 1][1]) > 0.02)
  const acum = cumLen(Ad)
  const aLen = acum[acum.length - 1]
  const at = (s: number) => polyAt(Ad, acum, s)
  const inPad = (p: XZ) => (site ? inSite(site, p[0], p[1], PAD_M) : Math.hypot(p[0] - E[0], p[1] - E[1]) < 0.5)
  const railClear = (s: number): boolean => {
    const { p, dir } = at(s)
    const n: XZ = [-dir[1], dir[0]]
    return (
      ed(p[0], p[1]) >= RAIL_ROAD_M &&
      ed(p[0] + n[0] * LANE_HALF_M, p[1] + n[1] * LANE_HALF_M) >= RAIL_ROAD_M &&
      ed(p[0] - n[0] * LANE_HALF_M, p[1] - n[1] * LANE_HALF_M) >= RAIL_ROAD_M &&
      !isWater(p[0], p[1])
    )
  }
  let crossing = false
  let sHead = cumLen(conn).at(-1) ?? 0
  let sLoadGate = sHead
  if (CROSSING_EXEMPTIONS.includes(a.id)) {
    sHead = aLen
    for (let s = 0; s <= aLen; s += 0.1) {
      if (inPad(at(s).p)) {
        sHead = s
        break
      }
      if (!railClear(s)) {
        crossing = true
        sHead = Math.max(0, s - 0.35)
        break
      }
    }
    // 上客闸 = 最后一次离开路面后第一个离路缘 ≥ LOAD_GATE_ED_M 的点
    sLoadGate = sHead
    let wasRoad = false
    let last = -1
    for (let s = sHead; s <= aLen; s += 0.05) {
      const p = at(s).p
      const d = ed(p[0], p[1])
      if (d < 0) wasRoad = true
      else if (wasRoad && d >= LOAD_GATE_ED_M) {
        last = s
        wasRoad = false
      }
    }
    if (last >= 0) {
      crossing = true
      sLoadGate = last
    } else if (crossing) {
      // 引道只是贴路缘 / 被立柱挤窄（railClear 不过），之后没再上路面：上客闸落在进站台处，不埋到占地中心
      sLoadGate = aLen
      for (let s = sHead + 0.05; s <= aLen; s += 0.05) {
        const p = at(s).p
        if (ed(p[0], p[1]) >= LOAD_GATE_ED_M && (inPad(p) || boxes.some(bx => inSite(bx, p[0], p[1], PAD_M)))) {
          sLoadGate = s
          break
        }
      }
    }
  }
  let sLoad = Math.min(aLen, sLoadGate + 1.0)
  for (let k = 0; k < 30 && sLoad < aLen; k++) {
    const p = at(sLoad).p
    if (ed(p[0], p[1]) >= 1.0) break
    sLoad = Math.min(aLen, sLoad + 0.1)
  }
  // 缺省上座点停在闸内可站的位置，避开维修道实体墙和伸进占地的公共支路。
  if (!cfg?.load && !crossing) {
    while (sLoad > sLoadGate) {
      const p = at(sLoad).p
      const obstacle = insideObstacle(p[0], p[1], 0.25, ctx.extra)
      if ((!obstacle || obstacle === ownObs) && ctx.edgeDist(p[0], p[1]) >= 0 && !isWater(...p)) break
      sLoad = Math.max(sLoadGate, sLoad - 0.1)
    }
  }
  const load: XZ = cfg?.load ? [cfg.load[0], cfg.load[1]] : at(sLoad).p
  // 站台内上客段（上客闸 → 上座点），出口 / 下客点要避开它
  const exitAnchor = cfg?.exit ?? a.exit
  const separateUnload = cfg?.unload && capsuleDist(load, cfg.unload, exitAnchor) > 1.15 ? cfg.unload : null
  const legacyBoard = [at(sLoadGate).p, ...Ad.filter((_, i) => acum[i] > sLoadGate + 0.05 && acum[i] < sLoad - 0.05), load]
  const boardIn = crossing ? legacyBoard : platformRoute(at(sLoadGate).p, load, {
    edgeDist: ctx.edgeDist,
    blocked: (x, z) => {
      if (isWater(x, z)) return true
      if (separateUnload && capsuleDist([x, z], separateUnload, exitAnchor) < 1.15) return true
      if (ctx.edgeDist(x, z) < 0) return true
      const obstacle = insideObstacle(x, z, 0.25, ctx.extra)
      return obstacle !== null && obstacle !== ownObs
    },
  })
  if (!boardIn) {
    ctx.debug?.(a.id, '上客闸到上座点没有连续站台')
    return null
  }
  // 引道（排队区那段）：H0 → 队首闸
  const corrLine: XZ[] = [H0]
  for (let i = 1; i < Ad.length; i++) if (acum[i] < sHead - 0.05) corrLine.push(Ad[i])
  const head = at(sHead)
  if (sHead > 0.3) corrLine.push(head.p)
  const gates: FlowGate[] = []
  const corridor: FenceSeg[] = []
  let headGate: FlowGate
  if (corrLine.length < 2) {
    // 队首口直接就是闸：沿 u = 0 端盖开口
    const fwd: XZ = [-f.u[0], -f.u[1]]
    headGate = gateOf(crossing ? 'head' : 'load', H0, fwd, P / 2)
  } else {
    headGate = gateOf(crossing ? 'head' : 'load', head.p, head.dir, LANE_HALF_M)
    const L = offsetLine(corrLine, LANE_HALF_M)
    const R = offsetLine(corrLine, -LANE_HALF_M)
    // 起点贴迷宫盒两角
    const c0 = W(0, 0)
    const c1 = W(0, P)
    const lFirst = Math.hypot(L[0][0] - c0[0], L[0][1] - c0[1]) < Math.hypot(L[0][0] - c1[0], L[0][1] - c1[1])
    L[0] = lFirst ? c0 : c1
    R[0] = lFirst ? c1 : c0
    // 引道栏杆外扩 ±0.66 m 若擦进实心墙（如中国城南敌台壁）：按 0.2 m 采样线段判交，仅擦墙折点朝中心线内收出墙外 9 cm（覆盖立柱半宽 5 cm）
    const hitWall = (x: number, z: number) => {
      const o = insideObstacle(x, z, 0.09, ctx.extra)
      return o !== null && o !== ownObs
    }
    const segClear = (p0: XZ, p1: XZ) => {
      const n = Math.max(1, Math.ceil(Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) / 0.2))
      for (let k = 0; k <= n; k++) {
        if (hitWall(p0[0] + ((p1[0] - p0[0]) * k) / n, p0[1] + ((p1[1] - p0[1]) * k) / n)) return false
      }
      return true
    }
    const pullClear = (side: XZ[]) => {
      for (let i = 1; i < side.length - 1; i++) {
        if (segClear(side[i - 1], side[i]) && segClear(side[i], side[i + 1])) continue
        const p = side[i]
        const c = corrLine[i]
        for (let u = 0.06; u <= 0.5; u += 0.04) {
          const q: XZ = [p[0] + (c[0] - p[0]) * u, p[1] + (c[1] - p[1]) * u]
          if (segClear(side[i - 1], q) && segClear(q, side[i + 1])) {
            side[i] = q
            break
          }
        }
      }
    }
    pullClear(L)
    pullClear(R)
    splitSegs(L, corridor)
    splitSegs(R, corridor)
  }
  gates.push(headGate)

  // 2. 别家 / 自家挡位
  const ownZones: MazeZone[] = maze.zones.slice(0, 3)
  const otherZones: MazeZone[] = []
  const walls: FenceSeg[] = [...corridor, { a: headGate.a, b: headGate.b }]
  for (const m of ctx.mazes.values()) {
    if (m.id !== maze.id) otherZones.push(...m.zones)
    for (const r of m.rails) walls.push(r)
    for (const g of m.gates) walls.push(g)
    walls.push(...archWalls(m))
  }
  const otherSites: MldSite[] = []
  for (const o of ctx.attractions) {
    if (o.id === a.id || !o.site || o.site === a.site) continue
    const s = (MLD_SITES as Record<string, MldSite>)[o.site]
    if (s) otherSites.push(s)
  }
  const corrMask = corrLine.length >= 2 ? [...corrLine].reverse() : null // 队首闸端平头
  const inCorr = (p: XZ) => corrMask !== null && polyCapsuleDist(p, corrMask, true) < LANE_HALF_M + 0.12
  const inZones = (x: number, z: number, pad: number) => ownZones.some(zn => inZone(zn, x, z, pad)) || otherZones.some(zn => inZone(zn, x, z, pad))
  const inOther = (x: number, z: number, pad: number) => otherSites.some(s => inSite(s, x, z, pad))
  /** 障碍挡路（自家实体占地除外：下客 / 出站可从设施里走出来）。 */
  const hardObs = (x: number, z: number, r: number) => {
    const o = insideObstacle(x, z, r, ctx.extra)
    return o !== null && o !== ownObs
  }

  // 3. 牌坊前留一条到园路的公共通道（站台区不许吃掉它）
  const fx = Math.sin(maze.arch.yaw)
  const fz = Math.cos(maze.arch.yaw)
  const archOut: XZ = [maze.arch.x + fx * APRON_OUT_M, maze.arch.z + fz * APRON_OUT_M]
  const apron =
    planExitPath(archOut, {
      edgeDist: ed,
      // 细格 + 小半径：牌坊前的公共通道可能只是一道窄缝（海盗船摆架脚与船体之间）
      gridM: 0.2,
      blocked: (x, z) => isWater(x, z) || otherZones.some(zn => inZone(zn, x, z, 0.2)) || inOther(x, z, 0.3) || insideObstacle(x, z, 0.2, ctx.extra) !== null,
    }) ?? [archOut]
  const inApron = (p: XZ, r: number) => ed(p[0], p[1]) >= 0 && polyCapsuleDist(p, apron.length > 1 ? apron : [archOut, archOut]) < r

  // 4. 下客点：X 往占地中心推到站台里；X ≈ E 时在上座点旁 2–4 m 另找
  const X = exitAnchor
  const unloadOk = (p: XZ, minEd: number) =>
    ed(p[0], p[1]) >= minEd &&
    !isWater(p[0], p[1]) &&
    !inZones(p[0], p[1], 0.3) &&
    !inCorr(p) &&
    !inOther(p[0], p[1], 0.5) &&
    !hardObs(p[0], p[1], 0.35) &&
    !inApron(p, 1.2) &&
    polyCapsuleDist(p, boardIn) >= 1.2
  let unload: XZ | null = cfg?.unload ? [cfg.unload[0], cfg.unload[1]] : null
  if (!unload && Math.hypot(X[0] - E[0], X[1] - E[1]) >= 2) {
    const d = sub(ctr, X)
    const L = Math.min(len(d), 6)
    const u = norm(d)
    for (const minEd of [1.2, 0.6]) {
      for (let t = 0; t <= L && !unload; t += 0.1) {
        const q: XZ = [X[0] + u[0] * t, X[1] + u[1] * t]
        if (unloadOk(q, minEd)) unload = q
      }
      if (unload) break
    }
  }
  if (!unload) {
    const ref = Math.hypot(X[0] - E[0], X[1] - E[1]) >= 2 ? X : load
    let best = Infinity
    for (let r = 2; r <= 5 && !unload; r += 0.25) {
      for (let k = 0; k < 32; k++) {
        const th = (k / 32) * Math.PI * 2
        const q: XZ = [load[0] + Math.sin(th) * r, load[1] + Math.cos(th) * r]
        if (!unloadOk(q, 1.0)) continue
        const sc = Math.hypot(q[0] - ref[0], q[1] - ref[1]) + 0.3 * Math.hypot(q[0] - ctr[0], q[1] - ctr[1])
        if (sc < best) {
          best = sc
          unload = q
        }
      }
      if (best < Infinity) break
    }
  }
  if (!unload) {
    ctx.debug?.(a.id, '找不到下客点')
    return null
  }
  const unloadP: XZ = unload
  // 下客点在额外站台块里（与主站台不连通）：不拉下客点 → 占地中心的连接带
  const unloadApart = (cfg?.stations ?? []).some(bx => inSite(bx, unloadP[0], unloadP[1], 0))

  // 5. 出口通道
  const xOnRoad = ctx.edgeDist(X[0], X[1]) < 1.5
  const exitRaw = planExitPath(unloadP, {
    // 终点要站得住（离任何障碍 ≥ 0.4 m）
    edgeDist: (x, z) => (insideObstacle(x, z, 0.4, ctx.extra) !== null ? SITE_ED_M : ed(x, z)),
    goal: xOnRoad ? (x, z) => Math.hypot(x - X[0], z - X[1]) <= EXIT_NEAR_X_M : undefined,
    blocked: (x, z) =>
      isWater(x, z) ||
      inZones(x, z, 0.3) ||
      inCorr([x, z]) ||
      inOther(x, z, 0.5) ||
      (apron.length > 1 && polyCapsuleDist([x, z], apron) < 0.9) ||
      polyCapsuleDist([x, z], boardIn) < 0.9 ||
      hardObs(x, z, 0.3),
  })
  if (!exitRaw) {
    ctx.debug?.(a.id, `出口走不到园路 unload=${unloadP.map(v => v.toFixed(1))}`)
    return null
  }
  const exitHit = firstAtEdge(exitRaw, ed, EXIT_GATE_EDGE_M)
  if (!exitHit) {
    ctx.debug?.(a.id, `出口折线没碰路缘 ${exitRaw.map(p => p.map(v => v.toFixed(1)).join(',')).join(' ')}`)
    return null
  }
  const exitGateP = exitHit.p
  // 出站方向：折线方向（路缘法向在占地 / 路面交界处不可靠）
  const exitFwd: XZ = exitHit.dir
  const exitPath: XZ[] = [...exitRaw]
  // 路网支线可伸入站台；跨过占地边就可能满足路深条件。终点还需越过闸杆一个人身宽。
  const end = exitRaw[exitRaw.length - 1]
  const past = (end[0] - exitGateP[0]) * exitFwd[0] + (end[1] - exitGateP[1]) * exitFwd[1]
  if (past < 0.6) {
    const q: XZ = [end[0] + exitFwd[0] * (0.75 - past), end[1] + exitFwd[1] * (0.75 - past)]
    if (ctx.edgeDist(...q) <= -0.6 && !isWater(...q) && !insideObstacle(q[0], q[1], 0.4, ctx.extra)) exitPath.push(q)
  }
  // 出口通道段（下客点 → 出口闸）与闸外出口通道（出口闸 → 园路）
  const exitCum = cumLen(exitRaw)
  const exitInner: XZ[] = []
  for (let i = 0; i < exitRaw.length && exitCum[i] < exitHit.s; i++) exitInner.push(exitRaw[i])
  exitInner.push(exitGateP)
  const exitOuter: XZ[] = [exitGateP]
  for (let i = 0; i < exitRaw.length; i++) if (exitCum[i] > exitHit.s + 1e-6) exitOuter.push(exitRaw[i])
  if (exitPath.length > exitRaw.length) exitOuter.push(exitPath[exitPath.length - 1])
  if (exitOuter.length < 2) exitOuter.push([exitGateP[0] + exitFwd[0] * 0.75, exitGateP[1] + exitFwd[1] * 0.75])

  // 6. 站台区 R
  const parade = gameClaims().filter(o => o.label.startsWith('claim-parade') && Math.hypot(o.x - ctr[0], o.z - ctr[1]) < 50)
  // 站台区只取上座点台面，离放坡 / 台沿 / 台阶 ≥ 0.5 m（墙脚带外扩的平地照用：惊声尖叫包络贴着城堡台的墙脚带）。
  const level = reliefHeight(load[0], load[1])
  const onLevel = (x: number, z: number): boolean => {
    const mk = reliefMark(x, z)
    if (mk === 2 || mk === 3) return false
    for (const [dx, dz] of LEVEL_PROBE) if (Math.abs(reliefHeight(x + dx, z + dz) - level) > MAZE_LEVEL_TOL_M) return false
    return true
  }
  /** 出口闸外通道带：闸口平头（闸内 1.4 m 只裁闸外半边），不往站台里裁。 */
  const exitCarve = (x: number, z: number): boolean =>
    ((x - exitGateP[0]) * exitFwd[0] + (z - exitGateP[1]) * exitFwd[1] >= 0 ||
      Math.hypot(x - exitGateP[0], z - exitGateP[1]) >= EXIT_HALF_M + EXIT_OUT_HALF_M) &&
    polyCapsuleDist([x, z], exitOuter, true) < EXIT_OUT_HALF_M
  const inR0 = (x: number, z: number): boolean => {
    const p: XZ = [x, z]
    const want =
      (site !== undefined && inSite(site, x, z, PAD_M)) ||
      boxes.some(bx => inSite(bx, x, z, PAD_M)) ||
      Math.hypot(x - load[0], z - load[1]) < SPOT_R_M ||
      Math.hypot(x - unloadP[0], z - unloadP[1]) < SPOT_R_M ||
      capsuleDist(p, load, ctr) < STRIP_HALF_M ||
      (!unloadApart && capsuleDist(p, unloadP, ctr) < STRIP_HALF_M) ||
      polyCapsuleDist(p, boardIn) < STRIP_HALF_M ||
      polyCapsuleDist(p, exitInner) < EXIT_HALF_M
    if (!want) return false
    // 外扩缓冲带可在彩车占位前收窄，站台自身仍须围住。
    if (parade.some(o => inSite(o, x, z, 0.8)) && !boxes.some(b => inSite(b, x, z, 0.2))) return false
    if (ed(x, z) < ROAD_KEEP_M) return false
    if (isWater(x, z)) return false
    if (!onLevel(x, z)) return false
    if (inZones(x, z, 0.1)) return false
    if (inCorr(p)) return false
    if (inOther(x, z, 0.3)) return false
    if (inApron(p, 1.0)) return false
    return true
  }
  const inR = (x: number, z: number): boolean => inR0(x, z) && !exitCarve(x, z)

  // 7. 上客路 + 上客闸（横穿时在站台侧路缘）
  const board: XZ[] = [[headGate.x, headGate.z]]
  for (let i = 1; i < Ad.length; i++) if (acum[i] > sHead + 0.05 && acum[i] < sLoadGate - 0.05) board.push(Ad[i])
  board.push(...(crossing ? boardIn : boardIn.slice(1)))
  if (crossing) {
    const lg = at(sLoadGate)
    const g = gateOf('load', lg.p, lg.dir, EXIT_HALF_M)
    gates.push(g)
    walls.push({ a: g.a, b: g.b })
  }
  const exitGate = gateOf('exit', exitGateP, exitFwd, EXIT_HALF_M)
  gates.push(exitGate)
  walls.push({ a: exitGate.a, b: exitGate.b })

  // 8. R 栅格 → marching squares
  let x0 = Infinity
  let z0 = Infinity
  let x1 = -Infinity
  let z1 = -Infinity
  const grow = (p: XZ, r: number) => {
    x0 = Math.min(x0, p[0] - r)
    z0 = Math.min(z0, p[1] - r)
    x1 = Math.max(x1, p[0] + r)
    z1 = Math.max(z1, p[1] + r)
  }
  if (site) grow([site.x, site.z], (site.r ?? Math.hypot(site.hw ?? 0, site.hd ?? 0)) + PAD_M + 1)
  for (const bx of boxes) grow([bx.x, bx.z], Math.hypot(bx.hw, bx.hd) + PAD_M + 1)
  for (const p of [load, unloadP, E, ...exitInner]) grow(p, 3)
  const C = CELL_M
  const nx = Math.ceil((x1 - x0) / C) + 3
  const nz = Math.ceil((z1 - z0) / C) + 3
  x0 -= C
  z0 -= C
  const grid = new Uint8Array(nx * nz)
  const grid0 = new Uint8Array(nx * nz)
  let carved = false
  for (let j = 1; j < nz - 1; j++) {
    for (let i = 1; i < nx - 1; i++) {
      const x = x0 + i * C
      const z = z0 + j * C
      if (!inR0(x, z)) continue
      grid0[j * nx + i] = 1
      if (exitCarve(x, z)) carved = true
      else grid[j * nx + i] = 1
    }
  }
  // 出口带从主站台切下的边角（切前连着上客 / 下客点，切后不连）不立栏：防孤立小栏圈
  if (carved) {
    const label = (gr: Uint8Array): Int32Array => {
      const lab = new Int32Array(nx * nz)
      const stack: number[] = []
      let n = 0
      for (let k0 = 0; k0 < gr.length; k0++) {
        if (!gr[k0] || lab[k0]) continue
        lab[k0] = ++n
        stack.push(k0)
        while (stack.length > 0) {
          const k = stack.pop() as number
          const i = k % nx
          for (const q of [i > 0 ? k - 1 : -1, i < nx - 1 ? k + 1 : -1, k - nx, k + nx]) {
            if (q < 0 || q >= gr.length || !gr[q] || lab[q]) continue
            lab[q] = n
            stack.push(q)
          }
        }
      }
      return lab
    }
    const seeds = [load, ...(unloadApart ? [] : [unloadP])]
      .map(p => [Math.round((p[0] - x0) / C), Math.round((p[1] - z0) / C)])
      .filter(([i, j]) => i >= 0 && i < nx && j >= 0 && j < nz)
      .map(([i, j]) => j * nx + i)
    const lab0 = label(grid0)
    const lab = label(grid)
    const main0 = new Set(seeds.map(k => lab0[k]).filter(v => v > 0))
    const keepL = new Set(seeds.map(k => lab[k]).filter(v => v > 0))
    for (let k = 0; k < grid.length; k++) if (grid[k] && !keepL.has(lab[k]) && main0.has(lab0[k])) grid[k] = 0
  }
  const g = (i: number, j: number) => grid[j * nx + i]
  const hPos = (i: number, j: number): XZ => [x0 + (i + 0.5) * C, z0 + j * C]
  const vPos = (i: number, j: number): XZ => [x0 + i * C, z0 + (j + 0.5) * C]
  type Key = string
  const segs: [Key, Key, XZ, XZ][] = []
  for (let j = 0; j < nz - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
      const code = g(i, j) | (g(i + 1, j) << 1) | (g(i + 1, j + 1) << 2) | (g(i, j + 1) << 3)
      if (code === 0 || code === 15) continue
      const e: [Key, XZ][] = [
        [`h${i},${j}`, hPos(i, j)],
        [`v${i + 1},${j}`, vPos(i + 1, j)],
        [`h${i},${j + 1}`, hPos(i, j + 1)],
        [`v${i},${j}`, vPos(i, j)],
      ]
      const add = (p: number, q: number) => segs.push([e[p][0], e[q][0], e[p][1], e[q][1]])
      switch (code) {
        case 1: case 14: add(3, 0); break
        case 2: case 13: add(0, 1); break
        case 3: case 12: add(3, 1); break
        case 4: case 11: add(1, 2); break
        case 6: case 9: add(0, 2); break
        case 7: case 8: add(3, 2); break
        case 5: add(3, 0); add(1, 2); break
        case 10: add(0, 1); add(2, 3); break
      }
    }
  }
  // 分类：外侧是水 / 已有栏 / 障碍 → 不立
  const keep = segs.filter(([, , p, q]) => {
    const m: XZ = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]
    const n = leftN(p, q)
    const outSide = inR(m[0] + n[0] * 0.2, m[1] + n[1] * 0.2) ? -1 : 1
    const qo: XZ = [m[0] + n[0] * 0.25 * outSide, m[1] + n[1] * 0.25 * outSide]
    // 外侧是水不立栏（桥 = 水上的路，照立）
    if (isWater(qo[0], qo[1]) && ctx.edgeDist(qo[0], qo[1]) >= 0) return false
    for (const w of walls) if (segDist(m, w.a, w.b) <= WALL_TOL_M) return false
    if (insideObstacle(qo[0], qo[1], 0, ctx.extra) !== null) return false
    return true
  })
  // 链化
  const adj = new Map<Key, number[]>()
  keep.forEach(([ka, kb], k) => {
    for (const key of [ka, kb]) {
      const l = adj.get(key)
      if (l) l.push(k)
      else adj.set(key, [k])
    }
  })
  const used = new Uint8Array(keep.length)
  const fence: FenceSeg[] = []
  const walk = (k0: number, fromKey: Key): XZ[] => {
    const pts: XZ[] = []
    let k = k0
    let key = fromKey
    pts.push(keep[k][0] === key ? keep[k][2] : keep[k][3])
    for (;;) {
      used[k] = 1
      const [ka, kb, pa, pb] = keep[k]
      const nextKey = ka === key ? kb : ka
      pts.push(ka === key ? pb : pa)
      const cand = (adj.get(nextKey) ?? []).find(c => !used[c])
      if (cand === undefined) break
      k = cand
      key = nextKey
    }
    return pts
  }
  // 先从端点（度 1）起链，再处理闭环
  for (const [key, list] of adj) {
    if (list.length !== 1 || used[list[0]]) continue
    splitSegs(simplify(walk(list[0], key), DP_TOL_M), fence)
  }
  for (let k = 0; k < keep.length; k++) {
    if (used[k]) continue
    const pts = walk(k, keep[k][0])
    splitSegs(simplify(pts, DP_TOL_M), fence)
  }

  // 排队折线：队首闸 → 引道倒走回 H0 → 迷宫折线余下部分（到牌坊）
  const queue: XZ[] = [[headGate.x, headGate.z]]
  for (let i = Ad.length - 1; i >= 0; i--) if (acum[i] < sHead - 0.05) queue.push(Ad[i])
  for (let i = hi + 1; i < maze.queue.length; i++) queue.push(maze.queue[i])

  if (!CROSSING_EXEMPTIONS.includes(a.id)) {
    const clear = (a: XZ, b: XZ, min: number) => {
      const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.25))
      for (let i = 0; i <= n; i++) {
        if (ctx.edgeDist(a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n) < min) return false
      }
      return true
    }
    const touchesRoad = [queue, board].some(line => line.slice(1).some((p, i) => !clear(line[i], p, 0)))
      || corridor.some(seg => !clear(seg.a, seg.b, RAIL_ROAD_M))
    if (touchesRoad) throw new Error(`${a.id} 排队或上客引道侵入公共园路`)
  }

  // 9. 亭让走道：原亭压上客线 / 出口线 / 闸 / 栏 / 台阶时，绕上客闸搜新位；放不下则不画（null）
  let booth: MazePose | null | undefined = undefined
  if (maze.booth) {
    const orig = maze.booth
    const boothHit = (pose: MazePose): boolean => {
      const pts = boothSamples(pose, BOOTH_HALF_M)
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i]
        if (polyMinDist(p, board) < BOOTH_WALK_M || polyMinDist(p, exitPath) < BOOTH_WALK_M) return true
        const mk = reliefMark(p[0], p[1])
        if (mk === 2 || mk === 3 || reliefWallAt(p[0], p[1])) return true
        for (let gi = 0; gi < gates.length; gi++) {
          if (segDist(p, gates[gi].a, gates[gi].b) < BOOTH_GATE_M) return true
        }
      }
      for (let i = 0; i < fence.length; i++) if (segHitsBox(fence[i].a, fence[i].b, pose, BOOTH_HALF_M)) return true
      for (let i = 0; i < corridor.length; i++) if (segHitsBox(corridor[i].a, corridor[i].b, pose, BOOTH_HALF_M)) return true
      return false
    }
    if (boothHit(orig)) {
      const loadGate = gates.find(gt => gt.kind === 'load')
      // 锚点 = 上客口：横穿项目是站台侧上客闸，其余队首闸本身就是 load 闸（窗朝它）
      const L: XZ = loadGate ? [loadGate.x, loadGate.z] : [headGate.x, headGate.z]
      const candHalf = BOOTH_HALF_M + BOOTH_MARGIN_M
      const boothObs: MldObstacle[] = [
        ...ctx.extra,
        ...mazeObstacles({ ...maze, booth: null, exitGate: { x: exitGate.x, z: exitGate.z, yaw: exitGate.yaw } }),
      ]
      for (const m of ctx.mazes.values()) if (m.id !== maze.id) boothObs.push(...mazeObstacles(m))
      const candOk = (cand: MazePose): boolean => {
        for (let i = 0; i < fence.length; i++) if (segHitsBox(fence[i].a, fence[i].b, cand, candHalf)) return false
        for (let i = 0; i < corridor.length; i++) if (segHitsBox(corridor[i].a, corridor[i].b, cand, candHalf)) return false
        for (let gi = 0; gi < gates.length; gi++) if (segHitsBox(gates[gi].a, gates[gi].b, cand, candHalf)) return false
        const pts = boothSamples(cand, candHalf)
        for (let i = 0; i < pts.length; i++) {
          const p = pts[i]
          const x = p[0]
          const z = p[1]
          if (inR(x, z)) return false
          // 自家占地里的园路支线也不放（ed 在占地内抬高过）
          if (ed(x, z) < ROAD_KEEP_M || ctx.edgeDist(x, z) < ROAD_KEEP_M) return false
          if (isWater(x, z)) return false
          if (!onLevel(x, z) || reliefWallAt(x, z)) return false
          if (inZones(x, z, 0.2)) return false
          if (inOther(x, z, 0.3)) return false
          if (inApron(p, 1.2)) return false
          if (insideObstacle(x, z, 0.1, boothObs) !== null) return false
          if (polyMinDist(p, board) < BOOTH_WALK_M || polyMinDist(p, exitPath) < BOOTH_WALK_M) return false
          for (let gi = 0; gi < gates.length; gi++) {
            if (segDist(p, gates[gi].a, gates[gi].b) < BOOTH_GATE_M) return false
          }
          for (let ci = 0; ci < corridor.length; ci++) {
            if (segDist(p, corridor[ci].a, corridor[ci].b) < 0.25) return false
          }
        }
        return !boothHit(cand)
      }
      let best: MazePose | null = null
      let bestScore = Infinity
      for (let ri = 0; ri <= 22; ri++) {
        const r = 1.6 + ri * 0.2
        for (let k = 0; k < 32; k++) {
          const th = (k / 32) * Math.PI * 2
          const cx = L[0] + Math.sin(th) * r
          const cz = L[1] + Math.cos(th) * r
          const cand: MazePose = { x: cx, z: cz, yaw: Math.atan2(L[0] - cx, L[1] - cz) }
          if (!candOk(cand)) continue
          const sc = Math.hypot(cx - L[0], cz - L[1]) + 0.3 * Math.hypot(cx - orig.x, cz - orig.z)
          if (sc < bestScore) {
            bestScore = sc
            best = cand
          }
        }
        if (best) break
      }
      if (best) {
        booth = best
      } else {
        booth = null
        ctx.debug?.(a.id, '迷宫亭无处可挪')
      }
    }
  }

  const base: Enclosure = {
    id: a.id,
    queue,
    board,
    load,
    unload: unloadP,
    exitPath,
    gates,
    corridor,
    fence,
    crossing,
    arch: [maze.arch.x, maze.arch.z],
  }
  return booth !== undefined ? { ...base, booth } : base
}

// ── 碰撞 ────────────────────────────────────────────────────────────────

/** 围栏 / 引道栏薄墙 + 队首闸 / 上客闸实心横杆 + 出口闸两端柱。出口闸本身是单向闸（见 enclosureOneWays）。 */
export function enclosureObstacles(e: Enclosure): MldObstacle[] {
  const label = `flow:${e.id}`
  const out: MldObstacle[] = []
  for (const s of e.fence) out.push(wallBox(s.a, s.b, 0.06, label))
  for (const s of e.corridor) out.push(wallBox(s.a, s.b, 0.06, label))
  for (const g of e.gates) {
    if (g.kind === 'exit') {
      for (const p of [g.a, g.b]) {
        const c: MldCircleObstacle = { kind: 'circle', x: p[0], z: p[1], r: 0.12, label }
        out.push(c)
      }
    } else out.push(wallBox(g.a, g.b, 0.08, label))
  }
  return out
}

/** 单向出口闸：只许沿 yaw 方向穿过。 */
export function enclosureOneWays(e: Enclosure): MldOneWay[] {
  return e.gates
    .filter(g => g.kind === 'exit')
    .map(g => ({ a: g.a, b: g.b, fx: Math.sin(g.yaw), fz: Math.cos(g.yaw), label: `flow:${e.id}` }))
}

/** 交还点至少走过出口闸这么远（沿闸外法线）：角色别停在闸身里。 */
export const RELEASE_PAST_GATE_M = 1.0

/** 乘坐状态机几何（玩家与 NPC 共用）：队列 / 牌坊 / 上客路 / 出口通道 / 出口闸。出口折线末点不够远就沿闸外法线续一段。 */
export function riderGeoOf(e: Enclosure, maze: MazePlan): RiderGeo {
  const g = e.gates.find(g => g.kind === 'exit')
  const end = e.exitPath[e.exitPath.length - 1]!
  let exitPath = e.exitPath
  if (g) {
    const nx = Math.sin(g.yaw)
    const nz = Math.cos(g.yaw)
    const lack = RELEASE_PAST_GATE_M - ((end[0] - g.x) * nx + (end[1] - g.z) * nz)
    if (lack > 0.01) exitPath = [...exitPath, [end[0] + nx * lack, end[1] + nz * lack]]
  }
  // ③ 排队区盒 = 实际启用道 + 截断活门走廊 + 进口窄道/牌坊净空 + 围合后队首闸内引道（不含未启用空道、过路 board 段与出口区）
  const P = MAZE_PITCH_M
  const f = maze.frame
  const yaw = Math.atan2(f.u[0], f.u[1])
  const W = (u: number, v: number): XZ => [f.o[0] + f.u[0] * u + f.v[0] * v, f.o[1] + f.u[1] * u + f.v[1] * v]
  const box = (u0: number, u1: number, v0: number, v1: number) => {
    const c = W((u0 + u1) / 2, (v0 + v1) / 2)
    return { x: c[0], z: c[1], yaw, hw: Math.abs(v1 - v0) / 2, hd: Math.abs(u1 - u0) / 2 }
  }
  const queueZones = [box(-0.05, f.depth, 0, maze.activeLanes * P)]
  if (maze.activeLanes < maze.lanes) {
    const ue0 = maze.lanes % 2 ? f.depth - MAZE_TURN_M : 0
    queueZones.push(box(ue0, ue0 + MAZE_TURN_M, maze.activeLanes * P, maze.lanes * P))
  }
  const zChute = maze.zones[1]
  if (zChute) queueZones.push({ x: zChute.x, z: zChute.z, yaw: zChute.rot, hw: zChute.hw + 0.05, hd: zChute.hd + 0.05 })
  const fx = Math.sin(maze.arch.yaw)
  const fz = Math.cos(maze.arch.yaw)
  queueZones.push({ x: maze.arch.x + fx * 0.05, z: maze.arch.z + fz * 0.05, yaw: maze.arch.yaw, hw: ARCH_CLEAR_M / 2 - 0.15, hd: 0.25 })
  const H0 = W(0, P / 2)
  const hi = e.queue.findIndex(p => Math.hypot(p[0] - H0[0], p[1] - H0[1]) < 0.05)
  let s = 0
  for (let i = 1; i <= hi; i++) {
    const p0 = e.queue[i - 1]
    const p1 = e.queue[i]
    const L = Math.hypot(p1[0] - p0[0], p1[1] - p0[1])
    const t0 = Math.max(s, 0.55) - s
    s += L
    if (L - t0 < 0.05) continue
    const dx = (p1[0] - p0[0]) / L
    const dz = (p1[1] - p0[1]) / L
    const a0 = t0 > 0 ? t0 : -0.15
    const a1 = L + 0.15
    const tm = (a0 + a1) / 2
    queueZones.push({ x: p0[0] + dx * tm, z: p0[1] + dz * tm, yaw: Math.atan2(dx, dz), hw: 0.45, hd: (a1 - a0) / 2 })
  }
  // 站台跟前按 F 判隔栏 / 找绕行点用：站台围栏 + 引道侧栏 + 闸杆 + 自家迷宫栏与牌坊柱
  const walls: FenceSeg[] = [...e.fence, ...e.corridor, ...e.gates.map(g => ({ a: g.a, b: g.b })), ...maze.rails, ...maze.gates, ...archWalls(maze)]
  return { queue: e.queue, arch: maze.arch, board: e.board, exitPath, exitGate: g ? [g.x, g.z] : end, queueZones, walls, headBackM: GATE_HEAD_BACK_M }
}

/** 把迷宫队列换成围合后的排队折线（队首 = 闸）。 */
export function withEnclosureQueues<T extends { readonly attractions: readonly AttractionSpec[] }>(
  specs: readonly T[],
  enc: ReadonlyMap<string, Enclosure>,
): T[] {
  return specs.map(s => ({
    ...s,
    attractions: s.attractions.map(a => {
      const e = enc.get(a.id)
      return e ? { ...a, queue: e.queue } : a
    }),
  }))
}

/** 迷宫自带的出口三辊闸挪到围合出口闸处（朝外），并同步挪位后的操作亭；没围合的照旧。 */
export function withEnclosureExits(mazes: ReadonlyMap<string, MazePlan>, enc: ReadonlyMap<string, Enclosure>): Map<string, MazePlan> {
  const out = new Map<string, MazePlan>()
  for (const [id, m] of mazes) {
    const e = enc.get(id)
    const g = e?.gates.find(gt => gt.kind === 'exit')
    const booth = e?.booth
    if (!g && booth === undefined) {
      out.set(id, m)
      continue
    }
    let next: MazePlan = m
    if (g) next = { ...next, exitGate: { x: g.x, z: g.z, yaw: g.yaw } }
    if (booth !== undefined) next = { ...next, booth }
    out.set(id, next)
  }
  return out
}
