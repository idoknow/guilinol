/**
 * 高空飞翔陈设布局与彩蛋相位（纯函数，单测可直接调；绘制在 index.ts）。
 * 落点全由碰撞表（迷宫栏 `queue:dream.flying`）/ 园路 / 水面现算，迷宫规划变了跟着走。
 */
import type { MldObstacle } from '../../../contract.ts'
import { insideObstacle, isWater } from '../../../collision.ts'
import flow from './flow.ts'

export type XZ = readonly [number, number]

export const RIDE_ID = 'dream.flying'
export const MOD_LABEL = `mod:${RIDE_ID}`
const QLABEL = `queue:${RIDE_ID}`
/** 塔位（MLD_SITES.flyingTower 压缩后）。 */
export const TOWER_C: XZ = [115.4, -45]
/** 出口通道（围合规划实测）：下客点 → 出口闸外支路端。照片取件点在出口外找空地。 */
const UNLOAD: XZ = [110.01, -45.06]
const EXIT_OUT: XZ = [109.45, -45.16]
/** 上客路（队首口 → 上座点），陈设让开。 */
const BOARD: readonly XZ[] = [[108.62, -47.62], [108.5, -47.37], [110.36, -46.73]]
/** 飞椅低位外摆最远 8.3 m：篷 / 旗杆 / 亭离塔心至少这么远。 */
const SWING_CLEAR_M = 10.5
/** 相位（ride-phase：FLY_OFF 12、48 s 一轮；c 22–42 = 塔顶段）。 */
const FLY_OFF = 12
const FLY_CYCLE = 48
export const TOP_C0 = 22
export const TOP_C1 = 42

export interface MazeRect {
  readonly o: XZ
  readonly u: XZ
  readonly v: XZ
  readonly depth: number
  readonly width: number
}

type Box = Extract<MldObstacle, { kind: 'box' }>
const isBox = (o: MldObstacle): o is Box => o.kind === 'box'
const dot = (a: XZ, b: XZ) => a[0] * b[0] + a[1] * b[1]

/** 碰撞表里本项目迷宫栏（0.12 m 薄栏）→ 外包矩形（u = 最长栏方向）+ 全部栏段（篷柱要落在栏线上）。 */
export function deriveMaze(extra: readonly MldObstacle[]): { rect: MazeRect; rails: { a: XZ; b: XZ }[] } | null {
  const pts: XZ[] = []
  const rails: { a: XZ; b: XZ }[] = []
  let u: XZ = [1, 0]
  let best = 0
  for (const o of extra) {
    if (o.label !== QLABEL || !isBox(o) || Math.abs(o.hd - 0.06) > 1e-3 || o.hw < 0.4) continue
    const r = o.rot ?? 0
    const d: XZ = [Math.cos(r), -Math.sin(r)]
    const a: XZ = [o.x - d[0] * o.hw, o.z - d[1] * o.hw]
    const b: XZ = [o.x + d[0] * o.hw, o.z + d[1] * o.hw]
    pts.push(a, b)
    rails.push({ a, b })
    if (o.hw > best) {
      best = o.hw
      u = d
    }
  }
  if (pts.length < 6) return null
  const v: XZ = [-u[1], u[0]]
  let s0 = Infinity
  let s1 = -Infinity
  let t0 = Infinity
  let t1 = -Infinity
  for (const p of pts) {
    s0 = Math.min(s0, dot(p, u))
    s1 = Math.max(s1, dot(p, u))
    t0 = Math.min(t0, dot(p, v))
    t1 = Math.max(t1, dot(p, v))
  }
  return { rect: { o: [u[0] * s0 + v[0] * t0, u[1] * s0 + v[1] * t0], u, v, depth: s1 - s0, width: t1 - t0 }, rails }
}

/** 牌坊：两根 0.5 m 方柱中点。 */
export function deriveArchXZ(extra: readonly MldObstacle[]): XZ | null {
  const ps = extra.filter((o): o is Box => o.label === QLABEL && isBox(o) && Math.abs(o.hw - 0.25) < 1e-3 && Math.abs(o.hd - 0.25) < 1e-3)
  return ps.length >= 2 ? [(ps[0].x + ps[1].x) / 2, (ps[0].z + ps[1].z) / 2] : null
}

export const rectAt = (m: MazeRect, s: number, t: number): XZ => [m.o[0] + m.u[0] * s + m.v[0] * t, m.o[1] + m.u[1] * s + m.v[1] * t]
const toRect = (m: MazeRect, p: XZ): [number, number] => {
  const d: XZ = [p[0] - m.o[0], p[1] - m.o[1]]
  return [dot(d, m.u), dot(d, m.v)]
}

function segDist(p: XZ, a: XZ, b: XZ): number {
  const dx = b[0] - a[0]
  const dz = b[1] - a[1]
  const L = dx * dx + dz * dz || 1
  const k = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / L))
  return Math.hypot(p[0] - a[0] - dx * k, p[1] - a[1] - dz * k)
}

export const towerDist = (p: XZ) => Math.hypot(p[0] - TOWER_C[0], p[1] - TOWER_C[1])

/** 遮阳篷：迷宫局部 s 区间 × t 区间（t0 = 近塔横栏，t1 = 远端横栏），四角立柱在栏线上。 */
export interface Awning {
  readonly s0: number
  readonly s1: number
  readonly t0: number
  readonly t1: number
}

export interface FlyLayout {
  readonly maze: MazeRect | null
  readonly awnings: readonly Awning[]
  readonly flags: readonly XZ[]
  readonly photo: { readonly at: XZ; readonly ry: number } | null
}

/** 纯布局（单测可直接调）：extra = 碰撞表（含迷宫栏 / 围合）。 */
export function planFlying(
  extra: readonly MldObstacle[],
  edgeDist: (x: number, z: number) => number,
  mobile: boolean,
  water: (x: number, z: number) => boolean = isWater,
): FlyLayout {
  const dm = deriveMaze(extra)
  const arch = deriveArchXZ(extra)
  const own: MldObstacle[] = []
  const free = (p: XZ, r: number, road = 0.35) =>
    edgeDist(p[0], p[1]) >= road && !water(p[0], p[1]) && insideObstacle(p[0], p[1], r, [...extra, ...own]) === null
  const sb = flow.stationBox
  const inStation = (p: XZ, pad: number) => !!sb && Math.abs(p[0] - sb.x) < sb.hw + pad && Math.abs(p[1] - sb.z) < sb.hd + pad
  const awnings: Awning[] = []
  const flags: XZ[] = []
  const maze = dm?.rect ?? null
  if (dm && maze) {
    // 横栏（沿 u 的长栏）在迷宫局部系里的 t 与 s 覆盖区间
    const lines: { t: number; s0: number; s1: number }[] = []
    for (const r of dm.rails) {
      const [sa, ta] = toRect(maze, r.a)
      const [sb2, tb] = toRect(maze, r.b)
      if (Math.abs(ta - tb) > 0.05 || Math.abs(sa - sb2) < 3) continue
      lines.push({ t: (ta + tb) / 2, s0: Math.min(sa, sb2), s1: Math.max(sa, sb2) })
    }
    if (lines.length) {
      // 篷外沿 = 离塔最远的横栏；内沿 = 整段离塔都 ≥ SWING_CLEAR_M、且离外沿 ≥ 3 m 的横栏里离塔最近的一道
      const dOf = (l: { t: number; s0: number; s1: number }) => segDist(TOWER_C, rectAt(maze, l.s0, l.t), rectAt(maze, l.s1, l.t))
      const far = [...lines].sort((x, y) => dOf(y) - dOf(x))[0]
      const near = lines.filter(l => Math.abs(l.t - far.t) >= 3 && dOf(l) >= SWING_CLEAR_M).sort((x, y) => dOf(x) - dOf(y))[0]
      if (near) {
        const s0 = Math.max(near.s0, far.s0) + 0.3
        const s1 = Math.min(near.s1, far.s1) - 0.3
        if (s1 - s0 > 4) {
          const n = mobile || s1 - s0 < 10 ? 1 : 2
          for (let i = 0; i < n; i++) awnings.push({ s0: s0 + ((s1 - s0) * i) / n, s1: s0 + ((s1 - s0) * (i + 1)) / n, t0: near.t, t1: far.t })
        }
      }
    }
    // 三角旗杆：迷宫远端短边外 0.9 m，等距三根（让开牌坊 / 园路 / 飞椅外摆）
    for (const f of [0.18, 0.5, 0.82]) {
      const p = rectAt(maze, maze.depth + 0.9, maze.width * f)
      if (arch && Math.hypot(p[0] - arch[0], p[1] - arch[1]) < 2.4) continue
      if (!free(p, 0.3, 0.5) || towerDist(p) < SWING_CLEAR_M) continue
      flags.push(p)
      own.push({ kind: 'circle', x: p[0], z: p[1], r: 0.2, label: MOD_LABEL })
      if (mobile && flags.length >= 2) break
    }
  }
  // 照片取件点（V2 钩子）：出口外 2.6–6.4 m 找空地；不进站台盒、不挡上客路 / 出口通道，优先离入口远的北侧
  let photo: { at: XZ; ry: number } | null = null
  let bestS = Infinity
  for (const r of [2.6, 3.4, 4.2, 5.2, 6.4]) {
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2
      const p: XZ = [EXIT_OUT[0] + Math.sin(a) * r, EXIT_OUT[1] + Math.cos(a) * r]
      if (inStation(p, 1.2) || towerDist(p) < SWING_CLEAR_M) continue
      if (!free(p, 1.05, 0.6)) continue
      if (segDist(p, UNLOAD, EXIT_OUT) < 1.8) continue
      let nearBoard = false
      for (let j = 1; j < BOARD.length; j++) if (segDist(p, BOARD[j - 1], BOARD[j]) < 2.2) nearBoard = true
      if (nearBoard || (arch && Math.hypot(p[0] - arch[0], p[1] - arch[1]) < 3)) continue
      const score = r + (p[1] < EXIT_OUT[1] ? 4 : 0)
      if (score < bestS) {
        bestS = score
        photo = { at: p, ry: Math.atan2(EXIT_OUT[0] - p[0], EXIT_OUT[1] - p[1]) }
      }
    }
  }
  return { maze, awnings, flags, photo }
}

// ── 彩蛋：热气球 ───────────────────────────────────────────────────────────────

const hash = (n: number) => {
  let h = Math.imul(n | 0, 0x9e3779b1) >>> 0
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b) >>> 0
  return (h ^ (h >>> 13)) >>> 0
}
export const flyCycle = (t: number) => Math.floor((t - FLY_OFF) / FLY_CYCLE)
export const flyC = (t: number) => (((t - FLY_OFF) % FLY_CYCLE) + FLY_CYCLE) % FLY_CYCLE
/** 这一趟有没有热气球（约三趟一趟）。 */
export const balloonCycle = (n: number) => hash(n) % 3 === 0

/** 气球位姿：u = 塔顶段进度 0..1；返回中心（相对塔心 xz、离地 y）与缩放（首尾 12 % 渐显渐隐）。 */
export function balloonPose(n: number, u: number): { x: number; y: number; z: number; s: number } {
  const a = ((hash(n + 77) % 360) / 360) * Math.PI * 2
  const R = 46
  const k = u - 0.5
  // 沿切向横飘 34 m，从林冠下缓缓升起
  const s = Math.max(0, Math.min(1, u / 0.12, (1 - u) / 0.12))
  return {
    x: Math.sin(a) * R + Math.cos(a) * k * 34,
    y: 30 + 26 * Math.sin(Math.min(1, u * 1.4) * Math.PI * 0.5),
    z: Math.cos(a) * R - Math.sin(a) * k * 34,
    s,
  }
}

