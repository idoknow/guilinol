/**
 * 轰天雷 `west.htl`（美国西部）V1 项目插件。
 *
 * 乘坐流程（围合 / 闸 / 出口通道 / 同队 / 自由视角）由框架按 ./flow.ts 全自动；分座 + 上台走位在 ./seat.ts（片区 rides.ts 登记）。
 * 本文件只管陈设与彩蛋：迷宫上空两片木条凉棚（西部 ramada：木柱 + 木条顶），迷宫外沿炸药木箱堆 / 油灯柱（灯挂夜灯层），
 * 出口外照片取件点（V2 钩子占位），专属彩蛋「引爆器」——牌坊边一台老式 T 把手引爆器，每趟弹射前 0.6 s 把手自己一压到底，
 * 塔应声弹上天；停稳上客时把手慢慢回弹。
 *
 * 预算：桌面 2 DC（静态 cutout + 夜灯 night），移动 1 DC；引爆器把手顶点并在静态网格末尾逐帧改写（不另起 DC）。
 * 落点全由碰撞表（迷宫栏 `queue:west.htl`）/ 园路 / 水面现算，迷宫规划变了跟着走。
 */
import * as THREE from 'three'
import type { MldObstacle } from '../../../contract.ts'
import { insideObstacle, isWater } from '../../../collision.ts'
import { Bucket, Kit } from '../../../kit.ts'
import { getPathQuery } from '../../core/paths.ts'
import { pathEdgeDist } from '../../dress/queue-maze.ts'
import { lampKit, lightLamps } from '../../kits/night-lamp.ts'
import type { ModCtx, ModInstance, ParkMod } from '../../mods/host.ts'
import { groundHeight } from '../../terrain.ts'
import flow from './flow.ts'
import { htlOrbitYaw } from './cam.ts'
import { htlUnseatPath } from './seat.ts'

type XZ = readonly [number, number]

export const RIDE_ID = 'west.htl'
const MOD_LABEL = `mod:${RIDE_ID}`
const QLABEL = `queue:${RIDE_ID}`
const HIDE_M = { desktop: 70, mobile: 40 } as const
/** 塔位（MLD_SITES.hongtianlei 压缩后）。 */
const TOWER_C: XZ = [208.3, -27.9]
/** 出口通道（围合规划实测）：下客点 → 出口闸中点 → 园路端。照片取件点在出口外找空地。 */
const UNLOAD: XZ = [214.48, -24.45]
const EXIT_GATE: XZ = [213.74, -27.22]
const EXIT_OUT: XZ = [213.43, -28.36]
/** 上客路末段（上客闸 → 上座点），陈设让开。 */
const LOAD_GATE: XZ = [212.24, -30.04]
/** 弹射周期（ride-phase HTL_CYCLE）：c = 0 弹射，19.5 s 回到站台，之后停稳上下客。 */
const HTL_CYCLE = 30
const HTL_BACK = 19.5

const WOOD = 0x9a7048
const WOOD_D = 0x5e3c24
const WOOD_L = 0xb88c5a
const IRON = 0x2f2b28
const BRASS = 0xc9a03a
const DYNA = 0xb8322a
const FUSE = 0xe8d8b0
const LAMP = 0xffc870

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

/** 碰撞表里本项目迷宫栏 → 外包矩形（u = 最长栏方向）。 */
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

const rectAt = (m: MazeRect, s: number, t: number): XZ => [m.o[0] + m.u[0] * s + m.v[0] * t, m.o[1] + m.u[1] * s + m.v[1] * t]

function segDist(p: XZ, a: XZ, b: XZ): number {
  const dx = b[0] - a[0]
  const dz = b[1] - a[1]
  const L = dx * dx + dz * dz || 1
  const k = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / L))
  return Math.hypot(p[0] - a[0] - dx * k, p[1] - a[1] - dz * k)
}

export type PropKind = 'plunger' | 'crates' | 'lamp'
export interface HtlLayout {
  readonly maze: MazeRect | null
  readonly props: readonly { readonly at: XZ; readonly kind: PropKind; readonly ry: number }[]
  readonly posts: readonly (XZ | null)[]
  readonly photo: { readonly at: XZ; readonly ry: number } | null
  readonly plunger: { readonly at: XZ; readonly ry: number } | null
}

const PROP_R: Record<PropKind, number> = { plunger: 0.45, crates: 0.7, lamp: 0.25 }

/** 纯布局（单测可直接调）：extra = 碰撞表（含迷宫栏 / 围合）。 */
export function planHtl(
  extra: readonly MldObstacle[],
  edgeDist: (x: number, z: number) => number,
  mobile: boolean,
  water: (x: number, z: number) => boolean = isWater,
): HtlLayout {
  const maze = deriveMazeRect(extra)
  const arch = deriveArchXZ(extra)
  const own: MldObstacle[] = []
  const free = (p: XZ, r: number, road = 0.35) =>
    edgeDist(p[0], p[1]) >= road && !water(p[0], p[1]) && insideObstacle(p[0], p[1], r, [...extra, ...own]) === null
  const load = flow.load ?? TOWER_C
  const keepOff = (p: XZ) => {
    if (arch && Math.hypot(p[0] - arch[0], p[1] - arch[1]) < 2.4) return false
    if (Math.hypot(p[0] - TOWER_C[0], p[1] - TOWER_C[1]) < 7.2) return false
    if (segDist(p, LOAD_GATE, load) < 1.6) return false
    return segDist(p, UNLOAD, EXIT_GATE) > 1.4 && segDist(p, EXIT_GATE, EXIT_OUT) > 1.6
  }
  const props: { at: XZ; kind: PropKind; ry: number }[] = []
  const posts: (XZ | null)[] = []
  if (maze) {
    // 凉棚立柱：长边两侧各 3 根（两片棚顶共用中柱），外推 0.35 m
    for (const s of [0, maze.depth / 2, maze.depth]) {
      for (const [t, sgn] of [[0, -1], [maze.width, 1]] as const) {
        let got: XZ | null = null
        for (const off of [0.35, 0.6, 0.9]) {
          const p = rectAt(maze, s, t + sgn * off)
          if (free(p, 0.16, 0.1) && keepOff(p)) {
            got = p
            break
          }
        }
        posts.push(got)
        if (got) own.push({ kind: 'circle', x: got[0], z: got[1], r: 0.16, label: MOD_LABEL })
      }
    }
    // 外沿陈设：绕矩形一圈外推 1.0 m，每 2.4 m 一个候选；离牌坊最近的放引爆器，其余炸药箱 / 油灯柱轮换
    const cand: XZ[] = []
    const per = 2 * (maze.depth + maze.width)
    for (let d = 0.9; d < per; d += 2.4) {
      let s: number
      let t: number
      if (d < maze.depth) [s, t] = [d, -1.0]
      else if (d < maze.depth + maze.width) [s, t] = [maze.depth + 1.0, d - maze.depth]
      else if (d < 2 * maze.depth + maze.width) [s, t] = [2 * maze.depth + maze.width - d, maze.width + 1.0]
      else [s, t] = [-1.0, per - d]
      cand.push(rectAt(maze, s, t))
    }
    if (arch) cand.sort((a, b) => Math.hypot(a[0] - arch[0], a[1] - arch[1]) - Math.hypot(b[0] - arch[0], b[1] - arch[1]))
    const cap = mobile ? 6 : 11
    const rot: PropKind[] = ['lamp', 'crates']
    let n = 0
    for (const p of cand) {
      if (props.length >= cap) break
      const kind: PropKind = props.length === 0 ? 'plunger' : rot[n % rot.length]
      const r = PROP_R[kind]
      if (!free(p, r) || !keepOff(p)) continue
      // 引爆器正面朝牌坊（排队的人一进门就看得见把手）
      const ry = kind === 'plunger' && arch ? Math.atan2(arch[0] - p[0], arch[1] - p[1]) : Math.atan2(maze.u[0], maze.u[1]) + props.length * 0.7
      props.push({ at: p, kind, ry })
      own.push({ kind: 'circle', x: p[0], z: p[1], r, label: MOD_LABEL })
      if (kind !== 'plunger') n++
    }
  }
  // 照片取件点：出口外（出口闸 → 园路端方向两侧 1.8–4.4 m 找空地）
  let photo: HtlLayout['photo'] = null
  const ex = EXIT_OUT[0] - EXIT_GATE[0]
  const ez = EXIT_OUT[1] - EXIT_GATE[1]
  const el = Math.hypot(ex, ez) || 1
  const nrm: XZ = [-ez / el, ex / el]
  search: for (const along of [1, 0, 2, -1, 3]) {
    for (const side of [2.0, -2.0, 2.8, -2.8, 3.6, -3.6, 4.4, -4.4]) {
      const p: XZ = [EXIT_OUT[0] + (ex / el) * along + nrm[0] * side, EXIT_OUT[1] + (ez / el) * along + nrm[1] * side]
      if (free(p, 1.0, 0.2) && keepOff(p)) {
        photo = { at: p, ry: Math.atan2(EXIT_OUT[0] - p[0], EXIT_OUT[1] - p[1]) }
        own.push({ kind: 'circle', x: p[0], z: p[1], r: 1.0, label: MOD_LABEL })
        break search
      }
    }
  }
  const pl = props.find(p => p.kind === 'plunger')
  return { maze, props, posts, photo, plunger: pl ? { at: pl.at, ry: pl.ry } : null }
}

/** 引爆器把手压下量（0 = 拔起，1 = 压到底）：弹射前 0.6 s 一压到底，乘坐中压着，回站停稳后 6.5 s 慢慢弹回。 */
export function plungerPress(t: number): number {
  const c = ((t % HTL_CYCLE) + HTL_CYCLE) % HTL_CYCLE
  if (c >= HTL_CYCLE - 0.6) {
    const u = (c - (HTL_CYCLE - 0.6)) / 0.6
    return u * u
  }
  if (c < HTL_BACK) return 1
  if (c < HTL_BACK + 6.5) {
    const u = (c - HTL_BACK) / 6.5
    return 1 - u * u * (3 - 2 * u)
  }
  return 0
}

// ── 绘制 ─────────────────────────────────────────────────────────────────────

const ROOF_H = 3.2
const HANDLE_UP = 0.42

function drawCrates(k: Kit, x: number, y: number, z: number, ry: number, mobile: boolean): void {
  const p = k.at(x, y, z, ry)
  // 两只木箱错落叠放 + 顶上一捆红色炸药棒（无字）
  p.block(WOOD_L, 0.7, 0.55, 0.55, -0.22, 0, 0)
  p.block(WOOD, 0.6, 0.5, 0.5, 0.35, 0, 0.08, 0.3)
  p.block(WOOD, 0.55, 0.45, 0.45, -0.18, 0.55, 0.02, -0.2)
  if (!mobile) {
    for (const sx of [-0.22, 0.35]) p.box(WOOD_D, 0.08, 0.5, 0.57, sx, 0.27, 0.0)
    for (let i = 0; i < 3; i++) p.cyl(DYNA, 0.05, 0.05, 0.42, 5, -0.3 + i * 0.1, 1.06, 0.02, 0, 0, Math.PI / 2)
    p.box(FUSE, 0.03, 0.03, 0.22, -0.2, 1.1, 0.14, 0, 0.6)
  }
}

function drawLamp(k: Kit, lit: Kit, x: number, y: number, z: number, ry: number, mobile: boolean): void {
  const p = k.at(x, y, z, ry)
  p.block(WOOD_D, 0.3, 0.2, 0.3, 0, 0, 0)
  p.cyl(WOOD_D, 0.08, 0.07, 2.4, mobile ? 5 : 6, 0, 0.2, 0)
  p.box(WOOD_D, 0.5, 0.06, 0.06, 0.2, 2.45, 0)
  // 马灯：铁框 + 暖光芯（夜灯层）
  p.box(IRON, 0.2, 0.05, 0.2, 0.4, 2.2, 0)
  lit.at(x, y, z, ry).box(LAMP, 0.15, 0.22, 0.15, 0.4, 2.06, 0)
}

/** 引爆器机身（局部：朝 +z，原点 = 地面）。把手另画。 */
function drawPlungerBody(k: Kit, mobile: boolean): void {
  k.block(WOOD_D, 0.6, 0.08, 0.5, 0, 0, 0)
  k.block(DYNA, 0.5, 0.45, 0.4, 0, 0.08, 0)
  k.block(WOOD_D, 0.54, 0.05, 0.44, 0, 0.53, 0)
  if (!mobile) {
    for (const e of [-1, 1]) k.cyl(BRASS, 0.04, 0.04, 0.06, 6, e * 0.16, 0.36, 0.21, 0, Math.PI / 2)
    // 两根导线拖到地上，朝塔的方向
    k.box(IRON, 0.03, 0.02, 0.9, -0.16, 0.02, -0.6)
    k.box(DYNA, 0.03, 0.02, 0.9, 0.16, 0.02, -0.6)
  }
}
/** 把手（拔起位）：竖杆 + T 横把。 */
function drawPlungerHandle(k: Kit): void {
  k.box(IRON, 0.05, 0.5, 0.05, 0, 0.58 + HANDLE_UP - 0.2, 0)
  k.box(WOOD_L, 0.5, 0.08, 0.08, 0, 0.58 + HANDLE_UP + 0.05, 0)
}

/** 木条凉棚顶（四角 a b c d，木条沿 a→d 方向排开）。 */
function drawRamada(k: Kit, corners: readonly XZ[], y: number, mobile: boolean): void {
  const [a, b, , d] = corners
  const cx = (corners[0][0] + corners[1][0] + corners[2][0] + corners[3][0]) / 4
  const cz = (corners[0][1] + corners[1][1] + corners[2][1] + corners[3][1]) / 4
  const lx = Math.hypot(b[0] - a[0], b[1] - a[1])
  const lz = Math.hypot(d[0] - a[0], d[1] - a[1])
  const ry = Math.atan2(b[0] - a[0], b[1] - a[1])
  const p = k.at(cx, y, cz, ry)
  // 两根主梁（沿 a→b）+ 木条顶（桌面：横向木条留缝漏光；移动：整块板）
  for (const e of [-1, 1]) p.box(WOOD_D, 0.14, 0.16, lx + 0.3, e * (lz / 2), -0.1, 0)
  if (mobile) {
    p.box(WOOD, lz + 0.3, 0.06, lx, 0, 0.02, 0)
    return
  }
  const n = Math.max(4, Math.round(lx / 0.42))
  for (let i = 0; i < n; i++) {
    const f = -lx / 2 + (i + 0.5) * (lx / n)
    p.box(i % 3 === 1 ? WOOD_L : WOOD, lz + 0.3, 0.05, (lx / n) * 0.62, 0, 0.02, f)
  }
}

function drawPhoto(k: Kit, lit: Kit, x: number, y: number, z: number, ry: number, mobile: boolean): void {
  const p = k.at(x, y, z, ry)
  // 西部木棚小亭：平台 + 四柱 + 单坡木顶 + 柜台 + 样片板（V2 照片取件钩子，无字）
  p.block(WOOD_D, 1.9, 0.12, 1.4, 0, 0, 0)
  p.block(WOOD, 1.7, 1.0, 0.5, 0, 0.12, 0.4)
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) p.block(WOOD_D, 0.12, 2.3, 0.12, sx * 0.85, 0.12, sz * 0.62)
  p.box(WOOD_L, 2.1, 0.08, 1.7, 0, 2.5, 0, 0, 0.18)
  p.box(0x2b2420, 1.2, 0.8, 0.04, 0, 1.6, -0.6)
  if (!mobile) for (let i = 0; i < 4; i++) p.box([0xf4c9a0, 0x9cc7e0, 0xb8d89a, 0xf6e08a][i], 0.22, 0.26, 0.02, -0.42 + i * 0.28, 1.6, -0.57)
  lit.at(x, y, z, ry).box(LAMP, 0.18, 0.18, 0.18, 0.7, 2.2, 0.62)
}

function vcount(b: Bucket): number {
  let n = 0
  for (const p of b.parts) n += p.geo.index ? p.geo.index.count : p.geo.attributes.position.count
  return n
}

const SPOT_TOAST = '牌坊边的引爆器把手一压到底——轰天雷应声弹上了塔顶'
const SPOT_M = 16

function mount(ctx: ModCtx): ModInstance {
  const mobile = ctx.tier === 'mobile'
  const edgeDist = pathEdgeDist(ctx.paths ?? getPathQuery())
  const L = planHtl(ctx.extra, edgeDist, mobile)
  const own: MldObstacle[] = []
  const sb = new Bucket()
  const lb = mobile ? sb : new Bucket()
  const k = new Kit(sb)
  const lit = lampKit(lb, mobile)

  // 凉棚：两片木条顶（立柱 0..5 = 三排 × 两侧）
  if (L.maze) {
    for (const p of L.posts) {
      if (!p) continue
      k.block(WOOD_D, 0.18, ROOF_H, 0.18, p[0], groundHeight(p[0], p[1]), p[1])
      own.push({ kind: 'circle', x: p[0], z: p[1], r: 0.16, label: MOD_LABEL })
    }
    const m = L.maze
    const yTop = groundHeight(...rectAt(m, m.depth / 2, m.width / 2)) + ROOF_H
    for (const [s0, s1] of [[0, m.depth / 2], [m.depth / 2, m.depth]] as const) {
      drawRamada(k, [rectAt(m, s0 + 0.1, -0.35), rectAt(m, s1 - 0.1, -0.35), rectAt(m, s1 - 0.1, m.width + 0.35), rectAt(m, s0 + 0.1, m.width + 0.35)], yTop, mobile)
    }
  }
  // 外沿陈设（引爆器机身在这里，把手最后画）
  for (const pr of L.props) {
    const [x, z] = pr.at
    const y = groundHeight(x, z)
    if (pr.kind === 'crates') drawCrates(k, x, y, z, pr.ry, mobile)
    else if (pr.kind === 'lamp') drawLamp(k, lit, x, y, z, pr.ry, mobile)
    else drawPlungerBody(k.at(x, y, z, pr.ry), mobile)
    own.push({ kind: 'circle', x, z, r: PROP_R[pr.kind], label: MOD_LABEL })
  }
  // 出口照片取件点（V2 钩子）
  if (L.photo) {
    const [x, z] = L.photo.at
    drawPhoto(k, lit, x, groundHeight(x, z), z, L.photo.ry, mobile)
    own.push({ kind: 'circle', x, z, r: 1.0, label: MOD_LABEL })
  }
  // 引爆器把手：最后画（顶点在静态网格末尾），按压只改 y
  let hv0 = 0
  let hv1 = 0
  if (L.plunger) {
    const [x, z] = L.plunger.at
    hv0 = vcount(sb)
    drawPlungerHandle(k.at(x, groundHeight(x, z), z, L.plunger.ry))
    hv1 = vcount(sb)
  }

  const group = new THREE.Group()
  group.name = `mod:${RIDE_ID}`
  const meshes: THREE.Mesh[] = []
  const add = (g: THREE.BufferGeometry | null, slot: 'cutout' | 'night', name: string) => {
    if (!g) return null
    const mesh = new THREE.Mesh(g, ctx.toon.slot(slot, g))
    mesh.name = name
    mesh.matrixAutoUpdate = false
    mesh.castShadow = false
    group.add(mesh)
    meshes.push(mesh)
    return mesh
  }
  const stat = add(sb.build(), 'cutout', `${RIDE_ID}-dress`)
  if (!mobile) add(lb.build(), 'night', `${RIDE_ID}-lamps`)
  else lightLamps(ctx.toon, stat, 'cutout')
  ctx.extra.push(...own)
  group.userData.exitHook = L.photo ? { x: L.photo.at[0], z: L.photo.at[1], yaw: L.photo.ry, kind: 'photo' } : null
  group.userData.easterEgg = L.plunger ? { x: L.plunger.at[0], z: L.plunger.at[1], kind: 'plunger' } : null

  // 把手动画：改写静态网格末尾那段顶点的 y
  const geo = stat?.geometry ?? null
  const P = geo ? (geo.attributes.position as THREE.BufferAttribute) : null
  const base = P && hv1 > hv0 ? (P.array as Float32Array).slice(hv0 * 3, hv1 * 3) : null
  if (P && base) P.setUsage(THREE.DynamicDrawUsage)
  let lastPress = -1
  let toasted = 0
  let seed = 0x48544c1
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return seed / 4294967296
  }
  const toasts: string[] = []
  const writeHandle = (press: number) => {
    if (!P || !base) return
    const a = P.array as Float32Array
    const dy = -press * HANDLE_UP
    for (let i = 0; i < hv1 - hv0; i++) a[(hv0 + i) * 3 + 1] = base[i * 3 + 1] + dy
    P.clearUpdateRanges()
    P.addUpdateRange(hv0 * 3, (hv1 - hv0) * 3)
    P.needsUpdate = true
  }

  const keys: XZ[] = [TOWER_C]
  if (L.maze) keys.push(rectAt(L.maze, L.maze.depth / 2, L.maze.width / 2))
  if (L.photo) keys.push(L.photo.at)
  const hideM = HIDE_M[ctx.tier]

  return {
    group,
    step(_dt, t) {
      const px = ctx.player.x
      const pz = ctx.player.z
      let d = Infinity
      for (const [x, z] of keys) d = Math.min(d, Math.hypot(px - x, pz - z))
      group.visible = d < hideM
      if (!base || !group.visible || !L.plunger) return
      const press = plungerPress(t)
      if (Math.abs(press - lastPress) < 1e-3) return
      // 压到底的那一刻：人在引爆器附近（排队中）第一次必提示，之后三成机会
      if (lastPress >= 0 && lastPress < 0.98 && press >= 0.98) {
        const near = Math.hypot(px - L.plunger.at[0], pz - L.plunger.at[1]) < SPOT_M
        if (near && (toasted === 0 || rnd() < 0.3)) {
          toasted++
          toasts.push(SPOT_TOAST)
        }
      }
      lastPress = press
      writeHandle(press)
    },
    takeToast: () => toasts.shift() ?? null,
    reset() {
      lastPress = -1
      toasted = 0
      writeHandle(0)
    },
    dispose() {
      for (let i = ctx.extra.length - 1; i >= 0; i--) if (ctx.extra[i].label === MOD_LABEL) ctx.extra.splice(i, 1)
      for (const m of meshes) m.geometry.dispose()
      group.clear()
    },
  }
}

const mod: ParkMod = { id: RIDE_ID, flow: { ...flow, unseatPath: htlUnseatPath, camera: { ...flow.camera, orbitYaw: htlOrbitYaw } }, mount }
export default mod
