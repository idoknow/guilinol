/**
 * 梦幻旅程排队区布局（纯函数，单测 / 探针可直接 import；绘制在 index.ts）。
 * 落点全由碰撞表（迷宫栏 `queue:west.journey`、牌坊柱）/ 园路 / 水面现算，迷宫规划变了跟着走。
 */
import type { MldObstacle } from '../../../contract.ts'
import { insideObstacle, isWater } from '../../../collision.ts'
import flow from './flow.ts'

export type XZ = readonly [number, number]

export const RIDE_ID = 'west.journey'
export const MOD_LABEL = `mod:${RIDE_ID}`
const QLABEL = `queue:${RIDE_ID}`
export const HIDE_M = { desktop: 70, mobile: 40 } as const
/** 馆（MLD_SITES.magicalJourney 压缩后，rot π/2：局部 x → 世界 −z，局部 z → 世界 +x）；内壳局部 x −12.6…12.0、z −5.6…3.6。 */
export const HALL: XZ = [234.6, -15.6]
const HALL_HW = 12.3
const HALL_HD = 4.6
/** 出口通道（围合规划实测）：下客点 → 出口闸 → 园路端。 */
export const UNLOAD: XZ = [242.6, -7.4]
export const EXIT_GATE: XZ = [242.6, -13.67]
export const EXIT_OUT: XZ = [242.6, -14.86]
/** 队首闸（上客路起点）。 */
const HEAD_GATE: XZ = [244.08, -18.33]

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

/** 碰撞表里本项目迷宫栏 → 外包矩形（u = 最长栏方向）。同轰天雷算法，标签换本项目。 */
export function deriveMazeRect(extra: readonly MldObstacle[]): MazeRect | null {
  const pts: XZ[] = []
  let u: XZ = [1, 0]
  let best = 0
  for (const o of extra) {
    if (o.label !== QLABEL || !isBox(o) || Math.abs(o.hd - 0.06) > 1e-3 || o.hw < 0.4) continue
    const r = o.rot ?? 0
    const d: XZ = [Math.cos(r), -Math.sin(r)]
    pts.push([o.x - d[0] * o.hw, o.z - d[1] * o.hw], [o.x + d[0] * o.hw, o.z + d[1] * o.hw])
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
  return { o: [u[0] * s0 + v[0] * t0, u[1] * s0 + v[1] * t0], u, v, depth: s1 - s0, width: t1 - t0 }
}

/** 牌坊：两根 0.5 m 方柱中点。 */
export function deriveArchXZ(extra: readonly MldObstacle[]): XZ | null {
  const ps = extra.filter((o): o is Box => o.label === QLABEL && isBox(o) && Math.abs(o.hw - 0.25) < 1e-3 && Math.abs(o.hd - 0.25) < 1e-3)
  return ps.length >= 2 ? [(ps[0].x + ps[1].x) / 2, (ps[0].z + ps[1].z) / 2] : null
}

export const rectAt = (m: MazeRect, s: number, t: number): XZ => [m.o[0] + m.u[0] * s + m.v[0] * t, m.o[1] + m.u[1] * s + m.v[1] * t]

function segDist(p: XZ, a: XZ, b: XZ): number {
  const dx = b[0] - a[0]
  const dz = b[1] - a[1]
  const L = dx * dx + dz * dz || 1
  const k = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / L))
  return Math.hypot(p[0] - a[0] - dx * k, p[1] - a[1] - dz * k)
}

/** 点在馆内壳里（外扩 m）吗。 */
export function inHall(x: number, z: number, m = 0): boolean {
  const lx = -(z - HALL[1])
  const lz = x - HALL[0]
  return Math.abs(lx + 0.3) < HALL_HW + m && Math.abs(lz + 1) < HALL_HD + m
}

export type PropKind = 'barrel' | 'poster' | 'wheel'
export interface JourneyLayout {
  readonly maze: MazeRect | null
  readonly arch: XZ | null
  readonly props: readonly { readonly at: XZ; readonly kind: PropKind; readonly ry: number }[]
  readonly posts: readonly (XZ | null)[]
  readonly photo: { readonly at: XZ; readonly ry: number } | null
  readonly trough: { readonly at: XZ; readonly ry: number } | null
}

export const PROP_R: Record<PropKind, number> = { barrel: 0.5, poster: 0.35, wheel: 0.5 }
export const TROUGH_R = 0.75

/** 纯布局（单测可直接调）：extra = 碰撞表（含迷宫栏 / 围合）。 */
export function planJourney(
  extra: readonly MldObstacle[],
  edgeDist: (x: number, z: number) => number,
  mobile: boolean,
  water: (x: number, z: number) => boolean = isWater,
): JourneyLayout {
  const maze = deriveMazeRect(extra)
  const arch = deriveArchXZ(extra)
  const own: MldObstacle[] = []
  const free = (p: XZ, r: number, road = 0.35) =>
    edgeDist(p[0], p[1]) >= road && !water(p[0], p[1]) && !inHall(p[0], p[1], 1.0) && insideObstacle(p[0], p[1], r, [...extra, ...own]) === null
  const load = flow.load ?? HEAD_GATE
  const keepOff = (p: XZ, archM = 2.4) => {
    if (arch && Math.hypot(p[0] - arch[0], p[1] - arch[1]) < archM) return false
    if (segDist(p, HEAD_GATE, load) < 1.6) return false
    return segDist(p, UNLOAD, EXIT_GATE) > 1.4 && segDist(p, EXIT_GATE, EXIT_OUT) > 1.6
  }
  const props: { at: XZ; kind: PropKind; ry: number }[] = []
  const posts: (XZ | null)[] = []
  let trough: JourneyLayout['trough'] = null
  if (maze) {
    // 骑楼白柱：长边两侧各 3 根（两片檐共用中柱），外推 0.35–0.9 m
    for (const s of [0, maze.depth / 2, maze.depth]) {
      for (const [t, sgn] of [[0, -1], [maze.width, 1]] as const) {
        let got: XZ | null = null
        for (const off of [0.35, 0.6, 0.9]) {
          const p = rectAt(maze, s, t + sgn * off)
          if (free(p, 0.18, 0.1) && keepOff(p)) {
            got = p
            break
          }
        }
        posts.push(got)
        if (got) own.push({ kind: 'circle', x: got[0], z: got[1], r: 0.18, label: MOD_LABEL })
      }
    }
    // 外沿候选：绕矩形一圈外推 1.1 m，每 2.4 m 一个
    const cand: XZ[] = []
    const per = 2 * (maze.depth + maze.width)
    for (let d = 1.2; d < per; d += 2.4) {
      let s: number
      let t: number
      if (d < maze.depth) [s, t] = [d, -1.1]
      else if (d < maze.depth + maze.width) [s, t] = [maze.depth + 1.1, d - maze.depth]
      else if (d < 2 * maze.depth + maze.width) [s, t] = [2 * maze.depth + maze.width - d, maze.width + 1.1]
      else [s, t] = [-1.1, per - d]
      cand.push(rectAt(maze, s, t))
    }
    if (arch) cand.sort((a, b) => Math.hypot(a[0] - arch[0], a[1] - arch[1]) - Math.hypot(b[0] - arch[0], b[1] - arch[1]))
    // 淘金槽：离牌坊 ≥ 5 m（不和牌坊的「排队」F 抢键）的最近候选，槽身顺着矩形长边
    for (const p of cand) {
      if (!free(p, TROUGH_R) || !keepOff(p, 5)) continue
      trough = { at: p, ry: Math.atan2(maze.u[0], maze.u[1]) - Math.PI / 2 }
      own.push({ kind: 'circle', x: p[0], z: p[1], r: TROUGH_R, label: MOD_LABEL })
      break
    }
    const cap = mobile ? 5 : 10
    const rot: PropKind[] = ['barrel', 'poster', 'wheel']
    let n = 0
    for (const p of cand) {
      if (props.length >= cap) break
      const kind = rot[n % rot.length]
      const r = PROP_R[kind]
      if (!free(p, r) || !keepOff(p)) continue
      // 告示牌正面朝牌坊（排队的人看得见），其余随意转
      const ry = kind === 'poster' && arch ? Math.atan2(arch[0] - p[0], arch[1] - p[1]) : Math.atan2(maze.u[0], maze.u[1]) + props.length * 0.9
      props.push({ at: p, kind, ry })
      own.push({ kind: 'circle', x: p[0], z: p[1], r, label: MOD_LABEL })
      n++
    }
  }
  // 照片取件亭：出口闸外园路端两侧 2.2–4.6 m 找空地，正面朝出口闸
  let photo: JourneyLayout['photo'] = null
  const ex = EXIT_OUT[0] - EXIT_GATE[0]
  const ez = EXIT_OUT[1] - EXIT_GATE[1]
  const el = Math.hypot(ex, ez) || 1
  const nrm: XZ = [-ez / el, ex / el]
  search: for (const along of [-1, 0, -2, 1, -3]) {
    for (const side of [2.2, -2.2, 3.0, -3.0, 3.8, -3.8, 4.6, -4.6]) {
      const p: XZ = [EXIT_OUT[0] + (ex / el) * along + nrm[0] * side, EXIT_OUT[1] + (ez / el) * along + nrm[1] * side]
      if (free(p, 1.0, 0.2) && keepOff(p)) {
        photo = { at: p, ry: Math.atan2(EXIT_GATE[0] - p[0], EXIT_GATE[1] - p[1]) }
        own.push({ kind: 'circle', x: p[0], z: p[1], r: 1.0, label: MOD_LABEL })
        break search
      }
    }
  }
  return { maze, arch, props, posts, photo, trough }
}

