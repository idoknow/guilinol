/**
 * IDOK-644 V1 乘坐流程：下客站台 → 园路的出口通道折线（纯函数，无 three 依赖）。
 *
 * 先试 72 个方向的直线（每 0.25 m 一探），取最短的不被挡的；都不通再走 0.5 m 格 A*（8 邻，40 m 内），
 * 最后按视线拉直。终点落在路面内 `ROAD_IN_M`（出口闸外 1 m 左右就是园路）。
 */
import type { XZ } from '../survey.ts'

/** 终点：路缘以内这么深（edgeDist ≤ −ROAD_IN_M）。 */
export const EXIT_ROAD_IN_M = 0.6
const STEP_M = 0.25
const RAY_MAX_M = 30
const GRID_DEF_M = 0.5
const GRID_R_M = 40

export interface ExitPathOptions {
  /** 到园路路缘的有符号距离（< 0 = 路面上）。 */
  readonly edgeDist: (x: number, z: number) => number
  /** 这里走不过（别家迷宫 / 引道 / 别家占地 / 水面 / 障碍）。起点附近自家占地不算。 */
  readonly blocked: (x: number, z: number) => boolean
  /** 终点额外要求（如离设计出口点近）；满足不了时退回任意路面。 */
  readonly goal?: (x: number, z: number) => boolean
  /** 栅格搜索格距（窄缝用细格），默认 0.5 m。 */
  readonly gridM?: number
}

function onRoad(o: ExitPathOptions, x: number, z: number): boolean {
  return o.edgeDist(x, z) <= -EXIT_ROAD_IN_M && (!o.goal || o.goal(x, z))
}

function clearLine(o: ExitPathOptions, a: XZ, b: XZ): boolean {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1])
  const n = Math.max(1, Math.ceil(L / STEP_M))
  for (let i = 1; i <= n; i++) {
    const t = i / n
    if (o.blocked(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)) return false
  }
  return true
}

/** 直线出路：返回 [from, 路面点]，不通返回 null。 */
function rayExit(from: XZ, o: ExitPathOptions): XZ[] | null {
  let best: XZ | null = null
  let bestL = Infinity
  for (let k = 0; k < 72; k++) {
    const th = (k / 72) * Math.PI * 2
    const dx = Math.sin(th)
    const dz = Math.cos(th)
    for (let s = STEP_M; s <= Math.min(RAY_MAX_M, bestL + STEP_M); s += STEP_M) {
      const x = from[0] + dx * s
      const z = from[1] + dz * s
      if (o.blocked(x, z)) break
      if (onRoad(o, x, z)) {
        // 二分到 2 cm：同一步长内斜线别抢了直线
        let lo = s - STEP_M
        let hi = s
        while (hi - lo > 0.02) {
          const m = (lo + hi) / 2
          if (onRoad(o, from[0] + dx * m, from[1] + dz * m)) hi = m
          else lo = m
        }
        if (hi < bestL) {
          bestL = hi
          // 终点再往路里多走一点（站得稳），被挡就停在交界
          const e = hi + 0.15
          const deep = !o.blocked(from[0] + dx * e, from[1] + dz * e) && onRoad(o, from[0] + dx * e, from[1] + dz * e)
          best = [from[0] + dx * (deep ? e : hi), from[1] + dz * (deep ? e : hi)]
        }
        break
      }
    }
  }
  return best ? [from, best] : null
}

/** 0.5 m 格 A*（8 邻，欧氏启发 = 0 → 实为 Dijkstra，范围小够快）。 */
function gridExit(from: XZ, o: ExitPathOptions, destination?: XZ): XZ[] | null {
  const GRID_M = o.gridM ?? GRID_DEF_M
  const N = Math.ceil((GRID_R_M * 2) / GRID_M) + 1
  const x0 = from[0] - GRID_R_M
  const z0 = from[1] - GRID_R_M
  const idx = (i: number, j: number) => j * N + i
  const dist = new Float64Array(N * N).fill(Infinity)
  const prev = new Int32Array(N * N).fill(-1)
  const si = Math.round((from[0] - x0) / GRID_M)
  const sj = Math.round((from[1] - z0) / GRID_M)
  // 二叉堆
  const heap: number[] = []
  const push = (k: number) => {
    heap.push(k)
    let c = heap.length - 1
    while (c > 0) {
      const p = (c - 1) >> 1
      if (dist[heap[p]] <= dist[heap[c]]) break
      ;[heap[p], heap[c]] = [heap[c], heap[p]]
      c = p
    }
  }
  const pop = (): number => {
    const top = heap[0]
    const last = heap.pop()!
    if (heap.length) {
      heap[0] = last
      let c = 0
      for (;;) {
        const l = c * 2 + 1
        const r = l + 1
        let m = c
        if (l < heap.length && dist[heap[l]] < dist[heap[m]]) m = l
        if (r < heap.length && dist[heap[r]] < dist[heap[m]]) m = r
        if (m === c) break
        ;[heap[m], heap[c]] = [heap[c], heap[m]]
        c = m
      }
    }
    return top
  }
  const s0 = idx(si, sj)
  dist[s0] = 0
  push(s0)
  let goal = -1
  while (heap.length) {
    const k = pop()
    const i = k % N
    const j = (k - i) / N
    const x = x0 + i * GRID_M
    const z = z0 + j * GRID_M
    if (k !== s0 && (destination ? Math.hypot(x - destination[0], z - destination[1]) <= GRID_M && clearLine(o, [x, z], destination) : onRoad(o, x, z))) {
      goal = k
      break
    }
    for (let dj = -1; dj <= 1; dj++) {
      for (let di = -1; di <= 1; di++) {
        if (!di && !dj) continue
        const ni = i + di
        const nj = j + dj
        if (ni < 0 || nj < 0 || ni >= N || nj >= N) continue
        const nk = idx(ni, nj)
        const nd = dist[k] + Math.hypot(di, dj) * GRID_M
        if (nd >= dist[nk]) continue
        if (o.blocked(x0 + ni * GRID_M, z0 + nj * GRID_M)) continue
        dist[nk] = nd
        prev[nk] = k
        push(nk)
      }
    }
  }
  if (goal < 0) return null
  const cells: XZ[] = []
  for (let k = goal; k >= 0 && k !== s0; k = prev[k]) cells.push([x0 + (k % N) * GRID_M, z0 + Math.floor(k / N) * GRID_M])
  cells.reverse()
  const raw: XZ[] = [from, ...cells]
  if (destination) raw.push(destination)
  // 视线拉直
  const out: XZ[] = [from]
  let i = 0
  while (i < raw.length - 1) {
    let j = raw.length - 1
    while (j > i + 1 && !clearLine(o, raw[i], raw[j])) j--
    out.push(raw[j])
    i = j
  }
  return out
}

/** 上客闸到上座点。站台入口支路伸进站台时，沿路缘绕过支路端头。 */
export function platformRoute(from: XZ, to: XZ, options: ExitPathOptions): XZ[] | null {
  if (clearLine(options, from, to)) return [from, to]
  return gridExit(from, options, to)
}

/** 下客点 → 园路：折线首点 = from，末点在路面内 ≥ EXIT_ROAD_IN_M。走不出去返回 null。 */
export function planExitPath(from: XZ, o: ExitPathOptions): XZ[] | null {
  if (onRoad(o, from[0], from[1])) return [from, from]
  const p = rayExit(from, o) ?? gridExit(from, o)
  if (p || !o.goal) return p
  return planExitPath(from, { edgeDist: o.edgeDist, blocked: o.blocked, gridM: o.gridM })
}

/** 折线上第一个 edgeDist ≤ d 的点（弧长二分到 2 cm），用于在路缘处放出口闸；没有返回 null。 */
export function firstAtEdge(pts: readonly XZ[], edgeDist: (x: number, z: number) => number, d: number): { p: XZ; dir: XZ; s: number } | null {
  let s = 0
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]
    const b = pts[i]
    const L = Math.hypot(b[0] - a[0], b[1] - a[1])
    if (L < 1e-6) continue
    const n = Math.max(1, Math.ceil(L / 0.05))
    for (let k = 1; k <= n; k++) {
      const t = k / n
      const x = a[0] + (b[0] - a[0]) * t
      const z = a[1] + (b[1] - a[1]) * t
      if (edgeDist(x, z) <= d) return { p: [x, z], dir: [(b[0] - a[0]) / L, (b[1] - a[1]) / L], s: s + L * t }
    }
    s += L
  }
  return null
}
