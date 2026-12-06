/**
 * 海盗船 `pirate.ship`（海盗村）V1 项目插件。
 *
 * 乘坐流程（围合 / 闸 / 出口通道 / 同队 / 自由视角）由框架按 ./flow.ts 全自动；分座 + 上座台阶走位在 ./seat.ts（片区 rides.ts 登记）。
 * 本文件只管陈设与彩蛋：迷宫上空两张条纹帆布遮阳篷、迷宫外沿木桶堆 / 缆绳桩 / 骷髅旗杆（旗杆挂夜灯）、
 * 出口外照片取件点（V2 钩子占位）、专属彩蛋「船头鹦鹉」——平时停在牌坊边骷髅旗杆顶，船荡到最高处时偶尔起飞，
 * 掠过高起的船头再飞回旗杆。
 *
 * 预算：桌面 2 DC（静态 cutout + 夜灯 night），移动 1 DC；鹦鹉顶点并在静态网格里逐帧改写（不另起 DC）。
 * 落点全由碰撞表（迷宫栏 `queue:pirate.ship`）/ 园路 / 水面现算，迷宫规划变了跟着走。
 */
import * as THREE from 'three'
import type { MldObstacle } from '../../../contract.ts'
import { insideObstacle, isWater } from '../../../collision.ts'
import { Bucket, Kit } from '../../../kit.ts'
import { getPathQuery } from '../../core/paths.ts'
import { pathEdgeDist } from '../../dress/queue-maze.ts'
import { lampKit, lightLamps } from '../../kits/night-lamp.ts'
import { PIRATE_CYCLE, pirateAngle, rideHeightK } from '../../life/ride-phase.ts'
import type { ModCtx, ModInstance, ParkMod } from '../../mods/host.ts'
import { groundHeight } from '../../terrain.ts'
import flow from './flow.ts'
import { shipUnseatPath } from './seat.ts'

type XZ = readonly [number, number]

export const RIDE_ID = 'pirate.ship'
const MOD_LABEL = `mod:${RIDE_ID}`
const QLABEL = `queue:${RIDE_ID}`
const HIDE_M = { desktop: 70, mobile: 40 } as const
/** 船位（MLD_SITES.pirateShip 压缩后）与摆架底座高（rides.ts place deck）。 */
const SHIP_C: XZ = [82, -28]
const DECK = 1.2
/** 出口闸（围合规划实测）：照片取件点在它外侧园路边找空地。 */
const EXIT_GATE: XZ = [72.47, -26.11]
const EXIT_OUT: XZ = [71.94, -26.25]

const WOOD = 0x8a5a32
const WOOD_D = 0x5c3a22
const IRON = 0x2e2a28
const ROPE = 0xc9a86a
const CANVAS = 0xf1e6cc
const STRIPE = 0xb3322a
const BONE = 0xeee6d2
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

export type PropKind = 'flag' | 'barrels' | 'bollard'
export interface PirateLayout {
  readonly maze: MazeRect | null
  readonly props: readonly { readonly at: XZ; readonly kind: PropKind; readonly ry: number }[]
  readonly posts: readonly (XZ | null)[]
  readonly photo: { readonly at: XZ; readonly ry: number } | null
  readonly perch: XZ | null
}

/** 纯布局（单测可直接调）：extra = 碰撞表（含迷宫栏 / 围合）。 */
export function planPirateShip(
  extra: readonly MldObstacle[],
  edgeDist: (x: number, z: number) => number,
  mobile: boolean,
  water: (x: number, z: number) => boolean = isWater,
): PirateLayout {
  const maze = deriveMazeRect(extra)
  const arch = deriveArchXZ(extra)
  const own: MldObstacle[] = []
  const free = (p: XZ, r: number, road = 0.35) =>
    edgeDist(p[0], p[1]) >= road && !water(p[0], p[1]) && insideObstacle(p[0], p[1], r, [...extra, ...own]) === null
  const keepOff = (p: XZ) => {
    if (arch && Math.hypot(p[0] - arch[0], p[1] - arch[1]) < 2.4) return false
    const L = flow.load ?? SHIP_C
    if (Math.hypot(p[0] - L[0], p[1] - L[1]) < 2) return false
    return segDist(p, EXIT_GATE, EXIT_OUT) > 1.6 && segDist(p, [77.25, -24.83], EXIT_GATE) > 1.4
  }
  const props: { at: XZ; kind: PropKind; ry: number }[] = []
  const posts: (XZ | null)[] = []
  if (maze) {
    // 遮阳篷立柱：长边两侧各 3 根（两张帆布共用中柱），外推 0.35 m
    for (const s of [0, maze.depth / 2, maze.depth]) {
      for (const [t, sgn] of [[0, -1], [maze.width, 1]] as const) {
        let got: XZ | null = null
        for (const off of [0.35, 0.6, 0.9]) {
          const p = rectAt(maze, s, t + sgn * off)
          if (free(p, 0.14, 0.1) && keepOff(p)) {
            got = p
            break
          }
        }
        posts.push(got)
        if (got) own.push({ kind: 'circle', x: got[0], z: got[1], r: 0.14, label: MOD_LABEL })
      }
    }
    // 外沿陈设：绕矩形一圈外推 1.0 m，每 2.2 m 一个候选，按 旗 / 桶 / 桩 轮换
    const cand: XZ[] = []
    const per = 2 * (maze.depth + maze.width)
    for (let d = 0.8; d < per; d += 2.2) {
      let s: number
      let t: number
      if (d < maze.depth) [s, t] = [d, -1.0]
      else if (d < maze.depth + maze.width) [s, t] = [maze.depth + 1.0, d - maze.depth]
      else if (d < 2 * maze.depth + maze.width) [s, t] = [2 * maze.depth + maze.width - d, maze.width + 1.0]
      else [s, t] = [-1.0, per - d]
      cand.push(rectAt(maze, s, t))
    }
    // 牌坊附近先排（鹦鹉旗杆离牌坊最近）
    if (arch) cand.sort((a, b) => Math.hypot(a[0] - arch[0], a[1] - arch[1]) - Math.hypot(b[0] - arch[0], b[1] - arch[1]))
    const kinds: PropKind[] = ['flag', 'barrels', 'bollard', 'barrels', 'flag', 'bollard']
    const cap = mobile ? 7 : 13
    for (const p of cand) {
      if (props.length >= cap) break
      const kind = kinds[props.length % kinds.length]
      const r = kind === 'barrels' ? 0.75 : 0.3
      if (!free(p, r) || !keepOff(p)) continue
      props.push({ at: p, kind, ry: Math.atan2(maze.u[0], maze.u[1]) + props.length * 0.7 })
      own.push({ kind: 'circle', x: p[0], z: p[1], r, label: MOD_LABEL })
    }
  }
  // 照片取件点：出口外园路边（出口通道两侧 1.6–4 m 找空地）
  let photo: PirateLayout['photo'] = null
  const ex = EXIT_OUT[0] - EXIT_GATE[0]
  const ez = EXIT_OUT[1] - EXIT_GATE[1]
  const el = Math.hypot(ex, ez) || 1
  const n: XZ = [-ez / el, ex / el]
  search: for (const along of [0, -1, 1, -2, 2]) {
    for (const side of [2.0, -2.0, 2.8, -2.8, 3.6, -3.6]) {
      const p: XZ = [EXIT_GATE[0] + (ex / el) * along + n[0] * side, EXIT_GATE[1] + (ez / el) * along + n[1] * side]
      if (free(p, 1.0, 0.2) && keepOff(p)) {
        photo = { at: p, ry: Math.atan2(EXIT_OUT[0] - p[0], EXIT_OUT[1] - p[1]) }
        own.push({ kind: 'circle', x: p[0], z: p[1], r: 1.0, label: MOD_LABEL })
        break search
      }
    }
  }
  const flag = props.find(p => p.kind === 'flag')
  return { maze, props, posts, photo, perch: flag ? flag.at : null }
}

// ── 绘制 ─────────────────────────────────────────────────────────────────────

const FLAG_H = 3.4

function drawFlag(k: Kit, lit: Kit, x: number, y: number, z: number, ry: number, mobile: boolean): void {
  const p = k.at(x, y, z, ry)
  p.cyl(WOOD_D, 0.16, 0.12, 0.3, 6, 0, 0, 0)
  p.cyl(WOOD, 0.07, 0.06, FLAG_H, mobile ? 5 : 6, 0, 0, 0)
  // 黑旗 + 骷髅（白头 + 交叉骨）
  p.box(0x1c1a1a, 1.1, 0.7, 0.03, 0.6, FLAG_H - 0.55, 0)
  p.ball(BONE, 0.13, 0.6, FLAG_H - 0.5, 0.03, 6, 4)
  if (!mobile) for (const e of [-1, 1]) p.box(BONE, 0.42, 0.05, 0.03, 0.6, FLAG_H - 0.72, 0.03, 0, 0, e * 0.6)
  // 杆顶横档（鹦鹉落脚）+ 吊灯
  p.box(WOOD_D, 0.5, 0.06, 0.06, 0, FLAG_H, 0)
  lit.at(x, y, z, ry).box(LAMP, 0.16, 0.22, 0.16, -0.2, FLAG_H - 0.35, 0)
}

function drawBarrels(k: Kit, x: number, y: number, z: number, ry: number, mobile: boolean): void {
  const p = k.at(x, y, z, ry)
  const seg = mobile ? 6 : 8
  const put = (bx: number, by: number, bz: number) => {
    p.cyl(WOOD, 0.3, 0.3, 0.75, seg, bx, by, bz)
    if (!mobile) for (const hy of [0.12, 0.6]) p.cyl(IRON, 0.315, 0.315, 0.05, seg, bx, by + hy, bz, 0, 0, 0, true)
  }
  put(-0.33, 0, 0)
  put(0.33, 0, 0.05)
  put(0, 0.75, 0.02)
  if (!mobile) p.box(ROPE, 0.08, 0.08, 0.9, 0.62, 0.04, 0.4, 0.4)
}

function drawBollard(k: Kit, x: number, y: number, z: number, ry: number, mobile: boolean): void {
  const p = k.at(x, y, z, ry)
  p.cyl(IRON, 0.2, 0.16, 0.7, mobile ? 6 : 8, 0, 0, 0)
  p.cyl(IRON, 0.26, 0.26, 0.1, mobile ? 6 : 8, 0, 0.7, 0)
  // 缆绳盘（两圈）
  p.cyl(ROPE, 0.24, 0.24, 0.1, mobile ? 6 : 8, 0, 0.25, 0, 0, 0, 0, true)
  if (!mobile) p.cyl(ROPE, 0.22, 0.22, 0.1, 8, 0, 0.4, 0, 0, 0, 0, true)
}

/** 帆布遮阳篷：四角 a b c d（逆序无关），中间微垂；条纹沿 a→b。 */
function drawSail(k: Kit, corners: readonly XZ[], y: number): void {
  const [a, b, c, d] = corners
  const cx = (a[0] + b[0] + c[0] + d[0]) / 4
  const cz = (a[1] + b[1] + c[1] + d[1]) / 4
  const lx = Math.hypot(b[0] - a[0], b[1] - a[1])
  const lz = Math.hypot(d[0] - a[0], d[1] - a[1])
  const ry = Math.atan2(b[0] - a[0], b[1] - a[1])
  const p = k.at(cx, y, cz, ry)
  p.box(CANVAS, lz, 0.05, lx, 0, 0, 0)
  for (const f of [-0.3, 0.3]) p.box(STRIPE, lz + 0.02, 0.06, lx * 0.12, 0, 0.005, f * lx)
}

function drawPhoto(k: Kit, lit: Kit, x: number, y: number, z: number, ry: number, mobile: boolean): void {
  const p = k.at(x, y, z, ry)
  // 木棚小亭：平台 + 四柱 + 斜顶 + 柜台 + 样片板（V2 照片取件钩子）
  p.block(WOOD_D, 1.9, 0.12, 1.4, 0, 0, 0)
  p.block(WOOD, 1.7, 1.0, 0.5, 0, 0.12, 0.4)
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) p.block(WOOD_D, 0.12, 2.3, 0.12, sx * 0.85, 0.12, sz * 0.62)
  p.box(STRIPE, 2.1, 0.08, 1.7, 0, 2.5, 0, 0, 0.18)
  p.box(0x2b2420, 1.2, 0.8, 0.04, 0, 1.6, -0.6)
  if (!mobile) for (let i = 0; i < 4; i++) p.box([0xf4c9a0, 0x9cc7e0, 0xb8d89a, 0xf6e08a][i], 0.22, 0.26, 0.02, -0.42 + i * 0.28, 1.6, -0.57)
  lit.at(x, y, z, ry).box(LAMP, 0.18, 0.18, 0.18, 0.7, 2.2, 0.62)
}

/** 鹦鹉（局部：朝 +z，原点 = 脚）：返回机翼顶点区段（相对 v0）。 */
function drawParrot(k: Kit, mobile: boolean): void {
  const seg = mobile ? 5 : 6
  k.ball(0xd7261e, 0.13, 0, 0.16, 0, seg, 4, 1.25, 1, 1)
  k.ball(0xd7261e, 0.09, 0, 0.33, 0.08, seg, 4)
  k.cone(0xf2c230, 0.035, 0.09, 4, 0, 0.31, 0.18, 0, 1, 1)
  k.box(0x2f7d3a, 0.08, 0.03, 0.3, 0, 0.1, -0.22, 0, 0.35)
}
function drawWings(k: Kit): void {
  for (const e of [-1, 1]) k.box(0xf2c230, 0.28, 0.03, 0.16, e * 0.2, 0.2, 0, 0, 0, e * 0.15)
}

function vcount(b: Bucket): number {
  let n = 0
  for (const p of b.parts) n += p.geo.index ? p.geo.index.count : p.geo.attributes.position.count
  return n
}

// ── 彩蛋：船头鹦鹉 ────────────────────────────────────────────────────────────

const K_SHIP = rideHeightK('pirateShip')
const PIVY = 17 * K_SHIP
const KEEL = -(PIVY - 1.0)
/** 船尖（船身局部）。 */
const TIP: readonly [number, number] = [12.6, KEEL + 8.4]
/** 起飞后到船头的时长 ≈ 一个满幅周期（下一次同侧最高点正好到）；横穿与回程。 */
const OUT_S = 6.6
const CROSS_S = 1.3
const BACK_S = 4.2
const FLY_S = OUT_S + CROSS_S + BACK_S
const SPOT_TOAST = '船荡到最高处——一只红鹦鹉擦着船头飞了过去'

function mount(ctx: ModCtx): ModInstance {
  const mobile = ctx.tier === 'mobile'
  const edgeDist = pathEdgeDist(ctx.paths ?? getPathQuery())
  const L = planPirateShip(ctx.extra, edgeDist, mobile)
  const own: MldObstacle[] = []
  const sb = new Bucket()
  const lb = mobile ? sb : new Bucket()
  const k = new Kit(sb)
  const lit = lampKit(lb, mobile)

  // 遮阳篷：两张帆（立柱 0..5 = 三排 × 两侧）
  if (L.maze) {
    const P = L.posts
    const POST_H = 3.3
    for (let i = 0; i < P.length; i++) {
      const p = P[i]
      if (!p) continue
      const y = groundHeight(p[0], p[1])
      k.cyl(WOOD_D, 0.11, 0.09, POST_H + 0.25, mobile ? 5 : 6, p[0], y, p[1])
      own.push({ kind: 'circle', x: p[0], z: p[1], r: 0.14, label: MOD_LABEL })
    }
    const m = L.maze
    const yTop = groundHeight(...rectAt(m, m.depth / 2, m.width / 2)) + POST_H
    for (const [s0, s1] of [[0, m.depth / 2], [m.depth / 2, m.depth]] as const) {
      drawSail(k, [rectAt(m, s0 + 0.15, -0.2), rectAt(m, s1 - 0.15, -0.2), rectAt(m, s1 - 0.15, m.width + 0.2), rectAt(m, s0 + 0.15, m.width + 0.2)], yTop)
    }
  }
  // 外沿陈设
  for (const pr of L.props) {
    const [x, z] = pr.at
    const y = groundHeight(x, z)
    if (pr.kind === 'flag') drawFlag(k, lit, x, y, z, pr.ry, mobile)
    else if (pr.kind === 'barrels') drawBarrels(k, x, y, z, pr.ry, mobile)
    else drawBollard(k, x, y, z, pr.ry, mobile)
    own.push({ kind: 'circle', x, z, r: pr.kind === 'barrels' ? 0.7 : 0.25, label: MOD_LABEL })
  }
  // 出口照片取件点（V2 钩子）
  if (L.photo) {
    const [x, z] = L.photo.at
    drawPhoto(k, lit, x, groundHeight(x, z), z, L.photo.ry, mobile)
    own.push({ kind: 'circle', x, z, r: 1.0, label: MOD_LABEL })
  }
  // 鹦鹉：最后画（顶点在静态网格末尾），原点 = 旗杆横档
  const perch = L.perch
  const perchY = perch ? groundHeight(perch[0], perch[1]) + FLAG_H + 0.03 : 0
  let pv0 = 0
  let pw0 = 0
  let pv1 = 0
  if (perch) {
    pv0 = vcount(sb)
    const pk = k.at(perch[0], perchY, perch[1])
    drawParrot(pk, mobile)
    pw0 = vcount(sb)
    drawWings(pk)
    pv1 = vcount(sb)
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
  group.userData.easterEgg = perch ? { x: perch[0], z: perch[1], kind: 'parrot' } : null

  // 鹦鹉动画：改写静态网格末尾那段顶点
  const geo = stat?.geometry ?? null
  const P = geo ? (geo.attributes.position as THREE.BufferAttribute) : null
  const base = P && perch && pv1 > pv0 ? (P.array as Float32Array).slice(pv0 * 3, pv1 * 3) : null
  if (P && base && stat) {
    P.setUsage(THREE.DynamicDrawUsage)
    stat.frustumCulled = false
  }
  const shipY = groundHeight(SHIP_C[0], SHIP_C[1]) + DECK + PIVY
  let flyT = -1
  let toastDone = false
  let prevA = 0
  let prevV = 0
  let seed = 0x2f6e2b1
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return seed / 4294967296
  }
  const from = new THREE.Vector3()
  const p1 = new THREE.Vector3()
  const p2 = new THREE.Vector3()
  const home = new THREE.Vector3(perch?.[0] ?? 0, perchY, perch?.[1] ?? 0)
  const cur = new THREE.Vector3()
  const prev = new THREE.Vector3()
  const toasts: string[] = []
  const arc = (a: THREE.Vector3, b: THREE.Vector3, u: number, h: number, out: THREE.Vector3) => {
    const s = u * u * (3 - 2 * u)
    out.lerpVectors(a, b, s)
    out.y += h * Math.sin(Math.PI * u)
    return out
  }
  const writeParrot = (pos: THREE.Vector3, yaw: number, flap: number) => {
    if (!P || !base) return
    const a = P.array as Float32Array
    const c = Math.cos(yaw)
    const s = Math.sin(yaw)
    for (let i = 0; i < pv1 - pv0; i++) {
      const lx = base[i * 3] - home.x
      let ly = base[i * 3 + 1] - home.y
      const lz = base[i * 3 + 2] - home.z
      if (pv0 + i >= pw0) ly += Math.abs(lx) * flap
      a[(pv0 + i) * 3] = pos.x + lx * c + lz * s
      a[(pv0 + i) * 3 + 1] = pos.y + ly
      a[(pv0 + i) * 3 + 2] = pos.z - lx * s + lz * c
    }
    P.clearUpdateRanges()
    P.addUpdateRange(pv0 * 3, (pv1 - pv0) * 3)
    P.needsUpdate = true
  }
  const takeOff = (ang: number) => {
    // 下一次同侧最高点：船尖世界位置（摆角取本次峰值）
    const side = ang > 0 ? 1 : -1
    const c = Math.cos(ang)
    const s = Math.sin(ang)
    const tx = side * TIP[0]
    const x = tx * c - TIP[1] * s
    const y = tx * s + TIP[1] * c
    from.copy(home)
    p1.set(SHIP_C[0] + x, shipY + y + 1.6, SHIP_C[1] + 5.5)
    p2.set(SHIP_C[0] + x, shipY + y + 2.2, SHIP_C[1] - 5.5)
    flyT = 0
    toastDone = false
  }

  const keys: XZ[] = [SHIP_C]
  if (L.maze) keys.push(rectAt(L.maze, L.maze.depth / 2, L.maze.width / 2))
  if (L.photo) keys.push(L.photo.at)
  const hideM = HIDE_M[ctx.tier]

  return {
    group,
    step(dt, t) {
      const px = ctx.player.x
      const pz = ctx.player.z
      let d = Infinity
      for (const [x, z] of keys) d = Math.min(d, Math.hypot(px - x, pz - z))
      group.visible = d < hideM
      if (!base || !group.visible) return
      // 摆到最高点（角速度变号、摆角 > 52°）偶尔起飞：近处（排队 / 乘坐）一半机会，远处五分之一
      const a = pirateAngle(t)
      const v = (a - prevA) / Math.max(1e-3, dt)
      if (flyT < 0 && prevV * v < 0 && Math.abs(a) > 0.9) {
        const near = Math.hypot(px - SHIP_C[0], pz - SHIP_C[1]) < 30
        if (rnd() < (near ? 0.5 : 0.2)) takeOff(a)
      }
      prevA = a
      prevV = v
      if (flyT < 0) return
      flyT += dt
      prev.copy(cur)
      if (flyT < OUT_S) arc(from, p1, flyT / OUT_S, 6, cur)
      else if (flyT < OUT_S + CROSS_S) {
        arc(p1, p2, (flyT - OUT_S) / CROSS_S, 0.8, cur)
        if (!toastDone && Math.hypot(px - SHIP_C[0], pz - SHIP_C[1]) < 30) {
          toastDone = true
          toasts.push(SPOT_TOAST)
        }
      } else if (flyT < FLY_S) arc(p2, home, (flyT - OUT_S - CROSS_S) / BACK_S, 4, cur)
      else {
        flyT = -1
        writeParrot(home, 0, 0)
        return
      }
      const dx = cur.x - prev.x
      const dz = cur.z - prev.z
      const yaw = Math.hypot(dx, dz) > 1e-4 ? Math.atan2(dx, dz) : 0
      writeParrot(cur, yaw, 0.9 * Math.sin(flyT * 14))
    },
    takeToast: () => toasts.shift() ?? null,
    reset() {
      flyT = -1
      if (base) writeParrot(home, 0, 0)
    },
    dispose() {
      for (let i = ctx.extra.length - 1; i >= 0; i--) if (ctx.extra[i].label === MOD_LABEL) ctx.extra.splice(i, 1)
      for (const m of meshes) m.geometry.dispose()
      group.clear()
    },
  }
}

export const PIRATE_SHIP_CYCLE_S = PIRATE_CYCLE.cycle

const mod: ParkMod = { id: RIDE_ID, flow: { ...flow, unseatPath: shipUnseatPath }, mount }
export default mod
