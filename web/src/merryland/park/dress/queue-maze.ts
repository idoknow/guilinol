/**
 * IDOK-644 排队蛇形迷宫规划（纯数据，Node 可单测；运行时按当前占地 / 入口现算，不写死坐标）。
 *
 * 尺寸取 rides-v2 调研第一章：单列净宽 1.20 m（栏中心距 1.32 m）、180° 折返净深 1.55 m、立柱距 ≤ 1.80 m、
 * 扶手高 1.15 m；按 capacity 选小 / 中 / 大三档（6 / 9 / 14 道，直段 12.6 / 14.4 / 15 m），空地不够就降档，最少 3 道（2 折）。
 *
 * 每个非商店项目在上客闸 `a.entrance` 旁的空地上摆一个矩形迷宫（局部系 u 沿道、v 横跨道）：
 * - 第 0 道是队首：u = 0 端盖留口，接一小段引道到 `a.entrance`（队列折线首点 = 上客闸）；
 * - 道与道之间隔栏，折返口在两端交替；最后一道的进口端盖留口，接 0.9–3.8 m 进口窄道 + 入口牌坊，牌坊离园路 ≤ 3 m；
 * - 不压园路 / 水 / 桥面 / 碰撞体 / 其他项目占地 / 验收机位 2.7 m / 其他项目出入口 / 已排好的迷宫；
 * - 不压台地墙脚带 / 台阶 / 火山岩（reliefMark ≠ 0），迷宫本体 + 进口窄道 + 牌坊落在同一台面（reliefHeight 一致）；
 *   上客闸可在另一台面（城堡 / 神码），引道走台阶上下，墙体由 walkable 挡住；引道离台边墙面 ≥ 半道 + 0.15 m，两侧栏落在踏步上；
 *   运动包络（MAZE_SWEEPS）只挡迷宫本体 / 牌坊，引道可穿过去接站台里的上客闸；
 *   桥面里只有标了 `queue` 的临水整块平台（MldRectDeck，如海盗船白拱平台）可铺，离台边留出周边栏杆，部件落在台面高（mazeFloorY）；
 * - 队列满额（QUEUE_ROUNDS[kind] × capacity × 0.7 m，与 life/sim 排队上限同口径）用不满整座迷宫时，进口侧多余几道的隔栏在进口端开「截断活门」，
 *   队列折线从第 m 道直接横穿活门走廊到进口：仿真只排在用得上的几道里，玩家进门不用绕空迷宫。
 *
 * 输出：队列折线（队首在前）、栏段、活门、禁入区、牌坊 / 测高尺 / 操作亭 / 出口闸位姿（yaw：局部 +z 朝外 = (sin yaw, cos yaw)）。
 */
import {
  MLD_DECKS, MLD_SHOTS_ALL, MLD_SITES, wallBox, type MldBoxObstacle, type MldCircleObstacle, type MldObstacle, type MldRectDeck, type MldSite,
} from '../../contract.ts'
import { deckAt, reliefWallAt, walkable } from '../../collision.ts'
import { gameClaims } from '../play/games/sites.ts'
import { groundHeight } from '../terrain.ts'
import { reliefHeight, reliefMark } from '../relief.ts'
import { QUEUE_ROUNDS, type AttractionSpec, type PathGraph, type PathQuery } from '../core/types.ts'
import type { XZ } from '../survey.ts'
import flyingFlow from '../rides/dream.flying/flow.ts'
import screamFlow from '../rides/dream.scream/flow.ts'
import { screamRigObstacles } from '../rides/dream.scream/layout.ts'
import { PROMENADE_OBSTACLES } from '../lands/gate/promenade.ts'
import { WG_SITE } from '../extras/watergun/site.ts'
import { magicCastleBox } from '../lands/west/spec.ts'
import { coasterPierObstacles } from '../lands/pacific/coaster-piers.ts'
import { legacyQueueId } from './queue-signs.ts'

/** 单列净宽（m）。 */
export const MAZE_LANE_CLEAR_M = 1.2
/** 栏中心距 = 净宽 + 栏厚（m）。 */
export const MAZE_PITCH_M = 1.32
/** 180° 折返净深：隔栏端柱到端盖（m）。 */
export const MAZE_TURN_M = 1.55
/** 立柱最大间距（m）。 */
export const MAZE_POST_STEP_M = 1.8
/** 扶手顶标高（m）。 */
export const MAZE_RAIL_H_M = 1.15
/** 立柱外径（m，转角 / 端头 0.1）。 */
export const MAZE_POST_D_M = 0.08
/** 一格队位（与 life/sim QUEUE_SPACING_M 一致）。 */
export const MAZE_SLOT_M = 0.7
export const MAZE_MIN_LANES = 3
const CASTLE_BOOK: XZ = [240.79, -39.70]
const CONNECTOR_EDGE_M = MAZE_PITCH_M / 2 + 0.30
/** 入口牌坊净跨 / 立柱截面（m）。 */
export const ARCH_CLEAR_M = 3.2
export const ARCH_PILLAR_M = 0.5
/** 牌坊外侧离园路路缘上限（m）。 */
export const ARCH_PATH_MAX_M = 3
/** 离验收机位最小距离（m）。 */
export const MAZE_SHOT_CLEAR_M = 2.7

export interface MazePose {
  readonly x: number
  readonly z: number
  /** 局部 +z 朝外（迎客面）= (sin yaw, cos yaw)。 */
  readonly yaw: number
}

export type MazeRailKind = 'edge' | 'divider' | 'cap' | 'chute' | 'wing'

export interface MazeRail {
  readonly a: XZ
  readonly b: XZ
  readonly kind: MazeRailKind
}

/** 禁入区（盒，rot 同 MldBoxObstacle）：迷宫矩形 / 进口窄道 / 牌坊。 */
export interface MazeZone {
  readonly x: number
  readonly z: number
  readonly hw: number
  readonly hd: number
  readonly rot: number
}

export interface MazeFrame {
  /** 局部原点（u = 0, v = 0）。 */
  readonly o: XZ
  readonly u: XZ
  readonly v: XZ
  /** 矩形 u 向深度 D / v 向宽度 W（m）。 */
  readonly depth: number
  readonly width: number
}

export interface MazePlan {
  readonly id: string
  readonly land: AttractionSpec['land']
  readonly name: string
  readonly thrill: number
  readonly lanes: number
  /** 队列实际用到的道数（其余几道由截断活门旁路）。 */
  readonly activeLanes: number
  readonly frame: MazeFrame
  /** 队列折线：首点 = a.entrance（上客闸），末点 = 入口牌坊。 */
  readonly queue: readonly XZ[]
  /** 队列折线长（m）。 */
  readonly length: number
  /** 整座迷宫走满的长度（m）。 */
  readonly fullLength: number
  /** 满额队长下限 max(capacity × QUEUE_ROUNDS[kind] × 0.7, 21)（m）。 */
  readonly target: number
  readonly rails: readonly MazeRail[]
  /** 截断活门（开启状态的门扇，贴端盖内侧）。 */
  readonly gates: readonly MazeRail[]
  readonly zones: readonly MazeZone[]
  readonly arch: MazePose
  readonly gauge: MazePose
  readonly booth: MazePose | null
  readonly exitGate: MazePose | null
}

// ── 基础几何 ────────────────────────────────────────────────────────────

const P = MAZE_PITCH_M
const TURN = MAZE_TURN_M
const HALF_TURN = TURN / 2
/** 矩形最短深度：两端折返 + 一跨直段。 */
const D_MIN = 2 * TURN + 1.8

export function segDist(p: XZ, a: XZ, b: XZ): number {
  const dx = b[0] - a[0]
  const dz = b[1] - a[1]
  const L2 = dx * dx + dz * dz
  const t = L2 > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / L2)) : 0
  return Math.hypot(p[0] - (a[0] + dx * t), p[1] - (a[1] + dz * t))
}

/** 两线段最小距离（相交 = 0）。 */
export function segSegDist(a: XZ, b: XZ, c: XZ, d: XZ): number {
  const cross = (o: XZ, p: XZ, q: XZ) => (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0])
  const d1 = cross(a, b, c)
  const d2 = cross(a, b, d)
  const d3 = cross(c, d, a)
  const d4 = cross(c, d, b)
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return 0
  return Math.min(segDist(a, c, d), segDist(b, c, d), segDist(c, a, b), segDist(d, a, b))
}

export function polyLength(pts: readonly XZ[]): number {
  let s = 0
  for (let i = 1; i < pts.length; i++) s += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])
  return s
}

/** 点到折线距离。 */
export function polyDist(p: XZ, pts: readonly XZ[]): number {
  if (pts.length === 1) return Math.hypot(p[0] - pts[0][0], p[1] - pts[0][1])
  let d = Infinity
  for (let i = 1; i < pts.length; i++) d = Math.min(d, segDist(p, pts[i - 1], pts[i]))
  return d
}

/** 点是否在占地（含外扩 pad）内。 */
export function inSite(s: MldSite, x: number, z: number, pad: number): boolean {
  const dx = x - s.x
  const dz = z - s.z
  if (s.r !== undefined) return Math.hypot(dx, dz) < s.r + pad
  const rot = s.rot ?? 0
  const c = Math.cos(rot)
  const sn = Math.sin(rot)
  const lx = dx * c - dz * sn
  const lz = dx * sn + dz * c
  return Math.abs(lx) < (s.hw ?? 0) + pad && Math.abs(lz) < (s.hd ?? 0) + pad
}

export function inZone(zn: MazeZone, x: number, z: number, pad = 0): boolean {
  const c = Math.cos(zn.rot)
  const s = Math.sin(zn.rot)
  const dx = x - zn.x
  const dz = z - zn.z
  return Math.abs(dx * c - dz * s) < zn.hw + pad && Math.abs(dx * s + dz * c) < zn.hd + pad
}

/** 满额队长下限（m）：仿真最多 QUEUE_ROUNDS[kind] × capacity 人（演出 1 批、其余 2 批）、每人 0.7 m；再短也留 21 m（30 格）。 */
export function mazeTarget(a: AttractionSpec): number {
  return Math.max(a.capacity * QUEUE_ROUNDS[a.kind] * MAZE_SLOT_M, 21)
}

const MAZE_LOOSE = new Set(['china.shenma', 'mantuoluo.yuelao', 'dream.flying', 'west.htl', 'europe.kart']) // 其余按需定道数：铺到够满额 + 3 m 即止（2b5b 太大）；月老 / 神马缩了排不上，飞翔缩了没处立篷，轰天雷出口闸压台阶，漂移压渔网
/** 调研三档：小 6 道 × 12.6 m / 中 9 道 × 14.4 m / 大 14 道 × 15 m（直段；矩形深 = 直段 + 3.4 m）。 */
export function mazeTier(a: AttractionSpec): { readonly lanes: number; readonly depth: number } {
  if (a.capacity <= 20) return { lanes: 6, depth: 12.6 + 3.4 }
  if (a.capacity <= 32) return { lanes: 9, depth: 14.4 + 3.4 }
  return { lanes: 14, depth: 15 + 3.4 }
}

export function hasMaze(a: AttractionSpec): boolean {
  return a.kind !== 'stall' && a.land !== 'gate' && a.capacity > 0
}

/** 整座 N 道 × 深 D 迷宫的折线长（引道 / 窄道除外）。 */
function serpentineLength(N: number, D: number): number {
  return N * (D - TURN) + TURN + (N - 1) * P
}

// ── 规划 ────────────────────────────────────────────────────────────────

interface Frame {
  readonly ox: number
  readonly oz: number
  readonly ux: number
  readonly uz: number
  readonly vx: number
  readonly vz: number
}

const W = (f: Frame, u: number, v: number): XZ => [f.ox + f.ux * u + f.vx * v, f.oz + f.uz * u + f.vz * v]

/** 空地细格 / 粗格（3 × 3 细格整格可用时一次判完）。 */
const CELL = 0.5
const COARSE = 3
/** 每个项目的空地窗口半径（m）：远引道 18 m + 最大迷宫对角 26 m + 牌坊。 */
const GRID_R = 48
const GRID_N = Math.round((2 * GRID_R) / CELL)
/** 迷宫局部格：沿道 0.45 m、横跨道半个栏距（栏线 / 道中线交替）。 */
const SU = 0.45
const SV = P / 2
/** 引道（上客闸 → 队首口）最长（m）。 */
const CONN_MAX_M = 9
/** 前两轮放不下的项目再排一轮：引道可沿可站格绕开占地 / 走桥，最长（m）。 */
const CONN_FAR_M = 18
const FOLDED_ROUTE_M = 26
const I0_MAX = Math.ceil(FOLDED_ROUTE_M / SU)
const J0_MAX = Math.ceil(FOLDED_ROUTE_M / SV)
const NI = I0_MAX + 46
const NJ = J0_MAX + 2 * 14 + 3
const LAT_W = 2 * NI + 1
const LAT_H = 2 * NJ + 1
/** 引道禁入带半宽（m）：别的迷宫 / 树 / 护栏不压排队引道；离上客闸 1.2 m 起算（让出护栏门）。 */
const CONN_ZONE_HW = 0.45
const CONN_ZONE_SKIP_M = 1.2
/** 牌坊 / 喇叭口宽松判定离路缘（m，格心判定；实际 ≥ 0.35）：占地 / 迷宫间距也放宽到 0.4 m。 */
const ARCH_EDGE_M = 0.7
/** 牌坊离进口最远（m）。 */
const CL_MAX = 4
const CLS = [0.9, 1.6, 2.4, 3.2, CL_MAX] as const
/** 候选精算上限（防病态场地拖慢加载）。 */
const EVAL_MAX = 5000

export interface MazeOptions {
  /** 只规划这些 id（测试 / 调试）。 */
  readonly only?: readonly string[]
  /** 调试计数（各淘汰原因）。 */
  readonly stats?: Record<string, number>
  /** 调试：拿到每个项目的空地判定函数。 */
  readonly probe?: (id: string, free: (p: XZ) => boolean) => void
}

let STATS: Record<string, number> | null = null
let PROBE: MazeOptions['probe'] | null = null
const tick = (k: string) => {
  if (STATS) STATS[k] = (STATS[k] ?? 0) + 1
}

// ── 园路路缘距离（分桶索引，比 paths.nearest 快一个量级，且取所有边的最小值） ──

const EDGE_B = 8
const EDGE_REACH = 9
const edgeCache = new WeakMap<PathGraph, (x: number, z: number) => number>()

/** 点到最近园路路缘的距离（路面内为负；超过 9 m 返回 Infinity）。 */
export function pathEdgeDist(paths: PathQuery): (x: number, z: number) => number {
  const g = paths.graph
  const cached = edgeCache.get(g)
  if (cached) return cached
  const raw: number[] = []
  let x0 = Infinity
  let z0 = Infinity
  let x1 = -Infinity
  let z1 = -Infinity
  for (const e of g.edges) {
    for (let i = 1; i < e.points.length; i++) {
      const a = e.points[i - 1]
      const b = e.points[i]
      raw.push(a[0], a[1], b[0], b[1], e.widthM / 2)
      x0 = Math.min(x0, a[0], b[0])
      z0 = Math.min(z0, a[1], b[1])
      x1 = Math.max(x1, a[0], b[0])
      z1 = Math.max(z1, a[1], b[1])
    }
  }
  const seg = Float64Array.from(raw)
  const pad = EDGE_REACH + 20
  x0 -= pad
  z0 -= pad
  const nx = Math.ceil((x1 + pad - x0) / EDGE_B) + 1
  const nz = Math.ceil((z1 + pad - z0) / EDGE_B) + 1
  const buckets: number[][] = Array.from({ length: nx * nz }, () => [])
  for (let s = 0; s < seg.length; s += 5) {
    const r = seg[s + 4] + EDGE_REACH
    const bx0 = Math.floor((Math.min(seg[s], seg[s + 2]) - r - x0) / EDGE_B)
    const bx1 = Math.floor((Math.max(seg[s], seg[s + 2]) + r - x0) / EDGE_B)
    const bz0 = Math.floor((Math.min(seg[s + 1], seg[s + 3]) - r - z0) / EDGE_B)
    const bz1 = Math.floor((Math.max(seg[s + 1], seg[s + 3]) + r - z0) / EDGE_B)
    for (let bz = Math.max(0, bz0); bz <= Math.min(nz - 1, bz1); bz++) {
      for (let bx = Math.max(0, bx0); bx <= Math.min(nx - 1, bx1); bx++) buckets[bz * nx + bx].push(s)
    }
  }
  const fn = (x: number, z: number): number => {
    const bx = Math.floor((x - x0) / EDGE_B)
    const bz = Math.floor((z - z0) / EDGE_B)
    if (bx < 0 || bz < 0 || bx >= nx || bz >= nz) return Infinity
    let d = Infinity
    for (const s of buckets[bz * nx + bx]) {
      const ax = seg[s]
      const az = seg[s + 1]
      const dx = seg[s + 2] - ax
      const dz = seg[s + 3] - az
      const L2 = dx * dx + dz * dz
      const t = L2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L2)) : 0
      const dd = Math.hypot(x - ax - dx * t, z - az - dz * t) - seg[s + 4]
      if (dd < d) d = dd
    }
    return d
  }
  edgeCache.set(g, fn)
  return fn
}

/** 桥面外包盒（粗筛：盒外一定不在桥面上）。 */
let deckBoxes: Float64Array | null = null
function nearDeck(x: number, z: number): boolean {
  if (!deckBoxes) {
    const raw: number[] = []
    for (const d of MLD_DECKS) {
      if (d.kind === 'line') {
        let x0 = Infinity
        let z0 = Infinity
        let x1 = -Infinity
        let z1 = -Infinity
        for (const p of d.axis) {
          x0 = Math.min(x0, p[0])
          z0 = Math.min(z0, p[1])
          x1 = Math.max(x1, p[0])
          z1 = Math.max(z1, p[1])
        }
        const r = d.halfWidth + 1
        raw.push(x0 - r, z0 - r, x1 + r, z1 + r)
      } else {
        const r = Math.hypot(d.hw, d.hd) + 1
        raw.push(d.x - r, d.z - r, d.x + r, d.z + r)
      }
    }
    deckBoxes = Float64Array.from(raw)
  }
  for (let i = 0; i < deckBoxes.length; i += 4) {
    if (x >= deckBoxes[i] && z >= deckBoxes[i + 1] && x <= deckBoxes[i + 2] && z <= deckBoxes[i + 3]) return true
  }
  return false
}

/** 可铺迷宫平台的周边栏杆让位（m）：bridges.ts 平台栏杆在台边内 0.1 m、柱宽 0.16 m。 */
const DECK_EDGE_M = 0.3

/** 点在可铺迷宫的平台（MldRectDeck.queue）上时返回该平台，否则 null（地面 / 桥 / 栈道）。 */
function queueDeckAt(x: number, z: number): MldRectDeck | null {
  if (!nearDeck(x, z)) return null
  const h = deckAt(x, z)
  return h && h.deck.kind === 'rect' && h.deck.queue ? h.deck : null
}

/**
 * 桥面禁铺：真桥 / 栈道 / 浮桥 / 普通平台一律禁；可铺迷宫的平台离台边不足 m（再让周边栏杆 DECK_EDGE_M）也禁。
 * walkable 在桥面上只看点本身，台边距离要在这里补。
 */
function deckBlocks(x: number, z: number, m: number): boolean {
  if (!nearDeck(x, z)) return false
  const h = deckAt(x, z)
  if (!h) return false
  const d = h.deck
  if (d.kind !== 'rect' || !d.queue) return true
  const c = Math.cos(d.rot)
  const s = Math.sin(d.rot)
  const dx = x - d.x
  const dz = z - d.z
  return Math.min(d.hw - Math.abs(dx * c - dz * s), d.hd - Math.abs(dx * s + dz * c)) < m + DECK_EDGE_M
}

/** 迷宫部件落脚高：可铺迷宫的平台上取台面高，其余取地形（迷宫不上别的桥面）。 */
export function mazeFloorY(x: number, z: number): number {
  const d = queueDeckAt(x, z)
  return d ? d.deckY : groundHeight(x, z)
}

// ── 全园共享空地场（不随项目变：可站 / 不压路 / 不上桥 / 避机位） ─────────

interface Field {
  readonly x0: number
  readonly z0: number
  readonly nx: number
  readonly nz: number
  /** 细格静态可用。 */
  cell(ix: number, iz: number): boolean
  /** 可站（r 0.3，园路 / 桥面也算）：引道、牌坊门前。 */
  walk(x: number, z: number): boolean
}

/** 同一台面容差（m）：台顶 / 地面的 reliefHeight 都是常数，跨台边才会差出台高。 */
export const MAZE_LEVEL_TOL_M = 0.05
/** 迷宫格心离施工高差（坡脚 / 台沿 / 坡舌侧坡）的净距（m）：坡舌侧坡没有外扩墙脚带，只靠掩码时栏会贴着坡脚。 */
export const MAZE_RELIEF_CLEAR_M = 1.2
const RING8: readonly XZ[] = Array.from({ length: 8 }, (_, k) => [Math.sin((k * Math.PI) / 4), Math.cos((k * Math.PI) / 4)] as XZ)
/** 引道离台边墙面的净距（m）= 引道两侧栏半距（enclosure.ts LANE_HALF_M）+ 0.15：走台阶时两侧栏落在踏步上，不立到台阶侧坡 / 挡土墙面上。 */
const CONN_WALL_CLEAR_M = MAZE_PITCH_M / 2 + 0.15
/** 引道采样点：本身或一圈 CONN_WALL_CLEAR_M 内有台边墙面（collision.reliefWallAt）。 */
function nearReliefWall(x: number, z: number): boolean {
  if (reliefWallAt(x, z)) return true
  for (const [dx, dz] of RING8) if (reliefWallAt(x + dx * CONN_WALL_CLEAR_M, z + dz * CONN_WALL_CLEAR_M)) return true
  return false
}

/**
 * 台地墙脚带 / 台阶 / 火山岩（reliefMark ≠ 0）不铺迷宫；h > 0 时（粗格）四角也要是 0。
 * 另按 reliefHeight 量一圈（格心外 MAZE_RELIEF_CLEAR_M + h）：同台面才算平地。
 */
function reliefFlat(x: number, z: number, h: number): boolean {
  if (reliefMark(x, z) !== 0) return false
  const k = h * Math.SQRT1_2
  if (h > 0) for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) if (reliefMark(x + sx * k, z + sz * k) !== 0) return false
  const y = reliefHeight(x, z)
  const r = MAZE_RELIEF_CLEAR_M + h
  for (const [dx, dz] of RING8) if (Math.abs(reliefHeight(x + dx * r, z + dz * r) - y) > MAZE_LEVEL_TOL_M) return false
  return true
}

/** 迷宫本体 + 进口窄道 + 牌坊整片 reliefHeight 一致（1 m 采样，含四边）。 */
function levelOk(f: Frame, N: number, D: number, mouth: 0 | 1, cl: number): boolean {
  let lo = Infinity
  let hi = -Infinity
  const take = (p: XZ): boolean => {
    const h = reliefHeight(p[0], p[1])
    lo = Math.min(lo, h)
    hi = Math.max(hi, h)
    return hi - lo <= MAZE_LEVEL_TOL_M
  }
  const nu = Math.max(1, Math.ceil(D))
  const nv = Math.max(1, Math.ceil(N * P))
  for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) if (!take(W(f, (D * i) / nu, (N * P * j) / nv))) return false
  const { m, out, lat } = mouthOf(N, D, mouth)
  const half = ARCH_CLEAR_M / 2 + ARCH_PILLAR_M
  for (let s = 0; s <= cl + 0.01; s += 0.8) if (!take(W(f, m[0] + out[0] * s, m[1] + out[1] * s))) return false
  for (const l of [-half, 0, half]) if (!take(W(f, m[0] + out[0] * cl + lat[0] * l, m[1] + out[1] * cl + lat[1] * l))) return false
  return true
}

function makeField(
  attractions: readonly AttractionSpec[],
  extra: readonly MldObstacle[],
  edgeDist: (x: number, z: number) => number,
): Field {
  let x0 = Infinity
  let z0 = Infinity
  let x1 = -Infinity
  let z1 = -Infinity
  for (const a of attractions) {
    x0 = Math.min(x0, a.entrance[0])
    z0 = Math.min(z0, a.entrance[1])
    x1 = Math.max(x1, a.entrance[0])
    z1 = Math.max(z1, a.entrance[1])
  }
  const pad = GRID_R + 4
  x0 = Math.floor((x0 - pad) / (CELL * COARSE)) * CELL * COARSE
  z0 = Math.floor((z0 - pad) / (CELL * COARSE)) * CELL * COARSE
  const nx = Math.ceil((x1 + pad - x0) / (CELL * COARSE)) * COARSE
  const nz = Math.ceil((z1 + pad - z0) / (CELL * COARSE)) * COARSE
  const fine = new Uint8Array(nx * nz)
  const walkM = new Uint8Array(nx * nz)
  const cnx = nx / COARSE
  const coarse = new Uint8Array(cnx * (nz / COARSE))
  const shots = MLD_SHOTS_ALL
  const staticAt = (x: number, z: number, h: number): boolean => {
    for (const s of shots) if (Math.hypot(s.x - x, s.z - z) < MAZE_SHOT_CLEAR_M + 0.35 + h) return false
    if (edgeDist(x, z) < 0.8 + h) return false
    if (!reliefFlat(x, z, h)) return false
    if (deckBlocks(x, z, 0.42 + h)) return false
    return walkable(x, z, 0.42 + h, extra)
  }
  const H = ((COARSE * CELL) / 2) * Math.SQRT2
  const half = (COARSE * CELL) / 2
  return {
    x0, z0, nx, nz,
    cell(ix, iz) {
      if (ix < 0 || iz < 0 || ix >= nx || iz >= nz) return false
      const k = iz * nx + ix
      const m = fine[k]
      if (m) return m === 1
      const cx = Math.floor(ix / COARSE)
      const cz = Math.floor(iz / COARSE)
      const ck = cz * cnx + cx
      let c = coarse[ck]
      if (!c) {
        const xc = x0 + (cx + 0.5) * COARSE * CELL
        const zc = z0 + (cz + 0.5) * COARSE * CELL
        tick('coarse')
        let ok = staticAt(xc, zc, H)
        if (ok && nearDeck(xc, zc)) {
          // 整格一次判完只许同一层：格心在地面则四角不能上桥面；格心在可铺平台上则四角须在同一平台。
          const d0 = queueDeckAt(xc, zc)
          for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
            const h = ok ? deckAt(xc + sx * half, zc + sz * half) : null
            if (h && h.deck !== d0) ok = false
          }
        }
        coarse[ck] = c = ok ? 1 : 2
      }
      if (c === 1) {
        fine[k] = 1
        return true
      }
      tick('fine')
      const ok = staticAt(x0 + (ix + 0.5) * CELL, z0 + (iz + 0.5) * CELL, 0)
      fine[k] = ok ? 1 : 2
      return ok
    },
    walk(x, z) {
      const ix = Math.floor((x - x0) / CELL)
      const iz = Math.floor((z - z0) / CELL)
      if (ix < 0 || iz < 0 || ix >= nx || iz >= nz) return walkable(x, z, 0.3, extra)
      const k = iz * nx + ix
      const m = walkM[k]
      if (m) return m === 1
      tick('walk')
      const ok = walkable(x0 + (ix + 0.5) * CELL, z0 + (iz + 0.5) * CELL, 0.3, extra)
      walkM[k] = ok ? 1 : 2
      return ok
    },
  }
}

interface Ctx {
  readonly allowRoad: boolean
  readonly routeLimit: number
  readonly paths: PathQuery
  readonly extra: readonly MldObstacle[]
  readonly field: Field
  readonly edgeDist: (x: number, z: number) => number
  readonly sites: readonly MldSite[]
  readonly points: readonly { readonly id: string; readonly p: XZ; readonly exit: boolean }[]
  readonly taken: MazeZone[]
  readonly planned: Set<string>
}

/** 惊声尖叫摆臂低位扫掠半宽（m，沿摆动方向；rides/dream.scream/layout.ts RIG_CLEAR_M = 此值 + 1 m 让距）。 */
export const SCREAM_SWEEP_HW_M = 11.5
/**
 * 运动包络保留区：迷宫本体 / 牌坊不进，引道可穿过去接站台里的上客闸（围合要把整块包络圈进站台区）。
 * 迷宫先于 flow 规划，这里只登记包络会被迷宫挤占的项目（enclosure.test「已开 flow 的项目…围死」兜底）：
 * - 惊声尖叫：flow.ts 包络只罩架脚（hw 9），座环 5 m 以下的扫掠半径约 11.5 m；
 * - 高空飞翔：flow.ts 包络（甩出座舱扫掠圈）北沿紧贴林丘坡脚，迷宫贴着坡脚排时会伸进来。
 */
export const MAZE_SWEEPS: readonly MldSite[] = [{ ...screamFlow.stationBox!, hw: SCREAM_SWEEP_HW_M }, flyingFlow.stationBox!]

/** 碰撞体采样点：圆取圆心，盒沿长轴取 5 点（与 inZone 同号：盒局部 x = (cos, −sin)、z = (sin, cos)）。 */
export function obstaclePoints(o: MldObstacle): XZ[] {
  if (o.kind === 'circle') return [[o.x, o.z]]
  const c = Math.cos(o.rot ?? 0)
  const s = Math.sin(o.rot ?? 0)
  const long = o.hd >= o.hw
  const h = long ? o.hd : o.hw
  const out: XZ[] = []
  for (let i = 0; i <= 4; i++) {
    const t = -h + (i * 2 * h) / 4
    out.push(long ? [o.x + s * t, o.z + c * t] : [o.x + c * t, o.z - s * t])
  }
  return out
}

/**
 * 压到迷宫本体 / 进口窄道 / 牌坊栏线的碰撞（zones 前三块 = 栏线外扩 0.15 m；引道可穿台阶 / 站台，不查）：
 * 圆 = 圆盘碰到栏线（圆心进 zone 外扩 r − 0.15），盒 = 长轴采样点进 zone。
 */
export function mazePoolMisses(
  plans: ReadonlyMap<string, MazePlan>,
  obs: readonly MldObstacle[],
): { readonly id: string; readonly label: string; readonly x: number; readonly z: number }[] {
  const out: { id: string; label: string; x: number; z: number }[] = []
  for (const p of plans.values()) {
    for (const o of obs) {
      const pad = o.kind === 'circle' ? Math.max(0, o.r - 0.15) : 0
      if (obstaclePoints(o).some(q => p.zones.slice(0, 3).some(z => inZone(z, q[0], q[1], pad)))) out.push({ id: p.id, label: o.label ?? '', x: o.x, z: o.z })
    }
  }
  return out
}

let LAND_POOL: readonly MldObstacle[] | null = null

/**
 * 片区落笔现画、不在 spec.obstacles 里的结构碰撞（V2-E，纯数据）：魔术城堡岩壁盒、过山车陆上墩（两档同位，见 pierGap）。
 * 运行时由同一批函数落笔，迷宫规划在 planQueueMazes 里预占同一份。装饰（手种树、园路路灯）反过来让迷宫：见 mazeYield。
 */
export function mazeLandPool(): readonly MldObstacle[] {
  LAND_POOL ??= [magicCastleBox(), ...coasterPierObstacles()]
  return LAND_POOL
}

let YIELD_ZONES: readonly MazeZone[] = []

/** core/park.ts：片区落笔前先排好整园迷宫（与单测同一个 planQueueMazes 调用），落笔期间树 / 路灯按它让开；排完传 null。 */
export function setMazeYield(plans: ReadonlyMap<string, MazePlan> | null): void {
  YIELD_ZONES = plans ? [...plans.values()].flatMap(p => p.zones.slice(0, 3)) : []
}

/**
 * 装饰（半径 r：树干 / 灯杆）压到迷宫本体 / 进口窄道 / 牌坊栏线（zones 前三块 = 栏线外扩 0.15 m）再留 0.2 m 内就不落笔。
 * plans 缺省 = setMazeYield 登记的整园迷宫（运行时）；单测直接传 planQueueMazes 结果。
 */
export function mazeYield(x: number, z: number, r: number, plans?: ReadonlyMap<string, MazePlan>): boolean {
  const zones = plans ? [...plans.values()].flatMap(p => p.zones.slice(0, 3)) : YIELD_ZONES
  return zones.some(zn => inZone(zn, x, z, r + 0.2))
}

/** 迷宫规划底池：片区 spec.obstacles 去掉旧排队栏（旧栏由取代它的迷宫接手）。运行时与单测同用这一份。 */
export function mazeSpecPool(specs: readonly { readonly obstacles: readonly MldObstacle[] }[]): MldObstacle[] {
  return specs.flatMap(s => s.obstacles).filter(o => !legacyQueueId(o.label))
}

/**
 * 给全部项目规划迷宫（大档先排，先到先占）。extra = 底池（mazeSpecPool：片区 spec.obstacles）；片区现画的岩壁 / 墩在函数内预占。
 * 先给还没排的项目入口留 4.5 m，自己排不满再缩到 2.2 m 重排一次。
 * 放不下（连 3 道 × 4.9 m 都摆不开）的项目不出现在结果里。
 */
export function planQueueMazes(
  attractions: readonly AttractionSpec[],
  paths: PathQuery,
  extra: readonly MldObstacle[] = [],
  opts: MazeOptions = {},
): Map<string, MazePlan> {
  // 彩车与城堡互动道具在迷宫之后挂载，选址时先给它们留出空间。
  // 运行时片区落笔推进、不在 spec.obstacles 里的纯数据碰撞（惊声尖叫架脚 / 上客台 / 摆动包络、正门步行街摆件、
  // 过山车墩 / 魔术城堡岩壁）这里预占同一份：单测池 = 运行时池（手种树 / 路灯反过来让迷宫，mazeYield）。
  const rig = screamFlow.stationBox!
  extra = [
    ...extra,
    ...mazeLandPool(),
    ...gameClaims().filter(o => o.label.startsWith('claim-parade')),
    ...screamRigObstacles(MLD_SITES.screamSwing.x, MLD_SITES.screamSwing.z, rig.rot ?? 0),
    ...PROMENADE_OBSTACLES,
    { kind: 'circle', x: CASTLE_BOOK[0], z: CASTLE_BOOK[1], r: 0.65, label: 'dream.castle:book' },
    { kind: 'circle', x: 228.87, z: -59.15, r: 0.65, label: 'dream.castle:photo' },
    // 水枪大战场地（extras/watergun）：围栏外 1 m 外沿再让 3 m（watergun.test 落点口径：围合 / 排队离外沿 ≥ 3 m）。
    // V2-E 门外支路通到北草坪后，水世界迷宫不许顺着新路伸到水枪门口。
    { kind: 'box', x: WG_SITE.at[0], z: WG_SITE.at[1], hw: WG_SITE.L + 4, hd: WG_SITE.H + 4, rot: WG_SITE.rot, label: 'claim-watergun' },
  ]
  const out = new Map<string, MazePlan>()
  const list = attractions.filter(a => hasMaze(a) && (!opts.only || opts.only.includes(a.id)))
  list.sort((p, q) => mazeTier(q).lanes - mazeTier(p).lanes || q.capacity - p.capacity || (p.id < q.id ? -1 : 1))
  // 只避项目占地（广场 / 地标类 MLD_SITES 可铺迷宫；建筑另有碰撞体兜底）。
  const used = new Set(attractions.map(a => a.site).filter((k): k is string => !!k))
  const sites = Object.entries(MLD_SITES as Record<string, MldSite>).filter(([k]) => used.has(k)).map(([, s]) => s)
  const points: { id: string; p: XZ; exit: boolean }[] = []
  for (const a of attractions) points.push({ id: a.id, p: a.entrance, exit: false }, { id: a.id, p: a.exit, exit: true })
  STATS = opts.stats ?? null
  PROBE = opts.probe ?? null
  const edgeDist = pathEdgeDist(paths)
  const ctx: Ctx = {
    paths, extra, edgeDist, sites, points, allowRoad: false, routeLimit: CONN_FAR_M,
    field: makeField(list, extra, edgeDist),
    taken: [],
    planned: new Set(),
  }
  for (const a of list) {
    // 先找站台同侧空地，无法布置时才计算旧引道。围合层逐段校验实际路缘净距。
    let plan = edgeDist(...a.entrance) > 0 ? fitMaze(a, ctx) : null
    plan ??= fitMaze(a, { ...ctx, allowRoad: true })
    ctx.planned.add(a.id)
    if (!plan) continue
    out.set(a.id, plan)
    ctx.taken.push(...plan.zones)
  }
  STATS = null
  PROBE = null
  return out
}

function fitMaze(a: AttractionSpec, ctx: Ctx): MazePlan | null {
  let plan = planOne(a, ctx, 4.5, false)
  if (!plan || plan.length < plan.target) {
    tick('retry')
    const p2 = planOne(a, ctx, 2.2, false)
    if (p2 && (!plan || p2.length > plan.length)) plan = p2
  }
  if (!plan || plan.length < plan.target) {
    // 第三轮：引道放宽到 18 m 并可沿可站格绕开占地 / 走桥（前两轮排不满也再试，取更长的）。
    tick('pass3')
    const p3 = planOne(a, ctx, 2.2, true)
    if (p3 && (!plan || p3.length > plan.length)) plan = p3
  }
  if (!ctx.allowRoad && (!plan || plan.length < plan.target)) {
    const folded = planOne(a, { ...ctx, routeLimit: FOLDED_ROUTE_M }, 2.2, true)
    if (folded && (!plan || folded.length > plan.length)) plan = folded
  }
  return plan
}

interface Cand {
  readonly f: Frame
  readonly N: number
  readonly D: number
  readonly mouth: 0 | 1
  readonly cl: number
  readonly len: number
  readonly score: number
  /** 引道中间拐点（不含上客闸 / 队首口）。 */
  readonly via: readonly XZ[]
}

/** 进口：0 = 端口（沿 ±u 出）、1 = 侧口（外侧长边开口，沿 +v 出）。返回局部 (u, v) 的口中心 / 出向 / 横向。 */
function mouthOf(N: number, D: number, mouth: 0 | 1): { m: XZ; out: XZ; lat: XZ } {
  const ue = N % 2 ? D : 0
  const dir = N % 2 ? 1 : -1
  if (mouth === 0) return { m: [ue, (N - 0.5) * P], out: [dir, 0], lat: [0, 1] }
  return { m: [ue - dir * 0.8, N * P], out: [0, 1], lat: [1, 0] }
}

function planOne(a: AttractionSpec, ctx: Ctx, keepOut: number, far: boolean): MazePlan | null {
  const T0 = performance.now()
  const r = planOne_(a, ctx, keepOut, far)
  if (STATS) STATS['ms:' + a.id + ':' + (far ? 'far' : keepOut)] = Math.round(performance.now() - T0)
  return r
}
function planOne_(a: AttractionSpec, ctx: Ctx, keepOut: number, far: boolean): MazePlan | null {
  const { field, edgeDist } = ctx
  const E = a.entrance
  const [ex, ez] = E
  const own = a.site ? (MLD_SITES as Record<string, MldSite>)[a.site] : undefined
  // 主轮迷宫离上客闸 ≤ 9 + 26 m，远轮 ≤ 18 + 26 m：近邻表按轮次取半径。
  const R = far ? GRID_R : GRID_R - 8
  const near = ctx.sites.filter(s => Math.hypot(s.x - ex, s.z - ez) < R + 45)
  const pts = ctx.points.filter(q => Math.hypot(q.p[0] - ex, q.p[1] - ez) < R + 6)
  const zonesNear = ctx.taken.filter(z => Math.hypot(z.x - ex, z.z - ez) < R + 30)
  const sweepsNear = MAZE_SWEEPS.filter(s => Math.hypot(s.x - ex, s.z - ez) < R + 45)
  // 出口与入口重合（< 2 m）时不另设出口闸，也不给出口留空。
  const ownExitR = Math.hypot(a.exit[0] - ex, a.exit[1] - ez) < 2 ? 0 : 1.8
  const ix0 = Math.floor((ex - GRID_R - field.x0) / CELL)
  const iz0 = Math.floor((ez - GRID_R - field.z0) / CELL)
  const mask = new Uint8Array(GRID_N * GRID_N)
  const localAt = (x: number, z: number, loose = false): boolean => {
    for (const q of pts) {
      const r = q.id === a.id ? (q.exit ? ownExitR : 0) : q.exit || ctx.planned.has(q.id) ? 2.2 : keepOut
      if (r && Math.hypot(q.p[0] - x, q.p[1] - z) < r) return false
    }
    for (const s of near) if (inSite(s, x, z, loose ? 0.4 : (s === own ? 0.6 : 0.9) + 0.35)) return false
    for (const zn of zonesNear) if (inZone(zn, x, z, loose ? 0.4 : 0.6 + 0.35)) return false
    for (const s of sweepsNear) if (inSite(s, x, z, loose ? 0.4 : 0.6 + 0.35)) return false
    return true
  }
  const freeXZ = (x: number, z: number): boolean => {
    const gx = Math.floor((x - field.x0) / CELL)
    const gz = Math.floor((z - field.z0) / CELL)
    const lx = gx - ix0
    const lz = gz - iz0
    if (lx < 0 || lz < 0 || lx >= GRID_N || lz >= GRID_N) return false
    const k = lz * GRID_N + lx
    const m = mask[k]
    if (m) return m === 1
    const ok = field.cell(gx, gz) && localAt(field.x0 + (gx + 0.5) * CELL, field.z0 + (gz + 0.5) * CELL)
    mask[k] = ok ? 1 : 2
    return ok
  }
  const free = (p: XZ): boolean => freeXZ(p[0], p[1])
  PROBE?.(a.id, free)
  /** 牌坊 / 喇叭口宽松判定：可站、离路缘 ≥ 0.4 m、不上桥、避机位 / 占地 / 已排迷宫（迷宫本体仍用 free）。 */
  const amask = new Uint8Array(GRID_N * GRID_N)
  const archFree = (p: XZ): boolean => {
    if (free(p)) return true
    // 按细格记忆（格心判定，与 free 同网格）
    const gx = Math.floor((p[0] - field.x0) / CELL)
    const gz = Math.floor((p[1] - field.z0) / CELL)
    const lx = gx - ix0
    const lz = gz - iz0
    if (lx < 0 || lz < 0 || lx >= GRID_N || lz >= GRID_N) return false
    const k = lz * GRID_N + lx
    if (amask[k]) return amask[k] === 1
    const x = field.x0 + (gx + 0.5) * CELL
    const z = field.z0 + (gz + 0.5) * CELL
    let ok = field.walk(x, z) && edgeDist(x, z) >= ARCH_EDGE_M && reliefMark(x, z) === 0
    if (ok) for (const sh of MLD_SHOTS_ALL) if (Math.hypot(sh.x - x, sh.z - z) < MAZE_SHOT_CLEAR_M) ok = false
    if (ok && deckBlocks(x, z, 0.42)) ok = false
    ok = ok && walkable(x, z, 0.42, ctx.extra) && localAt(x, z, true)
    amask[k] = ok ? 1 : 2
    return ok
  }
  const route = far ? connectorRouter(a, own, ctx, near, zonesNear, ix0, iz0) : null

  // 秋千遮阳棚搭在 ≥ 4 m 的直隔栏上，折返口还需 TURN 的净深。
  const minDepth = a.id === 'china.swing' ? 4 + TURN : D_MIN
  const tier = mazeTier(a)
  const snug = !MAZE_LOOSE.has(a.id)
  const target = mazeTarget(a)
  const tierLen = serpentineLength(tier.lanes, tier.depth)
  const capR = Math.ceil((tier.depth - 0.15) / SU) + 1

  // 朝向：22.5° 一档 + 入口最近园路切向 / 法向 + 自家占地轴向。
  const hit = ctx.paths.nearest(ex, ez, 20)
  const pathAxis = hit ? (() => {
    const t = ctx.paths.pointAt(hit.edge, hit.s)
    return Math.atan2(t.dx, t.dz)
  })() : 0
  const angles: number[] = []
  const addAngle = (t: number) => {
    const n = ((t % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)
    if (!angles.some(q => Math.abs(Math.atan2(Math.sin(q - n), Math.cos(q - n))) < 0.04)) angles.push(n)
  }
  for (let k = 0; k < 4; k++) addAngle(pathAxis + (k * Math.PI) / 2)
  if (own && own.r === undefined) for (let k = 0; k < 4; k++) addAngle((own.rot ?? 0) + (k * Math.PI) / 2)
  for (let i = 0; i < 16; i++) addAngle((i / 16) * Math.PI * 2)

  // 候选（下界分 + 打包参数），分桶按下界从小到大精算。
  let cap = 4096
  let cnt = 0
  let lbA = new Float32Array(cap)
  let pkA = new Int32Array(cap)
  let dA = new Float32Array(cap)
  const push = (lb: number, pk: number, D: number) => {
    if (cnt === cap) {
      cap *= 2
      const l2 = new Float32Array(cap)
      l2.set(lbA)
      lbA = l2
      const p2 = new Int32Array(cap)
      p2.set(pkA)
      pkA = p2
      const d2 = new Float32Array(cap)
      d2.set(dA)
      dA = d2
    }
    lbA[cnt] = lb
    pkA[cnt] = pk
    dA[cnt] = D
    cnt++
  }
  const connMax = far ? ctx.routeLimit : CONN_MAX_M
  const iMax = Math.ceil(connMax / SU)
  const jMax = Math.ceil(connMax / SV)
  const run = new Int16Array(LAT_W * LAT_H)
  const dcap = new Float64Array(2 * tier.lanes + 1)
  for (let ai = 0; ai < angles.length; ai++) {
    const th = angles[ai]
    const ux = Math.sin(th)
    const uz = Math.cos(th)
    const vx = uz
    const vz = -ux
    run.fill(-1)
    /** 第 J 行自 i 起沿 +u 连续空地格数（封顶 capR）；向前走到堵点 / 已知格为止，只记确定值。 */
    const runAt = (i: number, J: number): number => {
      const base = (J + NJ) * LAT_W + NI
      if (run[base + i] >= 0) return run[base + i]
      const v = J * SV
      let t = i
      let tail = -1
      while (t - i < capR) {
        const known = run[base + t]
        if (known >= 0) {
          tail = known
          break
        }
        const u = t * SU
        if (!freeXZ(ex + ux * u + vx * v, ez + uz * u + vz * v)) {
          run[base + t] = 0
          tail = 0
          break
        }
        t++
      }
      if (tail < 0) run[base + i] = capR
      else for (let q = t - 1, val = tail; q >= i; q--) run[base + q] = val = Math.min(capR, val + 1)
      return run[base + i]
    }
    const tilt = Math.abs(Math.sin(2 * (th - pathAxis)))
    for (const s of [1, -1] as const) {
      for (let J0 = -jMax; J0 <= jMax; J0++) {
        for (let i0 = -iMax; i0 <= iMax; i0 += 2) {
          let conn = Math.hypot(i0 * SU, (J0 + s) * SV)
          if (conn > connMax) continue
          if (route) {
            // 队首口 H0 = 原点 + v·P/2（v = s·(vx, vz)）
            const hx = ex + ux * i0 * SU + vx * (J0 + s) * SV
            const hz = ez + uz * i0 * SU + vz * (J0 + s) * SV
            // 8 邻格路长比直线最多长约 8%：可达 = 格路 ≤ 上限 + 1 m，下界按 /1.08 折回。
            const rd = route.reach(hx, hz)
            if (!(rd <= connMax + 1)) {
              tick('rows:reach')
              continue
            }
            conn = Math.max(conn, rd / 1.08)
          }
          let prefix = Infinity
          let maxN = 0
          for (let r = 0; r <= 2 * tier.lanes; r++) {
            const n = runAt(i0, J0 + s * r)
            prefix = Math.min(prefix, n ? (n - 1) * SU + 0.15 : -1)
            dcap[r] = prefix
            if (prefix < minDepth) break
            if (r % 2 === 0 && r >= 2 * MAZE_MIN_LANES) maxN = r / 2
          }
          if (maxN < MAZE_MIN_LANES) {
            tick('rows')
            continue
          }
          const ox = ex + ux * i0 * SU + vx * J0 * SV
          const oz = ez + uz * i0 * SU + vz * J0 * SV
          for (let N = MAZE_MIN_LANES; N <= maxN; N++) {
            const D = Math.min(dcap[2 * N], tier.depth)
            const body = serpentineLength(N, D)
            for (const mouth of [0, 1] as const) {
              const mo = mouthOf(N, D, mouth)
              const mx = ox + ux * mo.m[0] + s * vx * mo.m[1]
              const mz = oz + uz * mo.m[0] + s * vz * mo.m[1]
              // 牌坊旁是城堡互动立体书；保留伸手能到的路肩。
              if (a.id === 'dream.castle' && Math.hypot(mx - CASTLE_BOOK[0], mz - CASTLE_BOOK[1]) > CL_MAX + 3) continue
              const em = edgeDist(mx, mz)
              if (em > ARCH_PATH_MAX_M + CL_MAX + 0.6) {
                tick('far')
                continue
              }
              const lenUb = body + CL_MAX + conn
              const lb = lenUb >= target
                ? -(Math.min(lenUb, tierLen) / tierLen) * 100 + conn * 3 + 1.5 * Math.max(0, em - CL_MAX - 0.6) + 0.54 + tilt * 3 + mouth * 0.3
                : 1000 - lenUb
              push(lb, (ai << 22) | ((s > 0 ? 1 : 0) << 21) | ((i0 + 64) << 14) | ((J0 + 64) << 7) | (N << 1) | mouth, D)
            }
            if (snug && body >= target + 3) break
          }
        }
      }
    }
  }
  tick('cands:' + cnt)
  if (!cnt) return null

  // 分桶（0.25 分一桶）按下界升序精算；下界 ≥ 当前最好即停。
  let lo = Infinity
  let hi = -Infinity
  for (let k = 0; k < cnt; k++) {
    lo = Math.min(lo, lbA[k])
    hi = Math.max(hi, lbA[k])
  }
  const NB = Math.min(20000, Math.ceil((hi - lo) * 4) + 1)
  const scale = (NB - 1) / Math.max(1e-6, hi - lo)
  const head = new Int32Array(NB).fill(-1)
  const next = new Int32Array(cnt)
  for (let k = cnt - 1; k >= 0; k--) {
    const b = Math.floor((lbA[k] - lo) * scale)
    next[k] = head[b]
    head[b] = k
  }
  let best: Cand | null = null
  let evals = 0
  for (let b = 0; b < NB && evals < EVAL_MAX; b++) {
    if (best && lo + b / scale >= best.score) break
    for (let k = head[b]; k >= 0 && evals < EVAL_MAX; k = next[k]) {
      if (best && lbA[k] >= best.score) continue
      evals++
      const pk = pkA[k]
      const th = angles[pk >>> 22]
      const s = (pk >> 21) & 1 ? 1 : -1
      const i0 = ((pk >> 14) & 127) - 64
      const J0 = ((pk >> 7) & 127) - 64
      const N = (pk >> 1) & 63
      const mouth = (pk & 1) as 0 | 1
      const D = dA[k]
      const ux = Math.sin(th)
      const uz = Math.cos(th)
      const f: Frame = {
        ox: ex + ux * i0 * SU + uz * J0 * SV,
        oz: ez + uz * i0 * SU - ux * J0 * SV,
        ux, uz, vx: s * uz, vz: -s * ux,
      }
      const conn = connectorOk(a, f, N, D, own, ctx, near, zonesNear) ?? route?.conn(f, N, D) ?? null
      if (!conn) {
        tick('conn')
        continue
      }
      const arch = archFit(f, N, D, mouth, archFree, ctx, E, conn.via, a.id)
      if (!arch) {
        tick('arch')
        continue
      }
      if (!levelOk(f, N, D, mouth, arch.cl)) {
        tick('level')
        continue
      }
      const len = serpentineLength(N, D) + arch.cl + conn.len
      const tilt = Math.abs(Math.sin(2 * (th - pathAxis)))
      const score = len >= target
        ? -(Math.min(len, tierLen) / tierLen) * 100 + conn.len * 3 + conn.onPath * 5 + arch.d * 1.5 + arch.cl * 0.6 + tilt * 3 + mouth * 0.3
        : 1000 - len
      if (!best || score < best.score) best = { f, N, D, mouth, cl: arch.cl, len, score, via: conn.via }
    }
  }
  tick('evals:' + evals)
  if (!best) return null
  return buildPlan(a, best, target, free, own, ctx)
}

/** 引道 E → 队首口：可站（园路可过）、不穿自家占地深处 / 别家占地 / 已排迷宫 / 本迷宫。 */
function connectorOk(
  a: AttractionSpec,
  f: Frame,
  N: number,
  D: number,
  own: MldSite | undefined,
  ctx: Ctx,
  near: readonly MldSite[],
  zonesNear: readonly MazeZone[],
): Conn | null {
  const E = a.entrance
  const H = W(f, 0, P / 2)
  const L = Math.hypot(H[0] - E[0], H[1] - E[1])
  const n = Math.max(1, Math.ceil(L / 0.4))
  let onPath = 0
  for (let i = 1; i <= n; i++) {
    const t = i / n
    const x = E[0] + (H[0] - E[0]) * t
    const z = E[1] + (H[1] - E[1]) * t
    if (!ctx.field.walk(x, z)) return null
    if (t * L > 0.8 && nearReliefWall(x, z)) return null
    if (own && t * L > 0.8 && inSite(own, x, z, -0.2)) return null
    for (const s of near) if (s !== own && inSite(s, x, z, 0)) return null
    for (const zn of zonesNear) if (inZone(zn, x, z, 0.3)) return null
    if (inBody(f, N, D, x, z, ROUTE_BODY_PAD_M)) return null
    const edge = ctx.edgeDist(x, z)
    if (!ctx.allowRoad && edge < CONNECTOR_EDGE_M) return null
    if (edge < 0) onPath += L / n
  }
  return { len: L, onPath, via: [] }
}

interface Conn {
  readonly len: number
  readonly onPath: number
  readonly via: readonly XZ[]
}

/** 点在迷宫本体内（引道不得穿过）；pad > 0 时外扩（队首口 H0 周围 0.9 m 除外），引道不贴栏走。 */
function inBody(f: Frame, N: number, D: number, x: number, z: number, pad = 0): boolean {
  const du = (x - f.ox) * f.ux + (z - f.oz) * f.uz
  const dv = (x - f.ox) * f.vx + (z - f.oz) * f.vz
  if (pad > 0 && Math.hypot(du, dv - P / 2) < 0.9) return false
  return du > (pad > 0 ? -pad : 0.25) && du < D + 0.2 + pad && dv > -0.2 - pad && dv < N * P + 0.2 + pad
}

/** 引道离本迷宫外栏的净距（m）。 */
const ROUTE_BODY_PAD_M = 0.45

/**
 * 远引道：从上客闸沿可站格（园路 / 桥面可走）做一次 8 邻 Dijkstra，候选只需回溯 + 拉直。
 * 可走格不进别家占地 / 已排迷宫，自家占地只许在上客闸 0.8 m 内。
 */
function connectorRouter(
  a: AttractionSpec,
  own: MldSite | undefined,
  ctx: Ctx,
  near: readonly MldSite[],
  zonesNear: readonly MazeZone[],
  ix0: number,
  iz0: number,
): { readonly conn: (f: Frame, N: number, D: number) => Conn | null; readonly reach: (x: number, z: number) => number } {
  const E = a.entrance
  const { field } = ctx
  const cx = (lx: number) => field.x0 + (ix0 + lx + 0.5) * CELL
  const cz = (lz: number) => field.z0 + (iz0 + lz + 0.5) * CELL
  const pass = (x: number, z: number): boolean => {
    if (!ctx.allowRoad && ctx.edgeDist(x, z) < CONNECTOR_EDGE_M) return false
    if (!field.walk(x, z)) return false
    if (Math.hypot(x - E[0], z - E[1]) > 0.8 && nearReliefWall(x, z)) return false
    if (own && Math.hypot(x - E[0], z - E[1]) > 0.8 && inSite(own, x, z, -0.2)) return false
    for (const s of near) if (s !== own && inSite(s, x, z, 0)) return false
    for (const zn of zonesNear) if (inZone(zn, x, z, 0.3)) return false
    return true
  }
  const passM = new Uint8Array(GRID_N * GRID_N)
  const passK = (k: number): boolean => {
    let m = passM[k]
    if (!m) passM[k] = m = pass(cx(k % GRID_N), cz(Math.floor(k / GRID_N))) ? 1 : 2
    return m === 1
  }
  const s0 = Math.floor((E[1] - field.z0) / CELL - iz0) * GRID_N + Math.floor((E[0] - field.x0) / CELL - ix0)
  // 二叉堆（键 = 距离）
  const hk: number[] = []
  const hd: number[] = []
  const pushH = (k: number, d: number) => {
    let i = hk.length
    hk.push(k)
    hd.push(d)
    while (i > 0) {
      const p = (i - 1) >> 1
      if (hd[p] <= d) break
      hk[i] = hk[p]
      hd[i] = hd[p]
      i = p
    }
    hk[i] = k
    hd[i] = d
  }
  const popH = (): number => {
    const top = hk[0]
    const lk = hk.pop()!
    const ld = hd.pop()!
    if (hk.length) {
      let i = 0
      for (;;) {
        let c = 2 * i + 1
        if (c >= hk.length) break
        if (c + 1 < hk.length && hd[c + 1] < hd[c]) c++
        if (hd[c] >= ld) break
        hk[i] = hk[c]
        hd[i] = hd[c]
        i = c
      }
      hk[i] = lk
      hd[i] = ld
    }
    return top
  }
  const lim = ctx.routeLimit + 1
  const STEPS = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]] as const
  /** 8 邻 Dijkstra（block = 额外禁走格，用于绕开本迷宫）。 */
  const flood = (dist: Float64Array, prev: Int32Array, block?: (k: number) => boolean): void => {
    dist.fill(Infinity)
    prev.fill(-1)
    hk.length = 0
    hd.length = 0
    dist[s0] = 0
    pushH(s0, 0)
    while (hk.length) {
      const d0 = hd[0]
      const k = popH()
      if (d0 > dist[k]) continue
      const lx = k % GRID_N
      const lz = Math.floor(k / GRID_N)
      for (const [dx, dz, w] of STEPS) {
        const nx = lx + dx
        const nz = lz + dz
        if (nx < 0 || nz < 0 || nx >= GRID_N || nz >= GRID_N) continue
        const nk = nz * GRID_N + nx
        const nd = d0 + w * CELL
        if (nd >= dist[nk] || nd > lim || !passK(nk) || block?.(nk)) continue
        dist[nk] = nd
        prev[nk] = k
        pushH(nk, nd)
      }
    }
  }
  const dist = new Float64Array(GRID_N * GRID_N)
  const prev = new Int32Array(GRID_N * GRID_N)
  flood(dist, prev)
  /** 绕本迷宫重算的次数上限（每格 Dijkstra ~1 ms）。 */
  let reroutes = 12
  let altDist: Float64Array | null = null
  let altPrev: Int32Array | null = null
  const clear = (p: XZ, q: XZ, f: Frame, N: number, D: number): boolean => {
    const L = Math.hypot(q[0] - p[0], q[1] - p[1])
    const n = Math.max(1, Math.ceil(L / 0.35))
    for (let i = 1; i < n; i++) {
      const x = p[0] + ((q[0] - p[0]) * i) / n
      const z = p[1] + ((q[1] - p[1]) * i) / n
      if (Math.hypot(x - E[0], z - E[1]) > 0.8 && !pass(x, z)) return false
      if (inBody(f, N, D, x, z, ROUTE_BODY_PAD_M)) return false
    }
    return !inBody(f, N, D, q[0], q[1], ROUTE_BODY_PAD_M)
  }
  const bodyHit = (p: XZ, q: XZ, f: Frame, N: number, D: number): boolean => {
    for (let i = 1; i <= 4; i++) if (inBody(f, N, D, p[0] + ((q[0] - p[0]) * i) / 4, p[1] + ((q[1] - p[1]) * i) / 4, ROUTE_BODY_PAD_M)) return true
    return false
  }
  const cellOf = (x: number, z: number): number => {
    const lx = Math.floor((x - field.x0) / CELL) - ix0
    const lz = Math.floor((z - field.z0) / CELL) - iz0
    return lx < 0 || lz < 0 || lx >= GRID_N || lz >= GRID_N ? -1 : lz * GRID_N + lx
  }
  const reach = (x: number, z: number): number => {
    const k = cellOf(x, z)
    return k < 0 ? Infinity : dist[k]
  }
  /** 回溯格心（上客闸 → 队首口），首尾换成真点，再拉直；穿本迷宫返回 null。 */
  const trace = (dd: Float64Array, pp: Int32Array, f: Frame, N: number, D: number, H: XZ, hk0: number): XZ[] | null => {
    if (!(dd[hk0] <= lim)) return null
    const cells: XZ[] = []
    for (let k = hk0; k >= 0 && k !== s0; k = pp[k]) cells.push([cx(k % GRID_N), cz(Math.floor(k / GRID_N))])
    cells.reverse()
    const raw: XZ[] = [E, ...cells.slice(0, -1), H]
    const pts: XZ[] = [E]
    let i = 0
    while (i < raw.length - 1) {
      let j = raw.length - 1
      while (j > i + 1 && !clear(raw[i], raw[j], f, N, D)) j--
      if (j === i + 1 && bodyHit(raw[i], raw[j], f, N, D)) return null
      pts.push(raw[j])
      i = j
    }
    return pts
  }
  const conn = (f: Frame, N: number, D: number): Conn | null => {
    const H = W(f, 0, P / 2)
    const hk0 = cellOf(H[0], H[1])
    if (hk0 < 0 || !(dist[hk0] <= lim)) {
      tick('route:far')
      return null
    }
    let pts = trace(dist, prev, f, N, D, H, hk0)
    if (!pts && reroutes > 0) {
      // 最短路穿过本迷宫：把本迷宫（外扩 0.45 m）挡上重算一次
      reroutes--
      tick('route:reroute')
      altDist ??= new Float64Array(GRID_N * GRID_N)
      altPrev ??= new Int32Array(GRID_N * GRID_N)
      flood(altDist, altPrev, k => inBody(f, N, D, cx(k % GRID_N), cz(Math.floor(k / GRID_N)), ROUTE_BODY_PAD_M))
      pts = trace(altDist, altPrev, f, N, D, H, hk0)
    }
    if (!pts) {
      tick('route:body')
      return null
    }
    let len = 0
    let onPath = 0
    for (let k = 1; k < pts.length; k++) {
      const L = Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1])
      len += L
      const mx = (pts[k][0] + pts[k - 1][0]) / 2
      const mz = (pts[k][1] + pts[k - 1][1]) / 2
      if (ctx.edgeDist(mx, mz) < 0) onPath += L
    }
    if (len > ctx.routeLimit + 1.5) {
      tick('route:len')
      return null
    }
    return { len, onPath, via: pts.slice(1, -1) }
  }
  return { conn, reach }
}

/** 进口窄道 + 牌坊：返回窄道长 cl（口中心到牌坊中线）与牌坊外沿离路缘距离 d。 */
function archFit(
  f: Frame,
  N: number,
  D: number,
  mouth: 0 | 1,
  free: (p: XZ) => boolean,
  ctx: Ctx,
  E: XZ,
  via: readonly XZ[],
  id: string,
): { cl: number; d: number } | null {
  const { m, out, lat } = mouthOf(N, D, mouth)
  const at = (s: number, l: number): XZ => W(f, m[0] + out[0] * s + lat[0] * l, m[1] + out[1] * s + lat[1] * l)
  const half = ARCH_CLEAR_M / 2 + ARCH_PILLAR_M
  const H = W(f, 0, P / 2)
  let best: { cl: number; d: number } | null = null
  for (const cl of CLS) {
    const arch = at(cl, 0)
    if (id === 'dream.castle' && Math.hypot(arch[0] - CASTLE_BOOK[0], arch[1] - CASTLE_BOOK[1]) >= 3) continue
    let ok = true
    // 窄道（两侧栏线 + 中线）
    for (let s = 0.3; s <= cl + 0.01 && ok; s += 0.45) {
      for (const l of [-P / 2, 0, P / 2]) if (!free(at(s, l))) ok = false
    }
    // 牌坊 + 喇叭口：前后 ±0.45 m、横向 ±(半跨 + 柱)
    for (const du of [-0.9, -0.45, 0, 0.45]) {
      for (let dv = -half; dv <= half + 0.01 && ok; dv += 0.45) if (!free(at(cl + du, dv))) ok = false
    }
    if (!ok) {
      tick('arch:zone')
      continue
    }
    // 牌坊外沿到园路路缘 ≤ 3 m，且门前一路可站（园路本身可站）。
    const front = at(cl + 0.6, 0)
    const d = ctx.edgeDist(front[0], front[1])
    if (d > ARCH_PATH_MAX_M) {
      tick('arch:far')
      continue
    }
    let reach = true
    for (let s = 0.6; s <= 0.6 + Math.max(0, d) + 0.5 && reach; s += 0.4) {
      const p = at(cl + s, 0)
      if (!ctx.field.walk(p[0], p[1])) reach = false
    }
    if (!reach) {
      tick('arch:reach')
      continue
    }
    // 牌坊不贴引道
    let clash = false
    for (let dv = -half; dv <= half + 0.01 && !clash; dv += 0.45) {
      for (const du of [-0.45, 0.45]) if (polyDist(at(cl + du, dv), [E, ...via, H]) < 1.0) clash = true
    }
    if (clash) {
      tick('arch:clash')
      continue
    }
    if (!best || d + 0.3 * cl < best.d + 0.3 * best.cl) best = { cl, d: Math.max(0, d) }
  }
  return best
}

function buildPlan(
  a: AttractionSpec,
  c: Cand,
  target: number,
  free: (p: XZ) => boolean,
  own: MldSite | undefined,
  ctx: Ctx,
): MazePlan {
  const { f, N, D, cl, mouth, via } = c
  const E = a.entrance
  const ue = N % 2 ? D : 0
  const mo = mouthOf(N, D, mouth)
  const lane = (k: number) => (k + 0.5) * P
  const LP = (uv: XZ): XZ => W(f, uv[0], uv[1])
  const uA = mo.m[0] + mo.out[0] * cl
  const vA = mo.m[1] + mo.out[1] * cl
  // 折线：E → H0 → 第 0 道 → … → 第 N-1 道 → 进口 → 牌坊 A（每道进口端 = 折返端）。
  const turnU = (end: number) => (end === 0 ? HALF_TURN : D - HALF_TURN)
  /** 第 k 道（队首方向）出口端：k 偶数在 u = 0 端，奇数在 u = D 端。 */
  const exitEnd = (k: number) => (k % 2 ? D : 0)
  const entryEnd = (k: number) => (k % 2 ? 0 : D)
  const H0 = W(f, 0, lane(0))
  const serp = (m: number, bypass: boolean): XZ[] => {
    const q: XZ[] = [E, ...via, H0]
    for (let k = 0; k <= m; k++) {
      if (k > 0) q.push(W(f, turnU(exitEnd(k)), lane(k)))
      q.push(W(f, turnU(entryEnd(k)), lane(k)))
    }
    if (bypass && m < N - 1) q.push(W(f, turnU(ue), lane(N - 1)))
    q.push(LP(mo.m))
    q.push(W(f, uA, vA))
    return q
  }
  const full = serp(N - 1, false)
  const fullLength = polyLength(full)
  // 用得上的道数：最小 m（与 N-1 同奇偶，进口端相同）使折线 ≥ 满额 + 3 m。
  let m = N - 1
  for (let k = (N - 1) % 2; k < N - 1; k += 2) {
    if (k < MAZE_MIN_LANES - 1) continue
    if (polyLength(serp(k, true)) >= target + 3) {
      m = k
      break
    }
  }
  const queue = m < N - 1 ? serp(m, true) : full
  // 栏段
  const rails: MazeRail[] = []
  const gates: MazeRail[] = []
  const seg = (u0: number, v0: number, u1: number, v1: number, kind: MazeRailKind) => {
    if (Math.hypot(u1 - u0, v1 - v0) < 0.05) return
    rails.push({ a: W(f, u0, v0), b: W(f, u1, v1), kind })
  }
  seg(0, 0, D, 0, 'edge')
  if (mouth === 1) {
    // 侧口：外侧长边在口两侧断开
    const lo = Math.min(mo.m[0] - P / 2, mo.m[0] + P / 2)
    const hi = Math.max(mo.m[0] - P / 2, mo.m[0] + P / 2)
    seg(0, N * P, lo, N * P, 'edge')
    seg(hi, N * P, D, N * P, 'edge')
  } else seg(0, N * P, D, N * P, 'edge')
  for (let j = 1; j < N; j++) {
    // 隔栏 j（道 j-1 与 j 之间）：奇数折返口在 u = D 端，偶数在 u = 0 端。
    let u0 = j % 2 ? 0 : TURN
    let u1 = j % 2 ? D - TURN : D
    const cut = j > m && m < N - 1
    if (cut && (ue === D ? u1 > D - TURN : u0 < TURN)) {
      // 截断活门铰在端盖上、贴端盖收着；端口进口在最后一道：那扇朝里收，不整片横挡进口（2b5b 穿模）。
      const ug = ue === D ? D - 0.12 : 0.12
      gates.push({ a: W(f, ug, j * P), b: W(f, ug, j * P + (mouth === 0 && j === N - 1 ? -1.1 : 1.1)), kind: 'cap' })
      if (ue === D) u1 = D - TURN
      else u0 = TURN
    }
    seg(u0, j * P, u1, j * P, 'divider')
  }
  // 端盖：u = 0 端留队首口（第 0 道）；端口进口（第 N-1 道）在 ue 端。
  const endMouth = mouth === 0
  seg(0, P, 0, endMouth && ue === 0 ? (N - 1) * P : N * P, 'cap')
  seg(D, 0, D, endMouth && ue === D ? (N - 1) * P : N * P, 'cap')
  // 进口窄道 + 喇叭口（最后 0.9 m 张开到牌坊柱内侧）
  const flare = Math.min(0.9, cl)
  const straight = cl - flare
  const at = (s: number, l: number): [number, number] => [mo.m[0] + mo.out[0] * s + mo.lat[0] * l, mo.m[1] + mo.out[1] * s + mo.lat[1] * l]
  for (const e of [-1, 1]) {
    const p0 = at(0, (e * P) / 2)
    const p1 = at(straight, (e * P) / 2)
    const p2 = at(cl, (e * ARCH_CLEAR_M) / 2)
    if (straight > 0.05) seg(p0[0], p0[1], p1[0], p1[1], 'chute')
    seg(p1[0], p1[1], p2[0], p2[1], 'wing')
  }

  // 位姿
  const outW: XZ = [f.ux * mo.out[0] + f.vx * mo.out[1], f.uz * mo.out[0] + f.vz * mo.out[1]]
  const A = W(f, uA, vA)
  const arch: MazePose = { x: A[0], z: A[1], yaw: Math.atan2(outW[0], outW[1]) }
  // 测高尺：迎客看去右手边柱内前缘（局部 +x、+z 0.45）。局部 +x = (cos yaw, -sin yaw)。
  const cx = Math.cos(arch.yaw)
  const sx = -Math.sin(arch.yaw)
  const gauge: MazePose = {
    x: A[0] + cx * 1.25 + outW[0] * 0.45,
    z: A[1] + sx * 1.25 + outW[1] * 0.45,
    yaw: arch.yaw,
  }
  const zones = [...mazeZones(f, N, D, mo, cl), ...connZones([E, ...via, H0])]
  const booth = boothFit(a, queue.slice(0, via.length + 2), zones, free, ctx.extra)
  const exitGate = exitFit(a, own)
  return {
    id: a.id,
    land: a.land,
    name: a.name,
    thrill: a.thrill,
    lanes: N,
    activeLanes: m + 1,
    frame: { o: [f.ox, f.oz], u: [f.ux, f.uz], v: [f.vx, f.vz], depth: D, width: N * P },
    queue,
    length: polyLength(queue),
    fullLength,
    target,
    rails,
    gates,
    zones,
    arch,
    gauge,
    booth,
    exitGate,
  }
}

function mazeZones(f: Frame, N: number, D: number, mo: { m: XZ; out: XZ; lat: XZ }, cl: number): MazeZone[] {
  const rot = Math.atan2(f.ux, f.uz)
  // 盒局部 z = u 向、x = v 向；中心按 W() 算即可。
  const box = (u0: number, u1: number, v0: number, v1: number): MazeZone => {
    const c = W(f, (u0 + u1) / 2, (v0 + v1) / 2)
    return { x: c[0], z: c[1], hw: Math.abs(v1 - v0) / 2, hd: Math.abs(u1 - u0) / 2, rot }
  }
  /** 沿出向 s0..s1、横向 ±l 的局部盒。 */
  const along = (s0: number, s1: number, l: number): MazeZone => {
    const us = [mo.m[0] + mo.out[0] * s0 - mo.lat[0] * l, mo.m[0] + mo.out[0] * s1 + mo.lat[0] * l]
    const vs = [mo.m[1] + mo.out[1] * s0 - mo.lat[1] * l, mo.m[1] + mo.out[1] * s1 + mo.lat[1] * l]
    return box(Math.min(us[0], us[1]), Math.max(us[0], us[1]), Math.min(vs[0], vs[1]), Math.max(vs[0], vs[1]))
  }
  const half = ARCH_CLEAR_M / 2 + ARCH_PILLAR_M
  return [box(-0.15, D + 0.15, -0.15, N * P + 0.15), along(0, cl, P / 2 + 0.1), along(cl - 0.55, cl + 0.55, half)]
}

/** 引道禁入带（上客闸 1.2 m 外起，到队首口前 0.3 m 止）。 */
function connZones(conn: readonly XZ[]): MazeZone[] {
  const out: MazeZone[] = []
  const total = polyLength(conn)
  let s = 0
  for (let i = 1; i < conn.length; i++) {
    const a = conn[i - 1]
    const b = conn[i]
    const L = Math.hypot(b[0] - a[0], b[1] - a[1])
    const t0 = Math.max(s, CONN_ZONE_SKIP_M) - s
    const t1 = Math.min(s + L, total - 0.3) - s
    s += L
    if (t1 - t0 < 0.3) continue
    const dx = (b[0] - a[0]) / L
    const dz = (b[1] - a[1]) / L
    const tm = (t0 + t1) / 2
    out.push({ x: a[0] + dx * tm, z: a[1] + dz * tm, hw: CONN_ZONE_HW, hd: (t1 - t0) / 2, rot: Math.atan2(dx, dz) })
  }
  return out
}

/** 操作亭：上客闸旁 1.6 × 1.6 m 空地，窗朝上客闸；放不下返回 null。conn = 引道折线（上客闸 → 队首口）。 */
function boothFit(
  a: AttractionSpec,
  conn: readonly XZ[],
  zones: readonly MazeZone[],
  free: (p: XZ) => boolean,
  extra: readonly MldObstacle[],
): MazePose | null {
  const E = a.entrance
  let best: { p: XZ; s: number } | null = null
  for (const r of [2.0, 2.6, 3.3, 4.1]) {
    for (let i = 0; i < 16; i++) {
      const t = (i / 16) * Math.PI * 2
      const p: XZ = [E[0] + Math.sin(t) * r, E[1] + Math.cos(t) * r]
      let ok = true
      for (const [du, dv] of [[0, 0], [0.8, 0.8], [-0.8, 0.8], [0.8, -0.8], [-0.8, -0.8]] as const) {
        const q: XZ = [p[0] + du, p[1] + dv]
        if (!free(q) || !walkable(q[0], q[1], 0.2, extra)) ok = false
      }
      if (!ok) continue
      if (zones.some(z => inZone(z, p[0], p[1], 1.25))) continue
      if (polyDist(p, conn) < 1.6) continue
      // 靠近上客闸与引道第一拐点
      const H = conn[1]
      const s = r + 0.4 * Math.hypot(p[0] - H[0], p[1] - H[1])
      if (!best || s < best.s) best = { p, s }
    }
  }
  if (!best) return null
  return { x: best.p[0], z: best.p[1], yaw: Math.atan2(E[0] - best.p[0], E[1] - best.p[1]) }
}

/** 出口闸：在 a.exit，朝外（离开占地中心方向）；出口与入口重合（< 2 m）时不另设。 */
function exitFit(a: AttractionSpec, own: MldSite | undefined): MazePose | null {
  const [xx, xz] = a.exit
  if (Math.hypot(xx - a.entrance[0], xz - a.entrance[1]) < 2) return null
  const cx = own ? own.x : a.entrance[0]
  const cz = own ? own.z : a.entrance[1]
  let dx = xx - cx
  let dz = xz - cz
  const L = Math.hypot(dx, dz)
  if (L < 1e-3) {
    dx = 0
    dz = 1
  }
  return { x: xx, z: xz, yaw: Math.atan2(dx, dz) }
}

// ── 碰撞 ────────────────────────────────────────────────────────────────

/** 栏段薄墙（0.12 m 厚）+ 牌坊柱 + 操作亭 + 测高尺 + 出口闸机箱。 */
export function mazeObstacles(plan: MazePlan): MldObstacle[] {
  const label = `queue:${plan.id}`
  const out: MldObstacle[] = plan.rails.map(r => wallBox(r.a, r.b, 0.06, label))
  const A = plan.arch
  const cx = Math.cos(A.yaw)
  const sx = -Math.sin(A.yaw)
  const off = ARCH_CLEAR_M / 2 + ARCH_PILLAR_M / 2
  for (const e of [-1, 1]) {
    const b: MldBoxObstacle = {
      kind: 'box', x: A.x + cx * off * e, z: A.z + sx * off * e,
      hw: ARCH_PILLAR_M / 2, hd: ARCH_PILLAR_M / 2, rot: A.yaw, label,
    }
    out.push(b)
  }
  const g: MldCircleObstacle = { kind: 'circle', x: plan.gauge.x, z: plan.gauge.z, r: 0.2, label }
  out.push(g)
  if (plan.booth) out.push({ kind: 'box', x: plan.booth.x, z: plan.booth.z, hw: 0.8, hd: 0.8, rot: plan.booth.yaw, label })
  if (plan.exitGate) {
    const X = plan.exitGate
    const c = Math.cos(X.yaw)
    const s = -Math.sin(X.yaw)
    // 机箱在出口点左侧 0.75 m，对侧 +0.78 m 设不锈钢限位护柱，合围成完整单人单向出站通道。
    out.push({ kind: 'box', x: X.x - c * 0.75, z: X.z - s * 0.75, hw: 0.19, hd: 0.65, rot: X.yaw, label })
    out.push({ kind: 'circle', x: X.x + c * 0.78, z: X.z + s * 0.78, r: 0.13, label })
  }
  return out
}

/** 换上迷宫队列的项目卡（spec 文件不动，只在运行时替换 queue）。 */
export function withMazeQueues<T extends { readonly attractions: readonly AttractionSpec[] }>(
  specs: readonly T[],
  plans: ReadonlyMap<string, MazePlan>,
): T[] {
  return specs.map(s => ({
    ...s,
    attractions: s.attractions.map(a => {
      const m = plans.get(a.id)
      return m ? { ...a, queue: m.queue } : a
    }),
  }))
}
