/**
 * 破浪过山车 V1 陈设布局（纯函数，无 three）：从碰撞表反推本项目迷宫盒 / 牌坊 / 围合闸，挑茅草伞棚、火把、灌木、
 * 出口照片亭（V2 钩子）、彩蛋相机的落点。迷宫 / 围合由框架规划，这里只读 `queue:` / `flow:pacific.coaster` 标签，规划变了陈设跟着走。
 * 东半个迷宫压在回头弯高架轨道底下（轨底离地只有 2.2–3 m，整跨棚子搭不进去）：那半边由轨道自己遮阳，
 * 茅草伞只立在轨道 3D 净空够的迷宫外沿。
 */
import type { MldObstacle } from '../../../contract.ts'
import { COASTER_PTS } from '../../lands/pacific/coaster-course.ts'
import type { XZ } from '../../survey.ts'

export const RIDE_ID = 'pacific.coaster'
export const MOD_LABEL = `mod:${RIDE_ID}`
const QLABEL = `queue:${RIDE_ID}`
const FLABEL = `flow:${RIDE_ID}`
/** 牌坊柱边长（queue-maze ARCH_PILLAR_M）。 */
const PILLAR_M = 0.5
/** 牌坊净宽（queue-maze ARCH_CLEAR_M）。 */
const ARCH_CLEAR_M = 3.2

export interface MazeBox {
  /** 盒角（u、v 最小处）。 */
  readonly o: XZ
  /** 长轴（离牌坊方向）。 */
  readonly u: XZ
  readonly v: XZ
  readonly depth: number
  readonly width: number
}

export interface ArchPose {
  readonly x: number
  readonly z: number
  /** 横向轴（两柱连线）。 */
  readonly lat: XZ
  /** 朝外（背离迷宫）。 */
  readonly out: XZ
}

export interface Spot {
  readonly x: number
  readonly z: number
  /** 正面朝向 yaw（局部 +z 朝 (sin, cos)）。 */
  readonly ry: number
}

export interface LayoutCtx {
  /** 离园路路缘（路面内为负）。 */
  readonly edgeDist: (x: number, z: number) => number
  /** 圆 (x, z, r) 压到任何障碍（静态 + extra）。 */
  readonly blocked: (x: number, z: number, r: number) => boolean
  /** 水面。 */
  readonly water: (x: number, z: number) => boolean
}

const dot = (a: XZ, b: XZ) => a[0] * b[0] + a[1] * b[1]

/** 盒障碍局部 x 轴（与 inZone 同号：(cos, −sin)）。 */
const axisOf = (rot: number): XZ => [Math.cos(rot), -Math.sin(rot)]

type Box = Extract<MldObstacle, { kind: 'box' }>
const isBox = (o: MldObstacle): o is Box => o.kind === 'box'

/** 碰撞表里本项目迷宫的栏 → 盒；没有返回 null。 */
export function deriveMaze(extra: readonly MldObstacle[]): MazeBox | null {
  const rails: [XZ, XZ][] = []
  for (const o of extra) {
    if (o.label !== QLABEL || !isBox(o)) continue
    // 栏 = wallBox(a, b, 0.06)：hw 半长、hd 0.06
    if (Math.abs(o.hd - 0.06) > 1e-3 || o.hw < 0.4) continue
    const d = axisOf(o.rot ?? 0)
    rails.push([[o.x - d[0] * o.hw, o.z - d[1] * o.hw], [o.x + d[0] * o.hw, o.z + d[1] * o.hw]])
  }
  if (rails.length < 3) return null
  let best = rails[0]
  let bl = 0
  for (const r of rails) {
    const l = Math.hypot(r[1][0] - r[0][0], r[1][1] - r[0][1])
    if (l > bl) {
      bl = l
      best = r
    }
  }
  let u: XZ = [(best[1][0] - best[0][0]) / bl, (best[1][1] - best[0][1]) / bl]
  const arch = deriveArch(extra)
  if (arch) {
    let cx = 0
    let cz = 0
    for (const [a, b] of rails) {
      cx += a[0] + b[0]
      cz += a[1] + b[1]
    }
    cx /= rails.length * 2
    cz /= rails.length * 2
    if (dot([cx - arch.x, cz - arch.z], u) < 0) u = [-u[0], -u[1]]
  }
  const v: XZ = [-u[1], u[0]]
  let s0 = Infinity
  let s1 = -Infinity
  let t0 = Infinity
  let t1 = -Infinity
  for (const r of rails) {
    for (const p of r) {
      s0 = Math.min(s0, dot(p, u))
      s1 = Math.max(s1, dot(p, u))
      t0 = Math.min(t0, dot(p, v))
      t1 = Math.max(t1, dot(p, v))
    }
  }
  return { o: [u[0] * s0 + v[0] * t0, u[1] * s0 + v[1] * t0], u, v, depth: s1 - s0, width: t1 - t0 }
}

/** 牌坊：两根 0.5 m 方柱的中点；朝外按迷宫定号（背离迷宫中心）。 */
export function deriveArch(extra: readonly MldObstacle[], maze?: MazeBox | null): ArchPose | null {
  const ps = extra.filter((o): o is Box => o.label === QLABEL && isBox(o) && Math.abs(o.hw - PILLAR_M / 2) < 1e-3 && Math.abs(o.hd - PILLAR_M / 2) < 1e-3)
  if (ps.length < 2) return null
  const [a, b] = ps
  const L = Math.hypot(b.x - a.x, b.z - a.z) || 1
  const lat: XZ = [(b.x - a.x) / L, (b.z - a.z) / L]
  const arch: ArchPose = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2, lat, out: [-lat[1], lat[0]] }
  if (!maze) return arch
  const c = mazeAt(maze, maze.depth / 2, maze.width / 2)
  return dot([arch.x - c[0], arch.z - c[1]], arch.out) >= 0 ? arch : { ...arch, out: [-arch.out[0], -arch.out[1]] }
}

/** 围合出口闸（两根 r 0.12 闸柱的中点 + 闸宽方向）；没有返回 null。 */
export function deriveExitGate(extra: readonly MldObstacle[]): { x: number; z: number } | null {
  const ps = extra.filter(o => o.label === FLABEL && o.kind === 'circle' && Math.abs(o.r - 0.12) < 1e-3)
  if (ps.length < 2) return null
  return { x: (ps[0].x + ps[1].x) / 2, z: (ps[0].z + ps[1].z) / 2 }
}

/** 围合的队首闸 / 上客闸（wallBox hd 0.08）中心。 */
export function deriveGates(extra: readonly MldObstacle[]): XZ[] {
  return extra.filter((o): o is Box => o.label === FLABEL && isBox(o) && Math.abs(o.hd - 0.08) < 1e-3).map(o => [o.x, o.z] as XZ)
}

/** 点到迷宫盒的有符号距离（盒内为负）。 */
export function mazeDist(m: MazeBox, x: number, z: number): number {
  const s = dot([x - m.o[0], z - m.o[1]], m.u)
  const t = dot([x - m.o[0], z - m.o[1]], m.v)
  const ds = Math.max(-s, s - m.depth)
  const dt = Math.max(-t, t - m.width)
  if (ds <= 0 && dt <= 0) return Math.max(ds, dt)
  return Math.hypot(Math.max(0, ds), Math.max(0, dt))
}

/** 盒内 (s, t) → 世界。 */
export function mazeAt(m: MazeBox, s: number, t: number): XZ {
  return [m.o[0] + m.u[0] * s + m.v[0] * t, m.o[1] + m.u[1] * s + m.v[1] * t]
}

/** 正面朝向：对着 (tx, tz)。 */
export const faceTo = (x: number, z: number, tx: number, tz: number): number => Math.atan2(tx - x, tz - z)

/** 朝向最近园路（edgeDist 下降方向）。 */
export function faceRoad(ctx: LayoutCtx, x: number, z: number): number {
  const h = 0.3
  const gx = ctx.edgeDist(x + h, z) - ctx.edgeDist(x - h, z)
  const gz = ctx.edgeDist(x, z + h) - ctx.edgeDist(x, z - h)
  return Math.atan2(-gx, -gz)
}

export function segDist(p: XZ, a: XZ, b: XZ): number {
  const dx = b[0] - a[0]
  const dz = b[1] - a[1]
  const L2 = dx * dx + dz * dz
  const t = L2 > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / L2)) : 0
  return Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dz * t)
}

const polyDist = (p: XZ, pts: readonly XZ[]) => {
  let d = Infinity
  for (let i = 0; i + 1 < pts.length; i++) d = Math.min(d, segDist(p, pts[i], pts[i + 1]))
  return d
}

/** 轨道净空：轨道折线（控制点闭合环，CatmullRom 偏离 < 0.5 m）离 (x, z) 水平 r 内、轨面 − 1.4 m（轨下脊梁 + 余量）低于 top 就算压轨。 */
export function underTrack(x: number, z: number, r: number, top: number): boolean {
  const n = COASTER_PTS.length
  for (let i = 0; i < n; i++) {
    const a = COASTER_PTS[i]
    const b = COASTER_PTS[(i + 1) % n]
    const dx = b[0] - a[0]
    const dz = b[2] - a[2]
    const L2 = dx * dx + dz * dz
    const t = L2 > 0 ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[2]) * dz) / L2)) : 0
    const d = Math.hypot(x - a[0] - dx * t, z - a[2] - dz * t)
    if (d < r && a[1] + (b[1] - a[1]) * t - 1.4 < top) return true
  }
  return false
}

/**
 * 迷宫出口到队首闸的连接道（框架沿路缘从迷宫角拉到队首闸）近似：队首闸 → 最近的迷宫角 → 再沿同向 1.5 m。
 * 陈设离它 ≥ 1 m 就不会立在队伍里。
 */
export function queueConn(m: MazeBox, head: XZ): XZ[] {
  let best: XZ = m.o
  let bd = Infinity
  for (const [s, t] of [[0, 0], [m.depth, 0], [0, m.width], [m.depth, m.width]] as const) {
    const c = mazeAt(m, s, t)
    const d = Math.hypot(c[0] - head[0], c[1] - head[1])
    if (d < bd) {
      bd = d
      best = c
    }
  }
  const L = bd || 1
  return [head, best, [best[0] + ((best[0] - head[0]) / L) * 1.5, best[1] + ((best[1] - head[1]) / L) * 1.5]]
}

/** 点到轨道折线的水平距离。 */
export function trackDist(x: number, z: number): number {
  const n = COASTER_PTS.length
  let d = Infinity
  for (let i = 0; i < n; i++) {
    const a = COASTER_PTS[i]
    const b = COASTER_PTS[(i + 1) % n]
    d = Math.min(d, segDist([x, z], [a[0], a[2]], [b[0], b[2]]))
  }
  return d
}

/** 茅草伞（tiki 伞棚）尺寸：伞面半径、檐口高、伞尖高、立杆离迷宫外栏。 */
export const PARASOL = { r: 1.45, eave: 2.45, top: 3.3, out: 0.5 } as const

/**
 * 茅草伞落点：沿迷宫四边外 PARASOL.out、每 ≈ step 米一把（伞面探进迷宫遮外侧队道）。
 * 跳过：压路 / 水 / 障碍、牌坊前庭、上客路 / 出口路、伞面在轨道 3D 净空里（车身半宽 1 m + 余量）。
 */
export function pickParasols(ctx: LayoutCtx, m: MazeBox, arch: ArchPose | null, avoid: readonly (readonly XZ[])[], step: number): XZ[] {
  const out: XZ[] = []
  const o = PARASOL.out
  const sides: [number, number, number, number][] = [
    [0.8, -o, m.depth - 0.8, -o],
    [0.8, m.width + o, m.depth - 0.8, m.width + o],
    [-o, 0.8, -o, m.width - 0.8],
    [m.depth + o, 0.8, m.depth + o, m.width - 0.8],
  ]
  for (const [s0, t0, s1, t1] of sides) {
    const n = Math.max(1, Math.round(Math.hypot(s1 - s0, t1 - t0) / step))
    for (let i = 0; i <= n; i++) {
      const p = mazeAt(m, s0 + ((s1 - s0) * i) / n, t0 + ((t1 - t0) * i) / n)
      const [x, z] = p
      if (ctx.edgeDist(x, z) < 0.3 || ctx.water(x, z) || ctx.blocked(x, z, 0.2)) continue
      if (arch && Math.hypot(x - arch.x, z - arch.z) < ARCH_CLEAR_M / 2 + PILLAR_M + 1.2) continue
      if (avoid.some(pl => polyDist(p, pl) < 1)) continue
      if (underTrack(x, z, PARASOL.r + 1.2, PARASOL.top + 0.4)) continue
      if (out.some(q => Math.hypot(q[0] - x, q[1] - z) < step * 0.8)) continue
      out.push(p)
    }
  }
  return out
}

/** 火把：迷宫四角外 0.5 m（压路 / 障碍 / 牌坊前庭 / 轨道底下 / 队伍连接道上的角跳过）。 */
export function pickTorches(ctx: LayoutCtx, m: MazeBox, arch: ArchPose | null, avoid: readonly (readonly XZ[])[] = []): XZ[] {
  const outs: XZ[] = []
  const ok = (x: number, z: number) => {
    if (ctx.edgeDist(x, z) < 0.35 || ctx.blocked(x, z, 0.25) || ctx.water(x, z)) return false
    if (arch && Math.hypot(x - arch.x, z - arch.z) < ARCH_CLEAR_M / 2 + PILLAR_M + 0.4) return false
    if (underTrack(x, z, 1.3, 2.9)) return false
    if (avoid.some(pl => polyDist([x, z], pl) < 0.9)) return false
    return !outs.some(q => Math.hypot(q[0] - x, q[1] - z) < 2)
  }
  // 先四个外角（离栏 0.5 m）；迷宫缩小后角上落不下（压路 / 水 / 轨下）时，再试外扩一点的角和长边中点，兜底补到 2 支为止
  const corners = [[0, 0, -1, -1], [0, 1, -1, 1], [1, 0, 1, -1], [1, 1, 1, 1]] as const
  const tries: [number, number][] = corners.map(([s, t, ds, dt]) => [s * m.depth + ds * 0.5, t * m.width + dt * 0.5])
  for (const [s, t, ds, dt] of corners) tries.push([s * m.depth + ds * 1.1, t * m.width + dt * 1.1])
  for (const t of [-0.8, m.width + 0.8]) tries.push([m.depth / 2, t])
  for (const [i, [s, t]] of tries.entries()) {
    if (outs.length >= (i < corners.length ? 4 : 2)) break
    const [x, z] = mazeAt(m, s, t)
    if (ok(x, z)) outs.push([x, z])
  }
  return outs
}

/**
 * 灌木丛：沿迷宫外侧每 step 米一丛（离栏 0.75 m），压路 / 障碍 / 水面 / 牌坊前庭 / 上客引道的跳过。
 * avoid = 不许挡的折线（上客路、出口路）；keepOff = 已占的点（伞杆 / 火把）。
 */
export function pickShrubs(ctx: LayoutCtx, m: MazeBox, arch: ArchPose | null, avoid: readonly (readonly XZ[])[], step: number, keepOff: readonly XZ[] = []): XZ[] {
  const out: XZ[] = []
  const off = 0.75
  const ring: XZ[] = []
  const perim = 2 * (m.depth + m.width)
  const n = Math.max(4, Math.round(perim / step))
  for (let i = 0; i < n; i++) {
    let q = ((i + 0.5) / n) * perim
    let s: number
    let t: number
    if (q < m.depth) [s, t] = [q, -off]
    else if ((q -= m.depth) < m.width) [s, t] = [m.depth + off, q]
    else if ((q -= m.width) < m.depth) [s, t] = [m.depth - q, m.width + off]
    else [s, t] = [-off, m.width - (q - m.depth)]
    ring.push(mazeAt(m, s, t))
  }
  for (const p of ring) {
    const [x, z] = p
    if (ctx.edgeDist(x, z) < 0.5 || ctx.water(x, z) || ctx.blocked(x, z, 0.45)) continue
    if (arch && Math.hypot(x - arch.x, z - arch.z) < ARCH_CLEAR_M / 2 + PILLAR_M + 1.2) continue
    if (avoid.some(pl => polyDist(p, pl) < 1.3)) continue
    if (underTrack(x, z, 1.2, 1.5)) continue
    if (keepOff.some(q => Math.hypot(q[0] - x, q[1] - z) < 0.9)) continue
    out.push(p)
  }
  return out
}

/** 身高尺图腾（1.4 m 臂）：牌坊一侧、朝来客；两侧都不行返回 null。 */
export function pickTiki(ctx: LayoutCtx, arch: ArchPose, m: MazeBox | null, avoid: readonly (readonly XZ[])[]): Spot | null {
  const lat = ARCH_CLEAR_M / 2 + PILLAR_M + 0.6
  for (const e of [1, -1]) {
    for (const o of [0.3, 0.9]) {
      const x = arch.x + arch.lat[0] * lat * e + arch.out[0] * o
      const z = arch.z + arch.lat[1] * lat * e + arch.out[1] * o
      const p: XZ = [x, z]
      if (ctx.edgeDist(x, z) < 0.3 || ctx.water(x, z) || ctx.blocked(x, z, 0.4)) continue
      if (m && mazeDist(m, x, z) < 0.35) continue
      if (avoid.some(pl => polyDist(p, pl) < 1)) continue
      if (underTrack(x, z, 1.2, 2.2)) continue
      return { x, z, ry: Math.atan2(arch.out[0], arch.out[1]) }
    }
  }
  return null
}

/**
 * 出口 V2 钩子（乘坐照片亭占位）：出口闸 2.5–9 m、离路缘 2.2–3.4 m（上客引道贴路缘 0.8–1 m 走，亭身前沿让开它）、
 * 不压围合 / 迷宫 / 出口路；面朝园路。
 */
export function pickPhotoKiosk(ctx: LayoutCtx, exit: XZ, m: MazeBox | null, avoid: readonly (readonly XZ[])[]): Spot | null {
  let best: Spot | null = null
  let bs = Infinity
  for (let dx = -9; dx <= 9; dx += 0.25) {
    for (let dz = -9; dz <= 9; dz += 0.25) {
      const d = Math.hypot(dx, dz)
      if (d < 2.5 || d > 9) continue
      const x = exit[0] + dx
      const z = exit[1] + dz
      const p: XZ = [x, z]
      const ed = ctx.edgeDist(x, z)
      if (ed < 2.2 || ed > 3.4) continue
      if (m && mazeDist(m, x, z) < 1.4) continue
      if (avoid.some(pl => polyDist(p, pl) < 1.5)) continue
      if (ctx.water(x, z) || ctx.blocked(x, z, 1.25)) continue
      const score = Math.abs(d - 3.5) + Math.abs(ed - 2.5) * 0.8
      if (score < bs) {
        bs = score
        best = { x, z, ry: faceRoad(ctx, x, z) }
      }
    }
  }
  return best
}

/** 首降坡底「破浪」点：坡顶（全线最高点）之后第一个贴湖面（轨面 < 2 m）的控制点。 */
export function splashPoint(): readonly [number, number, number] {
  let top = 0
  COASTER_PTS.forEach((p, i) => {
    if (p[1] > COASTER_PTS[top][1]) top = i
  })
  for (let i = top + 1; i < COASTER_PTS.length; i++) if (COASTER_PTS[i][1] < 2) return COASTER_PTS[i]
  return COASTER_PTS[top]
}

/**
 * 彩蛋「破浪快门」相机落点：破浪点附近湖面、离轨 3–4.5 m、紧贴岸（离陆地 ≤ 1.5 m，躲开湖心船线），偏轨道东侧；
 * 镜头对着首降坡底来车段。返回位置与朝向（局部 +z 对着来车）；找不到返回 null。
 */
export function pickCamera(ctx: LayoutCtx): Spot | null {
  const sp = splashPoint()
  const i = COASTER_PTS.indexOf(sp)
  const prev = COASTER_PTS[Math.max(0, i - 1)]
  // 瞄准点：坡底来车段（破浪点往来车方向 1/3）
  const ax = sp[0] + (prev[0] - sp[0]) / 3
  const az = sp[2] + (prev[2] - sp[2]) / 3
  const nearLand = (x: number, z: number) => {
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2
      if (!ctx.water(x + Math.sin(a) * 1.5, z + Math.cos(a) * 1.5)) return true
    }
    return false
  }
  let best: Spot | null = null
  let bs = Infinity
  for (let dx = -7; dx <= 7; dx += 0.25) {
    for (let dz = -7; dz <= 7; dz += 0.25) {
      const x = sp[0] + dx
      const z = sp[2] + dz
      if (!ctx.water(x, z) || ctx.blocked(x, z, 0.5)) continue
      const d = trackDist(x, z)
      if (d < 3 || d > 4.5 || !nearLand(x, z)) continue
      const score = Math.abs(d - 3.5) + Math.abs(Math.hypot(x - ax, z - az) - 4) * 0.5 + (dx < 0 ? 2 : 0)
      if (score < bs) {
        bs = score
        best = { x, z, ry: faceTo(x, z, ax, az) }
      }
    }
  }
  return best
}

/** 二次破浪湖心低掠点：splashPoint() 之后最后一个 y < 2.0 的最低控制点（≈ [145, 1.4, 57.8]）。 */
export function splash2Point(): readonly [number, number, number] {
  const i0 = COASTER_PTS.indexOf(splashPoint())
  let best = -1
  for (let i = i0 + 1; i < COASTER_PTS.length; i++) {
    const p = COASTER_PTS[i]
    if (p[1] < 2.0 && (best < 0 || p[1] <= COASTER_PTS[best][1])) best = i
  }
  return best >= 0 ? COASTER_PTS[best] : splashPoint()
}

export interface ReefSpot {
  readonly x: number
  readonly z: number
  readonly ry: number
  readonly scale: number
  readonly geyser: boolean
}

/**
 * 火山礁石 + 喷泉落点：首降 / 二次两个破浪点两侧水域，离轨 3.2–7.5 m（不压轨道、浪花够得着）、
 * 在水里、不压已有障碍；两处破浪各挑一半，相互间隔 ≥ 3 m，最多 6 处。确定性（无随机）。
 */
export function pickLagoonReefs(ctx: LayoutCtx): ReefSpot[] {
  const anchors = [splashPoint(), splash2Point()]
  const out: ReefSpot[] = []
  const perAnchor = 3
  for (let ai = 0; ai < anchors.length; ai++) {
    const [ax, , az] = anchors[ai]
    const cands: { x: number; z: number; score: number }[] = []
    for (let dx = -8; dx <= 8; dx += 0.5) {
      for (let dz = -8; dz <= 8; dz += 0.5) {
        const x = ax + dx
        const z = az + dz
        const d = trackDist(x, z)
        if (d < 3.2 || d > 7.5) continue
        if (!ctx.water(x, z) || ctx.blocked(x, z, 1.2)) continue
        // 偏两侧（垂直来车方向），离破浪点 3–7 m 的观浪带
        const r = Math.hypot(dx, dz)
        if (r < 2.5 || r > 8) continue
        cands.push({ x, z, score: Math.abs(d - 5.2) + Math.abs(r - 5) * 0.4 })
      }
    }
    cands.sort((a, b) => a.score - b.score)
    let picked = 0
    for (const c of cands) {
      if (picked >= perAnchor || out.length >= 6) break
      if (out.some(q => Math.hypot(q.x - c.x, q.z - c.z) < 3)) continue
      const i = out.length
      out.push({
        x: c.x,
        z: c.z,
        ry: faceTo(c.x, c.z, ax, az),
        scale: 0.85 + ((i * 37 + ai * 11) % 5) * 0.11,
        geyser: i % 2 === 0,
      })
      picked++
    }
  }
  return out
}

export interface PalmSpot {
  readonly x: number
  readonly z: number
  readonly ry: number
  readonly lean: number
  readonly scale: number
}

/**
 * 弯干椰子树落点：牌坊左右前庭 + 迷宫外围空地，3–5 棵。避园路（edgeDist ≥ 0.6）、避水、
 * 避碰撞 r 0.5、避排队 / 上客 / 出口折线 ≥ 1.2 m、避低空轨道（underTrack 1.8 / 5.5）、避 keepOff ≥ 1.3 m。
 * 确定性：朝向 / 弯干 / 树径按落点序号散列，不用随机。
 */
export function pickPalms(ctx: LayoutCtx, m: MazeBox, arch: ArchPose | null, avoid: readonly (readonly XZ[])[], keepOff: readonly XZ[]): PalmSpot[] {
  const cands: XZ[] = []
  if (arch) {
    const lat = ARCH_CLEAR_M / 2 + PILLAR_M
    for (const e of [1, -1]) {
      for (const o of [0.4, 1.3, 2.2]) {
        for (const l of [0.7, 1.6]) {
          cands.push([arch.x + arch.lat[0] * (lat + l) * e + arch.out[0] * o, arch.z + arch.lat[1] * (lat + l) * e + arch.out[1] * o])
        }
      }
    }
  }
  const off = 1.15
  const perim = 2 * (m.depth + m.width)
  const n = Math.max(6, Math.round(perim / 1.6))
  for (let i = 0; i < n; i++) {
    let q = ((i + 0.5) / n) * perim
    let s: number
    let t: number
    if (q < m.depth) [s, t] = [q, -off]
    else if ((q -= m.depth) < m.width) [s, t] = [m.depth + off, q]
    else if ((q -= m.width) < m.depth) [s, t] = [m.depth - q, m.width + off]
    else [s, t] = [-off, m.width - (q - m.depth)]
    cands.push(mazeAt(m, s, t))
  }
  const out: PalmSpot[] = []
  for (const [x, z] of cands) {
    if (out.length >= 5) break
    const p: XZ = [x, z]
    if (ctx.edgeDist(x, z) < 0.6 || ctx.water(x, z) || ctx.blocked(x, z, 0.5)) continue
    if (mazeDist(m, x, z) < 0.45) continue
    if (avoid.some(pl => polyDist(p, pl) < 1.2)) continue
    if (underTrack(x, z, 1.8, 5.5)) continue
    if (keepOff.some(q => Math.hypot(q[0] - x, q[1] - z) < 1.3)) continue
    if (out.some(q => Math.hypot(q.x - x, q.z - z) < 2.4)) continue
    const i = out.length
    out.push({
      x,
      z,
      ry: faceRoad(ctx, x, z) + (((i * 53) % 7) - 3) * 0.14,
      lean: 0.12 + ((i * 29) % 5) * 0.05,
      scale: 0.9 + ((i * 17) % 4) * 0.12,
    })
  }
  return out
}

/** 热带硬木栈道垫板：紧贴地面铺在排队迷宫脚下，中心 = 迷宫盒中心，朝向随盒长轴，四周外扩 0.45 m。 */
export function pickBoardwalkBox(m: MazeBox): { readonly cx: number; readonly cz: number; readonly ry: number; readonly w: number; readonly d: number } {
  const [cx, cz] = mazeAt(m, m.depth / 2, m.width / 2)
  return { cx, cz, ry: Math.atan2(-m.u[1], m.u[0]), w: m.depth + 0.9, d: m.width + 0.9 }
}
