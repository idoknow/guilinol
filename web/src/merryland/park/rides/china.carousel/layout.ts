/**
 * 旋转木马 V1 陈设布局（纯函数，无 three）：从碰撞表反推本项目迷宫盒与牌坊，按园路 / 占地 / 障碍挑八音盒、照片取件点（出口 V2 钩子）、铸铁灯柱、灌木环的落点。
 * 迷宫由 dress/queue-maze 规划，这里不重算，只读 `queue:china.carousel` 标签的栏 / 牌坊柱，规划变了陈设跟着走。
 */
import type { MldObstacle } from '../../../contract.ts'
import type { XZ } from '../../survey.ts'

export const RIDE_ID = 'china.carousel'
const LABEL = `queue:${RIDE_ID}`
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
}

const dot = (a: XZ, b: XZ) => a[0] * b[0] + a[1] * b[1]

/** 盒障碍局部 x 轴（与 inZone 同号：(cos, −sin)）。 */
const axisOf = (rot: number): XZ => [Math.cos(rot), -Math.sin(rot)]

/** 碰撞表里本项目迷宫的栏 → 盒；没有返回 null。 */
export function deriveMaze(extra: readonly MldObstacle[]): MazeBox | null {
  const rails: [XZ, XZ][] = []
  for (const o of extra) {
    if (o.label !== LABEL || o.kind !== 'box') continue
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
  // 长轴朝离牌坊方向
  if (arch) {
    const c = railCenter(rails)
    if (dot([c[0] - arch.x, c[1] - arch.z], u) < 0) u = [-u[0], -u[1]]
  }
  const v: XZ = [-u[1], u[0]]
  let s0 = Infinity
  let s1 = -Infinity
  let t0 = Infinity
  let t1 = -Infinity
  for (const r of rails) {
    for (const p of r) {
      const s = dot(p, u)
      const t = dot(p, v)
      s0 = Math.min(s0, s)
      s1 = Math.max(s1, s)
      t0 = Math.min(t0, t)
      t1 = Math.max(t1, t)
    }
  }
  return { o: [u[0] * s0 + v[0] * t0, u[1] * s0 + v[1] * t0], u, v, depth: s1 - s0, width: t1 - t0 }
}

function railCenter(rails: readonly [XZ, XZ][]): XZ {
  let x = 0
  let z = 0
  for (const [a, b] of rails) {
    x += a[0] + b[0]
    z += a[1] + b[1]
  }
  return [x / (rails.length * 2), z / (rails.length * 2)]
}

/**
 * 框架围合的闸（`flow:<id>` 碰撞，见 dress/enclosure.ts enclosureObstacles）：
 * 出口闸 = 两根 r 0.12 端柱的中点；上客闸 = 离站台中心最近的 hd 0.08 实心横杆。没开围合返回 null。
 */
export function deriveFlowGates(extra: readonly MldObstacle[], c: XZ): { exit: XZ | null; load: XZ | null } {
  const label = `flow:${RIDE_ID}`
  const posts = extra.filter(o => o.label === label && o.kind === 'circle' && Math.abs(o.r - 0.12) < 1e-3)
  const exit: XZ | null = posts.length >= 2 ? [(posts[0].x + posts[1].x) / 2, (posts[0].z + posts[1].z) / 2] : null
  let load: XZ | null = null
  let bd = Infinity
  for (const o of extra) {
    if (o.label !== label || o.kind !== 'box' || Math.abs(o.hd - 0.08) > 1e-3) continue
    const d = Math.hypot(o.x - c[0], o.z - c[1])
    if (d < bd) {
      bd = d
      load = [o.x, o.z]
    }
  }
  return { exit, load }
}

/** 点到框架围栏 / 闸（`flow:<id>` 碰撞体）表面的最近距离；没开围合为 Infinity。只看 flow 标签，不受静态表遮挡。 */
export function flowFenceDist(extra: readonly MldObstacle[], x: number, z: number): number {
  const label = `flow:${RIDE_ID}`
  let best = Infinity
  for (const o of extra) {
    if (o.label !== label) continue
    const dx = x - o.x
    const dz = z - o.z
    let d: number
    if (o.kind === 'circle') d = Math.hypot(dx, dz) - o.r
    else {
      // rot 口径同 wallBox：长轴 u = (cos, −sin)，短轴 v = (sin, cos)
      const c = Math.cos(o.rot)
      const sn = Math.sin(o.rot)
      const lu = Math.abs(dx * c - dz * sn) - o.hw
      const lv = Math.abs(dx * sn + dz * c) - o.hd
      d = lu > 0 || lv > 0 ? Math.hypot(Math.max(lu, 0), Math.max(lv, 0)) : Math.max(lu, lv)
    }
    if (d < best) best = d
  }
  return best
}

/** 牌坊：两根 0.5 m 方柱的中点。 */
export function deriveArch(extra: readonly MldObstacle[]): ArchPose | null {
  const ps = extra.filter((o): o is Extract<MldObstacle, { kind: 'box' }> =>
    o.label === LABEL && o.kind === 'box' && Math.abs(o.hw - PILLAR_M / 2) < 1e-3 && Math.abs(o.hd - PILLAR_M / 2) < 1e-3)
  if (ps.length < 2) return null
  const [a, b] = ps
  const L = Math.hypot(b.x - a.x, b.z - a.z) || 1
  const lat: XZ = [(b.x - a.x) / L, (b.z - a.z) / L]
  return { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2, lat, out: [-lat[1], lat[0]] }
}

/** 牌坊朝外方向按迷宫定号（背离迷宫中心）。 */
export function orientArch(arch: ArchPose, maze: MazeBox): ArchPose {
  const cx = maze.o[0] + maze.u[0] * maze.depth / 2 + maze.v[0] * maze.width / 2
  const cz = maze.o[1] + maze.u[1] * maze.depth / 2 + maze.v[1] * maze.width / 2
  const away = dot([arch.x - cx, arch.z - cz], arch.out) >= 0
  return away ? arch : { ...arch, out: [-arch.out[0], -arch.out[1]] }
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
function faceRoad(ctx: LayoutCtx, x: number, z: number): number {
  const h = 0.3
  const gx = ctx.edgeDist(x + h, z) - ctx.edgeDist(x - h, z)
  const gz = ctx.edgeDist(x, z + h) - ctx.edgeDist(x, z - h)
  return Math.atan2(-gx, -gz)
}

export interface Ride {
  /** 木马中心与平台半径。 */
  readonly c: XZ
  readonly r: number
  /** 队首（上客闸）与设计出口点。 */
  readonly head: XZ
  readonly exit: XZ
}

function segDist(p: XZ, a: XZ, b: XZ): number {
  const dx = b[0] - a[0]
  const dz = b[1] - a[1]
  const L2 = dx * dx + dz * dz
  const t = L2 > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / L2)) : 0
  return Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dz * t)
}

/**
 * 八音盒（彩蛋）：牌坊一侧、园路边上，路人走过就看得见；不压路 / 迷宫 / 上客引道 / 站台 / 牌坊前庭。
 * 排队中输入锁定，所以彩蛋放队伍外、谁都能摇。
 * 面朝园路。找不到返回 null。
 */
export function pickMusicBox(ctx: LayoutCtx, ride: Ride, maze: MazeBox, arch: ArchPose): Spot | null {
  let best: Spot | null = null
  let bs = Infinity
  for (const side of [1, -1]) {
    for (const lat of [2.7, 3.1, 3.5, 3.9, 4.4]) {
      // out < 0 = 牌坊线以内、沿迷宫外侧的路边（牌坊外直接是园路、牌坊旁有导览牌时往里退 ≈ 4 m，不挤牌坊）
      for (const out of [0.4, 0, -0.8, -1.6, -2.4, -3, -3.5, -4, -4.5, -5, -5.5]) {
        const x = arch.x + arch.lat[0] * lat * side + arch.out[0] * out
        const z = arch.z + arch.lat[1] * lat * side + arch.out[1] * out
        const p: XZ = [x, z]
        if (ctx.edgeDist(x, z) < 0.55) continue
        if (mazeDist(maze, x, z) < 0.55) continue
        if (Math.hypot(x - ride.c[0], z - ride.c[1]) < ride.r + 2.2) continue
        // 上客引道（队首 → 平台中心）留 1.6 m
        if (segDist(p, ride.head, ride.c) < 1.6) continue
        // 牌坊前庭：牌坊外 2.4 m × 净宽 + 0.8 m 不占
        const lo = dot([x - arch.x, z - arch.z], arch.out)
        const la = Math.abs(dot([x - arch.x, z - arch.z], arch.lat))
        if (lo > -0.5 && la < ARCH_CLEAR_M / 2 + PILLAR_M + 0.8) continue
        if (ctx.blocked(x, z, 0.7)) continue
        const score = Math.abs(lat - 3.3) + Math.abs(out + 4) * 0.5 + (side > 0 ? 0 : 0.05)
        if (score < bs) {
          bs = score
          best = { x, z, ry: faceRoad(ctx, x, z) }
        }
      }
    }
  }
  return best
}

/**
 * 出口 V2 钩子（照片取件亭占位）：设计出口点附近 3–9 m、园路边 0.8–2.6 m、不压站台（平台外 3.6 m 内）/ 迷宫；面朝园路。
 */
export function pickPhotoKiosk(ctx: LayoutCtx, ride: Ride, maze: MazeBox, avoid: readonly XZ[] = []): Spot | null {
  let best: Spot | null = null
  let bs = Infinity
  const [ex, ez] = ride.exit
  for (let dx = -9; dx <= 9; dx += 0.5) {
    for (let dz = -9; dz <= 9; dz += 0.5) {
      const d = Math.hypot(dx, dz)
      if (d < 3 || d > 9) continue
      const x = ex + dx
      const z = ez + dz
      const ed = ctx.edgeDist(x, z)
      if (ed < 0.9 || ed > 2.6) continue
      if (Math.hypot(x - ride.c[0], z - ride.c[1]) < ride.r + 3.6) continue
      if (mazeDist(maze, x, z) < 1.4) continue
      if (avoid.some(a => Math.hypot(a[0] - x, a[1] - z) < 3)) continue
      if (ctx.blocked(x, z, 1.3)) continue
      const score = Math.abs(d - 4.5) + Math.abs(ed - 1.3) * 0.8
      if (score < bs) {
        bs = score
        best = { x, z, ry: faceRoad(ctx, x, z) }
      }
    }
  }
  return best
}

/** 铸铁灯柱：迷宫四角外 0.45 m（压路 / 障碍的角跳过）。 */
export function pickLampPosts(ctx: LayoutCtx, maze: MazeBox): XZ[] {
  const out: XZ[] = []
  for (const [s, t, ds, dt] of [[0, 0, -1, -1], [0, 1, -1, 1], [1, 0, 1, -1], [1, 1, 1, 1]] as const) {
    const [x, z] = mazeAt(maze, s * maze.depth + ds * 0.45, t * maze.width + dt * 0.45)
    if (ctx.edgeDist(x, z) < 0.3 || ctx.blocked(x, z, 0.2)) continue
    out.push([x, z])
  }
  return out
}

/**
 * 灌木环：平台石栏外一圈（r + 0.5），进 / 出口踏步两侧各让 aGap，压路 / 障碍 / 迷宫的段跳过；返回 [起角, 止角] 段（俯视 atan2(x, z)）。
 */
export function hedgeArcs(
  ctx: LayoutCtx, ride: Ride, maze: MazeBox, gaps: readonly number[], aGap: number, step = 0.12,
  keepOff: (x: number, z: number) => boolean = () => false,
): [number, number][] {
  const R = ride.r + 0.5
  const n = Math.round((Math.PI * 2) / step)
  const minRun = Math.ceil(0.36 / step)
  const ok: boolean[] = []
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2
    const x = ride.c[0] + Math.sin(a) * R
    const z = ride.c[1] + Math.cos(a) * R
    const nearGap = gaps.some(g => Math.abs(Math.atan2(Math.sin(a - g), Math.cos(a - g))) < aGap)
    ok.push(!nearGap && ctx.edgeDist(x, z) >= 0.35 && mazeDist(maze, x, z) >= 0.6 && !ctx.blocked(x, z, 0.3) && !keepOff(x, z))
  }
  // 找一个断点起扫，链成段
  const start = ok.findIndex(v => !v)
  if (start < 0) return [[0, Math.PI * 2]]
  const arcs: [number, number][] = []
  let run = -1
  for (let k = 1; k <= n; k++) {
    const i = (start + k) % n
    if (ok[i] && run < 0) run = k
    if ((!ok[i] || k === n) && run >= 0) {
      const end = ok[i] ? k : k - 1
      if (end - run >= minRun) arcs.push([((start + run) / n) * Math.PI * 2, ((start + end) / n) * Math.PI * 2])
      run = -1
    }
  }
  return arcs
}
