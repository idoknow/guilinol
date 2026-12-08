/**
 * IDOK-644 欢乐中国城四台设备（rides-v2 报告第二章 + 第四章物理复核）：旋转木马 / 疯狂秋千 / 极限旋转 / 神马影院。
 *
 * 每台：主结构 + 运动件 + 座舱（护杠 / 扶手）+ 站台 / 台阶 / 闸口 + 安全围栏 + 操作亭 + 主题装饰 + 原名招牌（夜亮），
 * 并登记第一视角真实座位（registerSeat，root 局部系眼睛位置，随模型动）。入口闸口朝 spec 的队头、出口闸口朝 spec.exit。
 *
 * 动态件：木马转盘（rig 网格 + 木马实例化，1+1 DC）、秋千（伞冠网格常画不挂 mldRide，远看不「隐身」 + 吊椅实例化）、
 * 极限旋转车盘走大设施骨（rideBone，U 轨 / 支腿 / 秋千瓷柱进常驻层 rideStatic）。夜灯全走 neon / chase / glows，不加 DC。
 * 时钟全取 spec.carouselState / swingState / spinState（与 park.ts 尖叫、atmos 同拍）。
 */
import * as THREE from 'three'
import { MLD_SITES } from '../../../contract.ts'
import { Bucket, Kit } from '../../../kit.ts'
import { getPathQuery } from '../../core/paths.ts'
import { PATTERN_INDEX } from '../../core/types.ts'
import { hipShape, louge, octRoof, paintRoof, palaceLantern, polyShape, type RoofPaint } from '../../kits/chinese.ts'
import { DARK, GOLD, WARM, WHITE, glow, place, shade, sign, signBoard, signH, sinkUnder, win, type ParkBuild, type Place } from '../../kits/legacy.ts'
import { rideBone, rideStatic } from '../../life/rides.ts'
import { registerSeat } from '../../life/seats.ts'
import { CAROUSEL_RIG, CHINA_SPEC, SPIN_RIG, SWING_RIG, carouselState, spinState, swingState } from './spec.ts'
import { chairMatrix, newSwingFrame, swingFrame, swingLayout } from '../../rides/china.swing/kin.ts'
import swingFlow from '../../rides/china.swing/flow.ts'
import { swingSeat } from '../../rides/china.swing/seat.ts'
import spinFlow from '../../rides/china.spin/flow.ts'
import { spinRestPsi, spinSeat } from '../../rides/china.spin/seat.ts'
import shenmaFlow from '../../rides/china.shenma/flow.ts'
import { shenmaSeat } from '../../rides/china.shenma/seat.ts'
import { HALL_BASE } from '../../rides/china.shenma/layout.ts'
import { drawCanopyLace, drawCrown, drawHorseDress, drawMirrorBand, drawPillarDress } from '../../rides/china.carousel/dress.ts'
import { WINDOW_GLASS } from '../../style/night.ts'

const PI = Math.PI
const TAU = PI * 2
const COL_RED = 0xa82420
const MARBLE_W = 0xefece6
const STONE = 0xd9d4c8
const desk = (b: ParkBuild): boolean => b.toon.tier === 'desktop'
const clamp01 = (x: number): number => Math.min(1, Math.max(0, x))
const smooth = (x: number): number => {
  const u = clamp01(x)
  return u * u * (3 - 2 * u)
}
const angDiff = (a: number, b: number): number => Math.atan2(Math.sin(a - b), Math.cos(a - b))

// ── 公共小件 ─────────────────────────────────────────────────────────────

/** 跑马灯珠：共享正四面体（4 △，box 的 1/3；0.15 m 小珠白天看不出棱角、夜里只看亮度）。 */
const TETRA = new THREE.TetrahedronGeometry(1)
function bulb(k: Kit, c: number, r: number, x: number, y: number, z: number): void {
  k.geo(c, TETRA, x, y, z, 0, 0, 0, r, false)
}

function dynamicGeo(draw: (k: Kit) => void): THREE.BufferGeometry | null {
  const bucket = new Bucket()
  draw(new Kit(bucket))
  return bucket.build()
}

/** 动态 rig；flag = park.ts 180 m 外不画（小件）。 */
function rigAt(b: ParkBuild, p: Place, name: string, flag = true): THREE.Group {
  const g = new THREE.Group()
  g.name = name
  g.position.set(p.x, p.y, p.z)
  g.rotation.y = p.ry
  if (flag) g.userData.mldRide = true
  b.root.add(g)
  return g
}

/** Place 局部点 → 园区 root 系（y 为局部高，自动加 p.y）。 */
function toRoot(p: Place, lx: number, ly: number, lz: number, out: THREE.Vector3): THREE.Vector3 {
  const c = Math.cos(p.ry)
  const s = Math.sin(p.ry)
  return out.set(p.x + lx * c + lz * s, p.y + ly, p.z - lx * s + lz * c)
}

function dirRoot(p: Place, dx: number, dy: number, dz: number, out: THREE.Vector3): THREE.Vector3 {
  const c = Math.cos(p.ry)
  const s = Math.sin(p.ry)
  return out.set(dx * c + dz * s, dy, -dx * s + dz * c)
}

/** root 系点 → Place 局部 (lx, lz)。 */
function toLocal(p: Place, x: number, z: number): [number, number] {
  const dx = x - p.x
  const dz = z - p.z
  const c = Math.cos(p.ry)
  const s = Math.sin(p.ry)
  return [dx * c - dz * s, dx * s + dz * c]
}

/**
 * 本设施入口支路（园路图 entrance 节点 ref）由外向里穿过局部半径 R 圈处的方位角（局部 atan2(x, z)）。
 * 支路端点落进放大后的占地时，闸口 / 踏步对准支路，园路就成了闸口到站台的进场步道；找不到返回 null。
 */
function spurBearing(p: Place, ref: string, R: number): number | null {
  const g = getPathQuery().graph
  const n = g.nodes.find(q => q.kind === 'entrance' && q.ref === ref)
  if (!n) return null
  for (const eid of g.adjacency[n.id]) {
    const e = g.edges[eid]
    const pts = (e.a === n.id ? [...e.points].reverse() : e.points).map(q => toLocal(p, q[0], q[1]))
    for (let i = 1; i < pts.length; i++) {
      const [ax, az] = pts[i - 1]
      const [bx, bz] = pts[i]
      const ra = Math.hypot(ax, az)
      const rb = Math.hypot(bx, bz)
      if (ra < R || rb > R) continue
      // 线性插值近似交点（段长 ≤ 十几米、圆半径 ~10 m，误差 < 0.3 m）
      const u = (ra - R) / (ra - rb)
      return Math.atan2(ax + (bx - ax) * u, az + (bz - az) * u)
    }
  }
  return null
}

function attraction(id: string): { entrance: readonly [number, number]; exit: readonly [number, number] } {
  const a = CHINA_SPEC.attractions.find(x => x.id === id)
  if (!a) throw new Error(`[china] 无项目 ${id}`)
  return { entrance: [a.entrance[0], a.entrance[1]], exit: [a.exit[0], a.exit[1]] }
}

interface FenceStyle {
  readonly post: number
  readonly panel: number
  readonly rail: number
  /** 栏高（扶手顶）。 */
  readonly h: number
}

/**
 * 栏板式安全栅（立柱 + 栏板 + 扶手）沿折线；gates = [x, z, 半宽]（局部），段中点落在闸口内就断开，断口两侧立高门柱。
 * 栏板 / 扶手走 cloth 桶双面平面（各 2 △ / 段，省掉 box 的 12 △）；rail = false 时不画扶手（移动档）。
 */
function fencePath(k: Kit, panel: Kit, pts: readonly (readonly [number, number])[], closed: boolean, y: number, f: FenceStyle, segLen: number, gates: readonly (readonly [number, number, number])[], rail = true): void {
  const inGate = (x: number, z: number) => gates.some(([gx, gz, hw]) => Math.hypot(x - gx, z - gz) < hw)
  const n = closed ? pts.length : pts.length - 1
  for (let e = 0; e < n; e++) {
    const [ax, az] = pts[e]
    const [bx, bz] = pts[(e + 1) % pts.length]
    const len = Math.hypot(bx - ax, bz - az)
    const m = Math.max(1, Math.round(len / segLen))
    const ry = Math.atan2(-(bz - az), bx - ax)
    for (let i = 0; i < m; i++) {
      const x0 = ax + ((bx - ax) * i) / m
      const z0 = az + ((bz - az) * i) / m
      const x1 = ax + ((bx - ax) * (i + 1)) / m
      const z1 = az + ((bz - az) * (i + 1)) / m
      const mx = (x0 + x1) / 2
      const mz = (z0 + z1) / 2
      if (inGate(mx, mz)) continue
      const l = len / m
      panel.plane(f.panel, l, f.h - 0.2, mx, y + 0.1 + (f.h - 0.2) / 2, mz, ry)
      if (rail) panel.plane(f.rail, l + 0.04, 0.1, mx, y + f.h, mz, ry)
      const gateA = inGate(ax + ((bx - ax) * (i - 0.5)) / m, az + ((bz - az) * (i - 0.5)) / m)
      const gateB = inGate(ax + ((bx - ax) * (i + 1.5)) / m, az + ((bz - az) * (i + 1.5)) / m)
      k.block(f.post, 0.17, f.h + (gateA ? 0.35 : 0.08), 0.17, x0, y, z0, ry)
      if (gateA) k.cone(COL_RED, 0.16, 0.3, 4, x0, y + f.h + 0.35, z0, ry + PI / 4)
      if (gateB) {
        k.block(f.post, 0.17, f.h + 0.35, 0.17, x1, y, z1, ry)
        k.cone(COL_RED, 0.16, 0.3, 4, x1, y + f.h + 0.35, z1, ry + PI / 4)
      }
    }
  }
}

function ringPts(r: number, segLen: number): [number, number][] {
  const n = Math.max(8, Math.round((TAU * r) / segLen))
  const out: [number, number][] = []
  for (let i = 0; i < n; i++) out.push([Math.sin((i / n) * TAU) * r, Math.cos((i / n) * TAU) * r])
  return out
}

/** 操作亭：墙身 + 三面玻璃窗带（neon，夜亮）+ 后门 + 小庑殿顶；正面 = 局部 +z。 */
function booth(p: Place, x: number, y: number, z: number, ry: number, w: number, d: number, h: number, wall: number, roof: RoofPaint): void {
  const k = p.k.at(x, y, z, ry)
  k.block(wall, w, h, d, 0, 0, 0)
  k.block(0xe8e2d4, w + 0.12, 0.12, d + 0.12, 0, h, 0)
  k.block(0x3a3a3e, w + 0.06, 0.16, d + 0.06, 0, 0, 0)
  const n = p.neon.at(x, y, z, ry)
  n.plane(WINDOW_GLASS, w - 0.5, 0.75, 0, h * 0.64, d / 2 + 0.02)
  for (const e of [-1, 1]) n.plane(WINDOW_GLASS, d - 0.5, 0.75, e * (w / 2 + 0.02), h * 0.64, 0, (e * PI) / 2)
  k.box(0x6a2a20, 0.72, 1.9, 0.05, 0, 0.95, -d / 2 - 0.02)
  k.box(0x3a3a3e, w - 0.3, 0.06, 0.4, 0, h * 0.64 - 0.42, d / 2 + 0.2)
  paintRoof(k, { ...hipShape(w + 0.7, d + 0.7, Math.max(0.3, w - d)), h: 0.7, curl: 0.22, flare: 0.15, thick: 0.1, rows: 1, cols: 3 }, roof, 0, h + 0.12, 0)
}

const BOOTH_ROOF: RoofPaint = { tile: 0x1e7a66, under: 0xc8502e, ridge: GOLD }

/** 台阶（局部 a 方位，自半径 r0 向外 n 级，每级 rise × run）。 */
function radialSteps(k: Kit, c: number, a: number, r0: number, top: number, n: number, w: number): void {
  const run = 0.34
  for (let i = 0; i < n; i++) {
    const h = (top * (n - i)) / (n + 1)
    const r = r0 + run * (i + 0.5)
    k.block(c, w, h + 0.2, run, Math.sin(a) * r, -0.2, Math.cos(a) * r, a)
  }
}

// ── 旋转木马（民俗广场 · 中式八角双檐亭） ─────────────────────────────────────────

const CAROUSEL_ROOF: RoofPaint = { tile: 0x1e7a66, under: 0x9a2a5a, ridge: GOLD }
const CAROUSEL_TOP: RoofPaint = { tile: 0x166858, under: 0x9a2a5a, ridge: 0xb52a24 }
const PURPLE = 0x8a2452
/** 木马底色（白 / 奶油 / 粉 / 浅蓝），实例色 × 顶点色。 */
const HORSE_TINT = [0xffffff, 0xfff0d6, 0xffd2e2, 0xd2e8ff] as const

/** 八边形（角在 (i+0.5)/8，与 cyl ry = π/8 对齐）边上均布 per 颗跑马灯，外推 out 米。 */
function octChase(p: Place, r: number, y: number, per: number, out: number, color: number): void {
  const ch = p.chase
  const corner = (j: number): [number, number] => {
    const a = ((j + 0.5) / 8) * TAU
    return [Math.sin(a) * r, Math.cos(a) * r]
  }
  let n = 0
  for (let j = 0; j < 8; j++) {
    const [ax, az] = corner(j)
    const [bx, bz] = corner(j + 1)
    const na = ((j + 1) / 8) * TAU
    for (let i = 0; i < per; i++) {
      const f = (i + 0.5) / per
      ch.phase = n++ / (8 * per)
      bulb(ch, color, 0.13, ax + (bx - ax) * f + Math.sin(na) * out, y, az + (bz - az) * f + Math.cos(na) * out)
    }
  }
  ch.phase = 0
}

/** 旋转木马的一个座位：第 i 匹马（horse = 骑马上）或它旁边的站位；r / a = 转盘局部半径 / 俯视角（atan2(x, z)）。 */
export interface CarouselSpot {
  readonly i: number
  readonly horse: boolean
  readonly r: number
  readonly a: number
}

/**
 * 座位表（本批 slot → 位，spec capacity 40）：先马（外圈优先，外圈往外看最敞），再同圈两马正中站位，
 * 再马内侧 0.6 m / 外侧 0.7 m 站位（扶杆站在转盘上，只移动档用）。桌面 24 马 + 24 马间 = 48，移动 10 × 4 = 40：同班不叠人。
 * rings = [[半径, 匹数], …]，马角 = (i + (r > 5 ? 0 : 0.5)) / n（与 carousel() 摆马同式）。
 */
export function carouselSeatSpots(rings: readonly (readonly [number, number])[], desk: boolean): CarouselSpot[] {
  const horses: { r: number; a: number; n: number }[] = []
  for (const [r, n] of rings) for (let i = 0; i < n; i++) horses.push({ r, a: ((i + (r > 5 ? 0 : 0.5)) / n) * TAU, n })
  const order = horses.map((_, i) => i).sort((a, c) => horses[c].r - horses[a].r || a - c)
  const out: CarouselSpot[] = order.map(i => ({ i, horse: true, r: horses[i].r, a: horses[i].a }))
  for (const i of order) out.push({ i, horse: false, r: horses[i].r, a: horses[i].a + PI / horses[i].n })
  if (!desk) for (const dr of [-0.6, 0.7]) for (const i of order) out.push({ i, horse: false, r: horses[i].r + dr, a: horses[i].a })
  return out
}

/**
 * 报告推荐：Ø20 汉白玉圆台 + 白石栏（r 9.9）+ 8 根朱红柱（r 7.8）+ 八角雕花镜柱芯 + 孔雀绿 / 紫红双檐 + 金葫芦宝顶（≈ 13 m）；
 * 转盘 Ø14 三圈木马（曲柄起伏）+ 金杆 + 转冠掠梁 / 镶边板。运转：10 s 上下客 → 18 s 起转 → 46 s 匀速 3.2 rpm → 16 s 停。
 */
export function carousel(b: ParkBuild): void {
  const s = MLD_SITES.carousel
  const p = place(b, 'china', s.x, s.z, 0)
  const k = p.k
  const D = desk(b)
  const q = PI / 8
  const at = attraction('china.carousel')
  const [ix, iz] = toLocal(p, at.entrance[0], at.entrance[1])
  const [ox, oz] = toLocal(p, at.exit[0], at.exit[1])
  const aIn = Math.atan2(ix, iz)
  const aOut = Math.atan2(ox, oz)
  const DECK = 0.45
  const RIM = s.r - 0.05

  // 汉白玉圆台 + 金线 + 进 / 出口两级踏步
  const base = k.at()
  base.pat = PATTERN_INDEX.ashlar
  base.cyl(STONE, RIM, RIM + 0.05, DECK + 0.2, 32, 0, -0.2, 0)
  k.cyl(GOLD, RIM + 0.02, RIM + 0.02, 0.06, 32, 0, DECK - 0.1, 0, 0, 0, 0, true)
  for (const a of [aIn, aOut]) radialSteps(k, STONE, a, RIM + 0.05, DECK, 2, 2.8)
  // 白石栏（r 9.75，高 1.15）：进 / 出口断开
  fencePath(k, p.cloth, ringPts(RIM - 0.2, D ? 3.0 : 3.4), true, DECK, { post: MARBLE_W, panel: 0xf4f1ea, rail: GOLD, h: 1.15 }, D ? 3.0 : 3.4, [
    [Math.sin(aIn) * (RIM - 0.2), Math.cos(aIn) * (RIM - 0.2), 1.3],
    [Math.sin(aOut) * (RIM - 0.2), Math.cos(aOut) * (RIM - 0.2), 1.15],
  ], D)
  if (D) {
    // M4 100×：进 / 出口踏步红毯 + 金压鼻 + 台面红毯跑道 + 围栏柱鎏金铜帽 + 台基裙脚灯带
    for (const a of [aIn, aOut]) {
      for (let i = 0; i < 2; i++) {
        const h = (DECK * (2 - i)) / 3
        const r = RIM + 0.05 + 0.34 * (i + 0.5)
        const t = k.at(Math.sin(a) * r, 0, Math.cos(a) * r, a)
        t.box(0x9e1f24, 2.3, 0.03, 0.3, 0, h + 0.015, 0)
        t.box(GOLD, 2.3, 0.035, 0.05, 0, h + 0.02, 0.15)
      }
      const rm = (RIM - 0.2 + 7.0) / 2
      const t = k.at(Math.sin(a) * rm, 0, Math.cos(a) * rm, a)
      t.plane(0x9e1f24, 2.2, RIM - 7.2, 0, DECK + 0.012, 0, 0, -PI / 2)
      for (const e of [-1, 1]) t.plane(GOLD, 0.06, RIM - 7.2, e * 1.13, DECK + 0.014, 0, 0, -PI / 2)
    }
    // 鎏金铜帽 + 宝珠（与 fencePath 立柱同位；闸口高柱已有红顶，跳过）
    const gp = ringPts(RIM - 0.2, 3.0)
    const gates: readonly (readonly [number, number, number])[] = [
      [Math.sin(aIn) * (RIM - 0.2), Math.cos(aIn) * (RIM - 0.2), 1.3],
      [Math.sin(aOut) * (RIM - 0.2), Math.cos(aOut) * (RIM - 0.2), 1.15],
    ]
    const inG = (x: number, z: number) => gates.some(([gx, gz, hw]) => Math.hypot(x - gx, z - gz) < hw)
    for (let e = 0; e < gp.length; e++) {
      const [ax, az] = gp[e]
      const [bx, bz] = gp[(e + 1) % gp.length]
      const len = Math.hypot(bx - ax, bz - az)
      const m = Math.max(1, Math.round(len / 3.0))
      const ry = Math.atan2(-(bz - az), bx - ax)
      for (let i = 0; i < m; i++) {
        const x0 = ax + ((bx - ax) * i) / m
        const z0 = az + ((bz - az) * i) / m
        const mx = ax + ((bx - ax) * (i + 0.5)) / m
        const mz = az + ((bz - az) * (i + 0.5)) / m
        if (inG(mx, mz) || inG(ax + ((bx - ax) * (i - 0.5)) / m, az + ((bz - az) * (i - 0.5)) / m)) continue
        const t = k.at(x0, DECK, z0, ry)
        t.cyl(GOLD, 0.11, 0.09, 0.1, 6, 0, 1.15, 0, 0, 0, 0, true)
        t.geo(GOLD, TETRA, 0, 1.3, 0, 0, 0, 0, 0.07, false)
      }
    }
    p.neon.cyl(0xffd9a0, RIM + 0.06, RIM + 0.06, 0.07, 32, 0, -0.08, 0, 0, 0, 0, true)
  }

  // 中心八角雕花镜柱芯（外接 Ø3.4 × 5.2）：8 面金框镜板（neon = 夜亮、白天微亮）
  k.cyl(0xb52a24, 1.8, 1.7, 5.4, 8, 0, DECK, 0, q, 0, 0, true)
  k.cyl(GOLD, 1.86, 1.86, 0.22, 8, 0, DECK + 0.1, 0, q, 0, 0, true)
  k.cyl(GOLD, 1.76, 1.76, 0.22, 8, 0, DECK + 5.0, 0, q, 0, 0, true)
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU
    const r = 1.75 * Math.cos(PI / 8)
    if (D) k.plane(GOLD, 0.98, 2.1, Math.sin(a) * (r + 0.04), DECK + 2.9, Math.cos(a) * (r + 0.04), a)
    p.neon.plane(i % 2 ? 0xfff0c8 : 0xffe0a0, 0.78, 1.8, Math.sin(a) * (r + 0.06), DECK + 2.9, Math.cos(a) * (r + 0.06), a)
  }
  drawPillarDress(k, DECK, !D)

  // 8 根朱红承重柱（r 7.8）：石础 + 金柱头 + 柱外挂六角宫灯
  const COLR = 7.8
  const COL_TOP = DECK + 5.4
  for (let i = 0; i < 8; i++) {
    const a = q + (i * PI) / 4
    const x = Math.sin(a) * COLR
    const z = Math.cos(a) * COLR
    if (D) k.block(MARBLE_W, 0.72, 0.32, 0.72, x, DECK, z, a)
    k.cyl(COL_RED, 0.22, 0.2, 5.08, D ? 8 : 6, x, DECK + 0.32, z, 0, 0, 0, true)
    k.block(GOLD, 0.58, 0.24, 0.58, x, COL_TOP - 0.24, z, a)
    if (D && i % 2 === 0) {
      const lx = Math.sin(a) * (COLR + 0.42)
      const lz = Math.cos(a) * (COLR + 0.42)
      k.box(DARK, 0.06, 0.06, 0.46, Math.sin(a) * (COLR + 0.2), COL_TOP - 0.9, Math.cos(a) * (COLR + 0.2), a)
      palaceLantern(p, lx, COL_TOP - 1.55, lz, 0.85, 0xff6b4a)
    } else glow(p, Math.sin(a) * (COLR + 0.4), COL_TOP - 1.4, Math.cos(a) * (COLR + 0.4), 0xff8a50, 0.9)
  }
  // 额枋：紫红枋 + 金线 + 青绿彩画带（8 面）
  for (let i = 0; i < 8; i++) {
    const a = ((i + 1) * PI) / 4
    const r = COLR * Math.cos(PI / 8)
    const w = 2 * COLR * Math.sin(PI / 8)
    k.box(PURPLE, w, 0.5, 0.26, Math.sin(a) * r, COL_TOP - 0.25, Math.cos(a) * r, a)
    if (D) k.box(0x2a8a7a, w, 0.22, 0.28, Math.sin(a) * r, COL_TOP - 0.62, Math.cos(a) * r, a)
    for (const e of [0.15, -0.15]) k.plane(GOLD, w, 0.06, Math.sin(a) * (r + e), COL_TOP - 0.47, Math.cos(a) * (r + e), e > 0 ? a : a + PI)
  }
  // 天花（底面朝下）+ 放射灯带（#F4C97A）
  k.cyl(0x5a1a3a, 8.15, 8.15, 0.18, 8, 0, COL_TOP, 0, q)
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU
    p.neon.plane(0xf4c97a, 0.09, 5.6, Math.sin(a) * 4.75, COL_TOP - 0.04, Math.cos(a) * 4.75, a, PI / 2)
  }
  p.neon.cyl(0xffe2a8, 7.95, 7.95, 0.12, 8, 0, COL_TOP - 0.55, 0, q, 0, 0, true)

  // 下檐孔雀绿 → 紫红鼓（两面「旋转木马」）→ 上檐攒尖 + 金葫芦
  paintRoof(k, { ...polyShape(9.7, 8), h: 1.9, curl: 0.62, flare: 0.4, thick: 0.24, tMax: 0.42, rows: 2, cols: 4 }, CAROUSEL_ROOF, 0, COL_TOP, 0)
  drawCanopyLace(k, 9.7, COL_TOP, !D)
  if (D) {
    // M4 100×：檐口 16 面拱形鎏金框彩绘镜板带 + 16 根放射金边伞骨
    drawMirrorBand(k, p.neon, 9.7, COL_TOP - 0.82, false)
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * TAU
      k.beam(GOLD, new THREE.Vector3(Math.sin(a) * 8.1, COL_TOP - 0.1, Math.cos(a) * 8.1), new THREE.Vector3(Math.sin(a) * 9.55, COL_TOP - 0.26, Math.cos(a) * 9.55), 0.07, 0.09)
    }
  }
  const DRUM_Y = COL_TOP + 0.45
  k.cyl(PURPLE, 5.35, 5.35, 2.1, 8, 0, DRUM_Y, 0, q, 0, 0, true)
  k.cyl(GOLD, 5.42, 5.42, 0.12, 8, 0, DRUM_Y + 2.04, 0, q, 0, 0, true)
  k.cyl(GOLD, 5.42, 5.42, 0.1, 8, 0, DRUM_Y + 0.05, 0, q, 0, 0, true)
  const fr = 5.35 * Math.cos(q)
  for (let i = 0; i < 8; i++) {
    if (i === 0 || i === 4) continue
    const a = (i / 8) * TAU
    if (D) k.plane(GOLD, 2.6, 1.3, Math.sin(a) * (fr + 0.03), DRUM_Y + 1.05, Math.cos(a) * (fr + 0.03), a)
    p.neon.plane(i % 2 ? 0x7fd0c0 : 0xffc890, 2.3, 1.05, Math.sin(a) * (fr + 0.05), DRUM_Y + 1.05, Math.cos(a) * (fr + 0.05), a)
  }
  const topY = octRoof(k, 7.1, 3.5, 0.8, CAROUSEL_TOP, 0, DRUM_Y + 2.1, 0, 8, GOLD)
  drawCrown(k, p.neon, topY, !D)
  sign(p, 'carousel', 3.0, 0, DRUM_Y + 1.05, fr + 0.06)
  sign(p, 'carousel', 3.0, 0, DRUM_Y + 1.05, -fr - 0.06, PI)

  // 夜：檐口 / 鼓顶跑马灯 + 棚内暖光
  octChase(p, 9.6, COL_TOP - 0.05, 3, 0, 0xffe49e)
  if (D) octChase(p, 5.35, DRUM_Y + 2.0, 2, 0.08, 0xffd070)
  else p.neon.cyl(0xffd070, 5.45, 5.45, 0.1, 8, 0, DRUM_Y + 1.98, 0, q, 0, 0, true)
  glow(p, 0, 3.4, 0, WARM, 3.2)

  // 操作亭（站台外环，进口左侧两柱之间，面朝转盘）
  const ab = aIn - 0.62
  booth(p, Math.sin(ab) * 8.85, DECK, Math.cos(ab) * 8.85, ab + PI, 1.9, 1.25, 2.3, 0xf2ead8, BOOTH_ROOF)
  shade(p, 21, 21)
  b.clear.push({ x: s.x, z: s.z, r: s.r + 1.5 })

  // ── 转盘（动态）：盘面 + 紫红围裙 + 16 掠梁 + 镶边板 + 金杆；木马实例化（曲柄起伏）
  const rings: readonly (readonly [number, number])[] = D ? [[3.3, 6], [4.75, 8], [6.15, 10]] : [[5.6, 10]]
  const HORSE_Y = 1.52
  const horses: { r: number; a: number }[] = []
  for (const [r, n] of rings) for (let i = 0; i < n; i++) horses.push({ r, a: ((i + (r > 5 ? 0 : 0.5)) / n) * TAU })
  const SWEEP_Y = COL_TOP - 0.5
  const rotorGeo = dynamicGeo(r => {
    const ns = D ? 16 : 8
    r.cyl(0xc9a878, 7.0, 7.0, 0.16, D ? 24 : 16, 0, DECK, 0)
    r.cyl(PURPLE, 7.03, 7.03, 0.14, D ? 24 : 16, 0, DECK + 0.01, 0, 0, 0, 0, true)
    for (let i = 0; i < ns; i++) {
      const a = (i / ns) * TAU
      r.box(GOLD, 0.1, 0.14, 5.2, Math.sin(a) * 4.4, SWEEP_Y, Math.cos(a) * 4.4, a)
      const am = ((i + 0.5) / ns) * TAU
      const rr = 7.0 * Math.cos(PI / ns)
      const bw = 2 * 7.0 * Math.sin(PI / ns) + 0.04
      // 镶边板：内外两面（外看招牌色、马背上抬头看内面），省掉 box 侧边
      for (const e of [0.02, -0.02]) r.plane(i % 2 ? 0xd94a3a : 0x2a8a7a, bw, 0.5, Math.sin(am) * (rr + e), SWEEP_Y - 0.3, Math.cos(am) * (rr + e), e > 0 ? am : am + PI)
    }
    for (const h of horses) {
      const fx = Math.cos(h.a)
      const fz = -Math.sin(h.a)
      const px = Math.sin(h.a) * h.r + fx * 0.14
      const pz = Math.cos(h.a) * h.r + fz * 0.14
      r.cyl(GOLD, 0.032, 0.032, SWEEP_Y - DECK - 0.16, 4, px, DECK + 0.16, pz, PI / 4, 0, 0, true)
      // 金杆螺旋节环（桌面 3 / 移动 2，交错 45° 成螺旋节点）
      const nodes = D ? [0.7, 1.7, 2.7] : [0.9, 2.1]
      nodes.forEach((dy, j) => r.cyl(GOLD, 0.055, 0.055, 0.07, 4, px, DECK + dy, pz, j % 2 ? 0 : PI / 4, 0, 0, true))
    }
  })
  // 木马（局部 +x = 前进方向）：桌面档 100× 精雕骏马（圆胸桶腹 / 拱颈 / 耳吻 / 鬃尾 / 四蹄腾跃金蹄铁），
  // 移动档保留六块 + 鬃尾轻量体；鞍鞯马镫由 drawHorseDress 分档绘制。
  const horseGeo = dynamicGeo(h => {
    const W = 0xf6f2ea
    const MANE = 0xe0b04a
    const SADDLE = 0xd8452f
    if (D) {
      // 桶腹 / 胸 / 臀（椭球曲面）
      h.ball(W, 0.3, -0.02, 0, 0, 8, 5, 1.0, 1.75, 0.62)
      h.ball(W, 0.24, 0.4, 0.06, 0, 6, 4, 1.15, 1.0, 0.8)
      h.ball(W, 0.27, -0.42, 0.05, 0, 6, 4, 1.05, 1.1, 0.78)
      // 拱颈两段（下粗上细，前倾上扬）
      h.cyl(W, 0.16, 0.11, 0.46, 6, 0.44, 0.1, 0, 0, 0, -0.62, true)
      h.cyl(W, 0.115, 0.085, 0.34, 6, 0.6, 0.4, 0, 0, 0, -0.28, true)
      // 头 / 吻 / 双耳 / 眼
      h.box(W, 0.36, 0.2, 0.17, 0.8, 0.74, 0, 0, 0, -0.42)
      h.box(W, 0.2, 0.13, 0.13, 0.97, 0.62, 0, 0, 0, -0.5)
      for (const z of [-0.055, 0.055]) h.cone(W, 0.045, 0.14, 4, 0.7, 0.84, z)
      h.plane(0x2a2622, 0.05, 0.05, 0.8, 0.78, 0.088)
      h.plane(0x2a2622, 0.05, 0.05, 0.8, 0.78, -0.088, PI)
      // 波浪鬃毛（沿颈脊四绺）+ 额发 + 长尾两绺
      h.box(MANE, 0.1, 0.22, 0.06, 0.52, 0.34, 0, 0, 0, -0.75)
      h.box(MANE, 0.09, 0.2, 0.06, 0.62, 0.52, 0, 0, 0, -0.45)
      h.box(MANE, 0.09, 0.18, 0.06, 0.68, 0.68, 0, 0, 0, -0.15)
      h.box(MANE, 0.08, 0.14, 0.05, 0.72, 0.82, 0, 0, 0, 0.25)
      h.box(MANE, 0.09, 0.34, 0.08, -0.68, -0.02, 0, 0, 0, -0.55)
      h.box(MANE, 0.08, 0.3, 0.07, -0.78, -0.26, 0, 0, 0, -0.95)
      // 四肢腾跃（大腿 + 小腿折线）+ 深色蹄 + 鎏金蹄铁
      const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z)
      const leg = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, hx: number, hy: number, z: number) => {
        h.beam(W, a, b, 0.12, 0.13)
        h.beam(W, b, c, 0.09, 0.1)
        h.box(0x3a3230, 0.11, 0.09, 0.11, hx, hy, z)
        h.box(GOLD, 0.12, 0.03, 0.12, hx, hy - 0.055, z)
      }
      leg(V(0.38, -0.08, 0.09), V(0.58, -0.36, 0.09), V(0.86, -0.5, 0.09), 0.88, -0.53, 0.09)
      leg(V(0.36, -0.08, -0.09), V(0.46, -0.38, -0.09), V(0.28, -0.52, -0.09), 0.26, -0.55, -0.09)
      leg(V(-0.4, -0.06, 0.09), V(-0.6, -0.32, 0.09), V(-0.88, -0.44, 0.09), -0.9, -0.47, 0.09)
      leg(V(-0.38, -0.06, -0.09), V(-0.46, -0.36, -0.09), V(-0.3, -0.5, -0.09), -0.28, -0.53, -0.09)
    } else {
      h.box(W, 1.12, 0.44, 0.34, 0, 0, 0)
      h.box(W, 0.3, 0.64, 0.26, 0.52, 0.34, 0, 0, 0, -0.5)
      h.box(W, 0.5, 0.24, 0.22, 0.82, 0.66, 0, 0, 0, -0.32)
      h.box(MANE, 0.09, 0.66, 0.07, 0.42, 0.43, 0, 0, 0, -0.5)
      h.box(MANE, 0.08, 0.5, 0.08, -0.66, -0.07, 0, 0, 0, -0.46)
      h.box(SADDLE, 0.46, 0.1, 0.42, -0.1, 0.27, 0)
      h.box(W, 0.1, 0.66, 0.28, 0.44, -0.42, 0, 0, 0, 0.55)
      h.box(W, 0.1, 0.66, 0.28, -0.44, -0.42, 0, 0, 0, -0.5)
    }
    drawHorseDress(h, D)
  })
  const rig = rigAt(b, p, 'mld-china-carousel')
  const turn = new THREE.Group()
  rig.add(turn)
  b.addMesh(rotorGeo, b.toon.slot('toon', rotorGeo), { name: 'mld-china-carousel-rotor', cast: true, parent: turn })
  if (horseGeo) {
    const inst = new THREE.InstancedMesh(horseGeo, b.toon.slot('toon', horseGeo), horses.length)
    inst.name = 'mld-china-carousel-horses'
    inst.castShadow = true
    inst.frustumCulled = false
    inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    const col = new THREE.Color()
    horses.forEach((_, i) => inst.setColorAt(i, col.setHex(HORSE_TINT[(i * 7) % HORSE_TINT.length])))
    turn.add(inst)
    const m = new THREE.Matrix4()
    const pose = (crank: number) => {
      horses.forEach((h, i) => {
        m.makeRotationY(h.a)
        m.setPosition(Math.sin(h.a) * h.r, HORSE_Y + CAROUSEL_RIG.bobA * Math.sin(crank + (i % 2 ? PI : 0)), Math.cos(h.a) * h.r)
        inst.setMatrixAt(i, m)
      })
      inst.instanceMatrix.needsUpdate = true
    }
    pose(0)
    b.animators.push(t => {
      const st = carouselState(t)
      turn.rotation.y = st.angle
      pose(st.crank)
    })
  } else b.animators.push(t => {
    turn.rotation.y = carouselState(t).angle
  })

  // 座位表见 carouselSeatSpots；马上：眼 = 鞍面 + 0.8、鞍心后 0.18、往外 0.15：金杆（马心前 0.14）离眼 ≈ 0.45 m、
  // 偏视线内侧，正前方不挡；视线放平，马头只占画面下沿。眼随转盘 + 曲柄起伏，朝前进方向；站位不起伏（眼 = 盘面 + 1.6）。
  const spots = carouselSeatSpots(rings, D)
  registerSeat(b, 'china.carousel', (t, seat, fwd, ctx) => {
    const k = Math.max(0, Math.floor(ctx?.slot ?? 0))
    const sp = spots[k % spots.length]
    const st = carouselState(t)
    const A = p.ry + st.angle + sp.a
    const c = Math.cos(A)
    const sn = Math.sin(A)
    const onHorse = sp.horse
    const y = onHorse ? HORSE_Y + CAROUSEL_RIG.bobA * Math.sin(st.crank + (sp.i % 2 ? PI : 0)) + 0.32 + 0.8 : DECK + 0.16 + 1.6
    const r = sp.r + (onHorse ? 0.15 : 0)
    const back = onHorse ? 0.28 : 0
    seat.set(p.x + r * sn - back * c, p.y + y, p.z + r * c + back * sn)
    fwd.set(c, 0.02, -sn)
    if (ctx && !onHorse) ctx.pose = 'stand'
    return true
  })
}

// ── 疯狂秋千（波浪秋千：青花瓷柱 + 升降倾斜伞冠 + 48 吊椅） ────────────────────────────

const SW_RED = 0xd63228
const SW_YEL = 0xf4c430
const COBALT = 0x1d4e89
const PORC = 0xf5f7fa
/** 斗椅实例色（官网款）：粉 / 绿 / 橙 / 紫 / 黄 / 天蓝。 */
const SWING_TINT = [0xf06aa0, 0x7cc44e, 0xf5a02a, 0x9a72dc, 0xf4cc3a, 0x56b4ea] as const

/**
 * 报告：底座围裙 Ø15.8 + 青花瓷主柱（Ø2.8→2.2）+ 红底黄放射纹伞底 / 橙黄裙围 Ø12.4 + 粉蓝莲瓣伞顶 Ø13.6 + 哪吒风火轮宝顶；
 * 外圈 32 / 内圈 16 吊椅（红座黄背 + 金 T 杆）。运转（第四章）：升冠 → 0→6.5→8.1 rpm → 满速伞冠 12° 倾斜逆向进动 → 减速 → 阻尼回摆 → 降冠。
 */
export function swing(b: ParkBuild): void {
  const s = MLD_SITES.swing
  const p = place(b, 'china', s.x, s.z, 0)
  const k = p.k
  const D = desk(b)
  const at = attraction('china.swing')
  const [ix, iz] = toLocal(p, at.entrance[0], at.entrance[1])
  const [ox, oz] = toLocal(p, at.exit[0], at.exit[1])
  const aOut = Math.atan2(ox, oz)
  const { hubY, chainL: L } = SWING_RIG
  const PLAT = 0.6
  const PR = 7.9
  const FR = s.r - 0.2
  // 入口支路（园路图端点在站台沿）斜穿进围栏：闸口对准支路穿栅处、进口踏步对准支路上台处，园路即进场步道
  const aGate = spurBearing(p, 'swing', FR) ?? Math.atan2(ix, iz)
  const aIn = spurBearing(p, 'swing', PR) ?? aGate

  // 底座围裙（红 + 金云纹带）+ 石面站台 + 进 / 出口踏步
  const sg = D ? 32 : 20
  k.cyl(0xb8292f, PR, PR, PLAT, sg, 0, 0, 0)
  k.cyl(0xe6b84c, PR + 0.03, PR + 0.03, 0.16, sg, 0, PLAT - 0.3, 0, 0, 0, 0, true)
  k.cone(0xcfc8ba, PR - 0.15, 0.05, sg, 0, PLAT, 0)
  for (const a of [aIn, aOut]) radialSteps(k, STONE, a, PR, PLAT, 2, 2.4)
  // 白石柱 + 朱红栏芯安全栅（r 10.1）；进口断开 = 支路全宽
  fencePath(k, p.cloth, ringPts(FR, D ? 2.8 : 3.6), true, 0, { post: MARBLE_W, panel: COL_RED, rail: GOLD, h: 1.18 }, D ? 2.8 : 3.6, [
    [Math.sin(aGate) * FR, Math.cos(aGate) * FR, 1.7],
    [Math.sin(aOut) * FR, Math.cos(aOut) * FR, 1.15],
  ], D)
  // 操作亭（站台外、栅内地面，两闸口之间远侧：外张 + 倾斜最低吊椅 ≈ 3.1 m 高于亭顶 2.9 m）
  const mid = aGate + angDiff(aOut, aGate) / 2 + PI
  booth(p, Math.sin(mid) * 8.95, 0, Math.cos(mid) * 8.95, mid + PI, 2.0, 1.3, 2.05, 0xf4f1ea, BOOTH_ROOF)
  signBoard(p, 'swing', 2.6, Math.sin(aGate + 0.3) * (FR - 0.5), Math.cos(aGate + 0.3) * (FR - 0.5), 1.35, aGate + 0.3)

  // 青花瓷主柱（常驻层：远看伞冠不悬空）
  const st = p.k.on(rideStatic(b))
  st.cyl(PORC, 1.4, 1.1, hubY - 0.1 - PLAT, 12, 0, PLAT, 0)
  for (const [y, h] of [[0.75, 0.35], [2.6, 0.22], [4.3, 0.3], [5.55, 0.45]] as const) st.cyl(COBALT, 1.38 - y * 0.05, 1.37 - y * 0.05, h, 12, 0, PLAT + y, 0, 0, 0, 0, true)
  if (D) for (let i = 0; i < 6; i++) {
    const a = (i / 6) * TAU + 0.26
    st.plane(COBALT, 0.55, 1.1, Math.sin(a) * 1.32, PLAT + 1.9, Math.cos(a) * 1.32, a, -0.05)
    st.plane(COBALT, 0.42, 0.8, Math.sin(a + 0.52) * 1.235, PLAT + 3.5, Math.cos(a + 0.52) * 1.235, a + 0.52, -0.05)
  }
  st.cyl(GOLD, 1.16, 1.16, 0.14, 12, 0, hubY - 0.24, 0)
  // 夜：台沿跑马灯 + 柱顶暖光环
  const ch = p.chase
  const nb = D ? 32 : 16
  for (let i = 0; i < nb; i++) {
    const a = (i / nb) * TAU
    ch.phase = i / nb
    bulb(ch, 0xffe08a, 0.13, Math.sin(a) * (PR + 0.08), PLAT - 0.12, Math.cos(a) * (PR + 0.08))
  }
  ch.phase = 0
  p.neon.cyl(0xfff0c8, 1.2, 1.2, 0.1, 12, 0, hubY - 0.32, 0, 0, 0, 0, true)
  glow(p, 0, hubY + 1.5, 0, 0xffd8a0, 4.0)
  shade(p, 20, 20)
  b.clear.push({ x: s.x, z: s.z, r: s.r + 1.5 })

  // ── 伞冠（常画，局部原点 = 轮毂）：升降管 + 红底黄放射伞底 + 橙黄裙围 + 莲瓣伞顶 + 风火轮宝顶
  const crownGeo = dynamicGeo(c => {
    const cs = D ? 24 : 16
    const ns = D ? 16 : 8
    c.cyl(SW_RED, 0.82, 0.82, 2.9, D ? 12 : 8, 0, -2.9, 0, 0, 0, 0, true)
    if (D) for (const y of [-2.0, -0.9]) c.cyl(GOLD, 0.86, 0.86, 0.14, 12, 0, y, 0, 0, 0, 0, true)
    c.cyl(SW_RED, 1.0, 6.25, 1.2, cs, 0, -0.62, 0, 0, 0, 0, true)
    for (let i = 0; i < ns; i++) {
      const a = (i / ns) * TAU
      c.plane(SW_YEL, D ? 0.42 : 0.8, 5.3, Math.sin(a) * 3.62, -0.08, Math.cos(a) * 3.62, a, PI / 2 - 0.222)
    }
    c.cyl(0xf2a23a, 6.3, 6.3, 1.65, cs, 0, -0.6, 0, 0, 0, 0, true)
    c.cyl(SW_RED, 6.36, 6.36, 0.26, cs, 0, -0.66, 0, 0, 0, 0, true)
    c.cyl(SW_RED, 6.36, 6.36, 0.2, cs, 0, 0.92, 0, 0, 0, 0, true)
    for (let i = 0; i < ns; i++) {
      const a = ((i + 0.5) / ns) * TAU
      if (D && i % 2 === 0) c.plane(i % 4 ? 0x2a6ab0 : 0x2a8a5a, 1.3, 0.9, Math.sin(a) * 6.34, 0.2, Math.cos(a) * 6.34, a)
    }
    // 伞缘波浪环（官网 / 俯拍：天蓝 · 鹅黄相间半圆环立在伞缘上，取代金尖锥）
    const nl = D ? 24 : 12
    const loop = new THREE.TorusGeometry(0.52, 0.07, 3, D ? 6 : 4, PI)
    for (let i = 0; i < nl; i++) {
      const a = ((i + 0.5) / nl) * TAU
      c.geo(i % 2 ? 0x8fd0ee : 0xf6dc6a, loop, Math.sin(a) * 6.28, 1.08, Math.cos(a) * 6.28, a, 0, 0, 1, false)
    }
    // 莲瓣伞顶：粉锥 + 粉蓝相间莲瓣
    c.cone(0xe8a6b8, 6.5, 2.4, ns, 0, 1.12, 0)
    for (let i = 0; i < ns; i++) {
      const a = ((i + 0.5) / ns) * TAU
      c.plane(i % 2 ? 0x6fa8dc : 0xf0b8c8, D ? 1.7 : 2.6, 3.4, Math.sin(a) * 4.62, 1.92, Math.cos(a) * 4.62, a, 0.354 - PI / 2)
    }
    // 哪吒风火轮：金轮 + 红火焰
    c.cyl(GOLD, 0.12, 0.12, 1.0, 4, 0, 3.4, 0, 0, 0, 0, true)
    c.geo(GOLD, new THREE.TorusGeometry(0.75, 0.13, 3, D ? 12 : 8), 0, 4.95, 0)
    c.geo(0xd63228, new THREE.TorusGeometry(0.42, 0.1, 3, D ? 8 : 6), 0, 4.95, 0)
    const nf = D ? 6 : 4
    for (let i = 0; i < nf; i++) {
      const a = (i / nf) * TAU
      c.at(Math.cos(a) * 0.9, 4.95 + Math.sin(a) * 0.9, 0, 0, 0, a - PI / 2).cone(i % 2 ? 0xff8a2a : 0xe8302a, 0.2, 0.62, 4, 0, 0, 0)
    }
  })
  const crownRig = rigAt(b, p, 'mld-china-swing-crown', false)
  const crown = new THREE.Group()
  crownRig.add(crown)
  b.addMesh(crownGeo, b.toon.slot('toon', crownGeo), { name: 'mld-china-swing-crown', cast: true, parent: crown })

  // 吊椅（实例化，吊点在原点，链沿 −y；座面朝 −z = 前进方向）：官网款彩色斗椅 = 座盆 + 后仰高靠背 + 菱形背饰 + 金护杠，
  // 壳体白底 × 实例色（粉 / 绿 / 橙 / 紫 / 黄 / 天蓝轮换）；运动学全走 rides/china.swing/kin.ts（逐椅外张 = 波浪、后拖、个体摆动）
  const chairGeo = dynamicGeo(r => {
    for (const e of [-1, 1]) r.cyl(0xd4d8dc, 0.02, 0.02, L, 3, e * 0.27, -L, 0.05, 0, 0, 0, true)
    r.box(0xf4efe6, 0.56, 0.09, 0.5, 0, -L - 0.02, -0.02)
    r.box(0xffffff, 0.56, 0.66, 0.07, 0, -L + 0.33, 0.25, 0, 0.1)
    if (D) r.box(0xffffff, 0.32, 0.32, 0.05, 0, -L + 0.7, 0.29, 0, 0.1, PI / 4)
    r.cyl(GOLD, 0.03, 0.03, 0.56, 3, -0.28, -L + 0.36, -0.31, 0, 0, -PI / 2, true)
  })
  const lay = swingLayout(D)
  const nChairs = lay.nOut + lay.nIn
  const rig = rigAt(b, p, 'mld-china-swing')
  const inst = chairGeo ? new THREE.InstancedMesh(chairGeo, b.toon.slot('toon', chairGeo), nChairs) : null
  if (inst) {
    inst.name = 'mld-china-swing-chairs'
    inst.castShadow = true
    inst.frustumCulled = false
    inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    const col = new THREE.Color()
    for (let i = 0; i < nChairs; i++) inst.setColorAt(i, col.setHex(SWING_TINT[i % SWING_TINT.length]))
    rig.add(inst)
  }
  const fr = newSwingFrame()
  const m = new THREE.Matrix4()
  const pose = (t: number) => {
    swingFrame(t, fr)
    crown.position.copy(fr.hub)
    crown.quaternion.copy(fr.qt)
    crown.rotateY(fr.st.angle)
    if (!inst) return
    for (let i = 0; i < nChairs; i++) inst.setMatrixAt(i, chairMatrix(fr, i, lay, m))
    inst.instanceMatrix.needsUpdate = true
  }
  pose(0)
  b.animators.push(pose)

  // 第一视角：按 slot 分吊椅（眼 = 座面 + 0.77，随伞冠升降 / 倾斜 / 逐椅外张），上座沿闸口 → 踏步 → 台面外环走到椅前（rides/china.swing/seat.ts）
  registerSeat(b, 'china.swing', swingSeat({ origin: p, lay, load: swingFlow.load ?? null, aGate, aIn, fr: FR, pr: PR, plat: PLAT }))
}

// ── 极限旋转（Disk'O：黄 U 轨 + 摆荡自转车盘） ─────────────────────────────────────

const SPIN_YEL = 0xf2b705
const SPIN_BLUE = 0x1e4d8c
const SPIN_DARK = 0x262a33

/**
 * 报告：U 轨 R 19.5（±64°）黄双管 + 蓝箱梁 + 6 组 A 型支腿（常驻层）；车盘 Ø7.4 深蓝 + 中心红柱 + 24 座朝外摩托座（靠背护垫 + 把手）
 * 走大设施骨（1 根）；两侧高站台 + 绿瓦雨棚 + 深灰黄顶围栏 + 操作室 + 「极限旋转」招牌。
 * 运动（第四章）：8 s 上客 → 摆幅 18°→42°→58° 递增 → 满摆 → e^(−0.22t) 刹摆；车盘 10.5 rpm 正转 → 换向 → 反转 → 刹停。
 */
export function extremeSpin(b: ParkBuild): void {
  const s = MLD_SITES.extremeSpin
  const p = place(b, 'china', s.x, s.z, s.rot)
  const k = p.k
  const D = desk(b)
  const { R, arc, bottomY, hOff, discR, seatR } = SPIN_RIG
  const CY = bottomY + R
  const DISC_Y = bottomY + hOff
  const at = attraction('china.spin')
  const [ix] = toLocal(p, at.entrance[0], at.entrance[1])
  const [ox] = toLocal(p, at.exit[0], at.exit[1])

  // U 轨（常驻层）：双黄管 + 蓝箱梁 + 枕木 + A 型支腿
  const st = p.k.on(rideStatic(b))
  const rail = (r: number, tube: number, radial: number, tubular: number) => new THREE.TorusGeometry(r, tube, radial, tubular, 2 * arc).rotateZ(-PI / 2 - arc)
  for (const z of [-0.925, 0.925]) st.geo(SPIN_YEL, rail(R, 0.22, 4, 12), 0, CY, z)
  st.geo(SPIN_BLUE, rail(R + 0.62, 0.42, 4, D ? 12 : 10), 0, CY, 0)
  const nt = 8
  for (let i = 0; i <= nt; i++) {
    const th = -PI / 2 - arc + (i / nt) * 2 * arc
    st.box(SPIN_DARK, 0.26, 0.2, 2.3, Math.cos(th) * (R + 0.28), CY + Math.sin(th) * (R + 0.28), 0, 0, 0, th + PI / 2)
  }
  const legs = D ? [-1.0, -0.66, -0.32, 0.32, 0.66, 1.0] : [-0.95, -0.4, 0.4, 0.95]
  const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z)
  for (const d of legs) {
    const gx = Math.sin(d) * (R + 0.9)
    const gy = CY - Math.cos(d) * (R + 0.9)
    for (const e of [-1, 1]) st.beam(SPIN_BLUE, v(gx + Math.sign(d) * 0.4, 0, e * 2.7), v(gx, gy, e * 0.3), 0.36)
    st.box(SPIN_BLUE, 0.22, 0.22, 4.4, gx + Math.sign(d) * 0.25, gy * 0.42, 0)
    k.block(0x8e8a82, 1.1, 0.25, 6.2, gx + Math.sign(d) * 0.4, -0.05, 0)
  }
  // 驱动底座（轨底）：蓝箱 + 黄饰带 + 驱动胎
  k.block(SPIN_BLUE, 6.4, bottomY - 0.15, 3.6, 0, 0, 0)
  k.box(SPIN_YEL, 6.5, 0.16, 3.7, 0, bottomY - 0.3, 0)

  // 两侧高站台（台面 ≈ 车盘面）+ 黄警示边 + 外沿栏杆 + 楼梯（−z 路侧：+x 端上客、−x 端下客；+z 侧员工梯）
  const DECK = DISC_Y + 0.2
  const PZ0 = discR + 0.25
  const PZ1 = s.hd - 0.25
  const pw = 9.2
  const pz = (PZ0 + PZ1) / 2
  const pd = PZ1 - PZ0
  for (const e of [-1, 1]) {
    k.block(0x8e8a82, pw, DECK, pd, 0, 0, e * pz)
    k.box(SPIN_YEL, pw, 0.06, 0.22, 0, DECK + 0.02, e * (PZ0 + 0.11))
    k.box(GOLD, pw, 0.06, 0.06, 0, DECK + 1.05, e * (PZ1 - 0.04))
    const np = D ? 4 : 2
    for (let i = 0; i <= np; i++) k.cyl(0xb0b6bc, 0.035, 0.035, 1.05, 3, -pw / 2 + (i * pw) / np, DECK, e * (PZ1 - 0.04), 0, 0, 0, true)
    // 绿瓦雨棚（红柱，檐口高过站台 3 m，内沿不进车盘包络）
    for (const x of [-pw / 2 + 0.3, 0, pw / 2 - 0.3]) k.cyl(COL_RED, 0.12, 0.12, 2.9, 6, x, DECK, e * (PZ1 - 0.15), 0, 0, 0, true)
    k.box(COL_RED, pw, 0.24, 0.2, 0, DECK + 2.9, e * (PZ1 - 0.15))
    paintRoof(k, { ...hipShape(pw + 0.8, pd + 0.6, pw - pd), h: 0.9, curl: 0.35, flare: 0.2, thick: 0.12, rows: 1, cols: 4 }, BOOTH_ROOF, 0, DECK + 3.05, e * pz)
    const steps = (x0: number, dir: number) => {
      const n = D ? 6 : 4
      const run = 2.72 / n
      for (let i = 0; i < n; i++) k.block(0x9a968e, run, (DECK * (n - i)) / (n + 1), pd, x0 + dir * (run / 2 + i * run), 0, e * pz)
    }
    if (e < 0) {
      steps(pw / 2, 1)
      steps(-pw / 2, -1)
    } else steps(pw / 2, 1)
  }
  // 深灰黄顶安全围栏（外框 hw × hd）：路侧 −z 留进 / 出口
  const fx = s.hw - 0.2
  const fz = s.hd - 0.1
  const gin = Math.min(fx - 1.5, Math.max(pw / 2 + 3.4, ix))
  const gout = Math.max(-fx + 1.5, Math.min(-pw / 2 - 3.4, ox))
  fencePath(k, p.cloth, [[-fx, -fz], [fx, -fz], [fx, fz], [-fx, fz]], true, 0, { post: SPIN_DARK, panel: 0x3a3f4a, rail: SPIN_YEL, h: 1.2 }, D ? 4.2 : 5.0, [
    [gin, -fz, 1.2],
    [gout, -fz, 1.2],
  ], D)
  // 操作室（+z 侧地面，面朝车盘）+ 招牌（路侧雨棚顶）
  booth(p, pw / 2 + 4.2, 0, PZ1 - 0.75, PI, 2.4, 1.6, 2.6, SPIN_YEL, BOOTH_ROOF)
  const sw = 3.4
  const sh = signH('spin', sw)
  k.box(SPIN_BLUE, sw + 0.3, sh + 0.3, 0.14, 0, DECK + 4.5, -pz)
  k.box(SPIN_YEL, sw + 0.5, 0.12, 0.18, 0, DECK + 4.5 - sh / 2 - 0.2, -pz)
  for (const e of [-1, 1]) k.box(SPIN_DARK, 0.1, 1.1, 0.1, e * sw * 0.35, DECK + 3.65, -pz)
  sign(p, 'spin', sw, 0, DECK + 4.5, -pz - 0.08, PI)
  glow(p, 0, DECK + 4.5, -pz - 0.8, 0xfff0d0, 1.6)
  // 夜：轨外沿跑灯（chase 沿弧相位 = 灯流沿 U 轨跑）
  const nl = D ? 10 : 8
  for (const z of [-1.2, 1.2]) for (let i = 0; i <= nl; i++) {
    const th = -PI / 2 - arc + (i / nl) * 2 * arc
    p.chase.phase = i / nl
    bulb(p.chase, 0xffe08a, 0.15, Math.cos(th) * (R + 0.1), CY + Math.sin(th) * (R + 0.1), z)
  }
  p.chase.phase = 0
  shade(p, s.hw * 2, s.hd * 2)
  for (const x of [-12, 0, 12]) {
    const w = toRoot(p, x, 0, 0, new THREE.Vector3())
    b.clear.push({ x: w.x, z: w.z, r: 8 })
  }

  // ── 车盘（大设施骨）：骨原点 = 轨心；pose = Rz(摆角) · 下移 (R − hOff) · Ry(自转)
  const restM = p.k.at(0, CY, 0).m.clone()
  const tmp = new THREE.Matrix4()
  const spinPose = (t: number, out: THREE.Matrix4) => {
    const ss = spinState(t)
    out.makeRotationZ(ss.phi)
    out.multiply(tmp.makeTranslation(0, -(R - hOff), 0))
    return out.multiply(tmp.makeRotationY(ss.psi))
  }
  const bk = rideBone(b, 'extremeSpin', restM, spinPose)
  // 圆形转向架（绕自转轴对称，自转不穿帮）+ 盘体 + 黄镶边 + 星钉 + 中心红柱（V2-A 起不摆红甲武士人偶：远看就是坐在车上的积木人）
  bk.cyl(SPIN_DARK, 1.25, 0.95, hOff - 0.45, 8, 0, -hOff + 0.25, 0, 0, 0, 0, true)
  bk.cyl(0x14161c, 0.55, 0.55, 0.35, 8, 0, -hOff - 0.05, 0)
  bk.cyl(0x1b3b6f, discR, discR - 0.15, 0.5, D ? 18 : 14, 0, -0.2, 0)
  bk.cyl(SPIN_YEL, discR + 0.06, discR + 0.06, 0.2, D ? 18 : 14, 0, -0.12, 0, 0, 0, 0, true)
  bk.cyl(0xd93829, 2.05, 2.05, 0.04, 12, 0, 0.3, 0)
  bk.cyl(0xb8292f, 0.62, 0.48, 1.5, 8, 0, 0.3, 0, 0, 0, 0, true)
  bk.cyl(GOLD, 0.66, 0.66, 0.3, 8, 0, 1.0, 0, 0, 0, 0, true)
  // 朝外摩托座（座面 + 高靠背护垫 + 把手）
  const nSeat = D ? SPIN_RIG.seats : 12
  const SEAT_Y = 0.3
  for (let i = 0; i < nSeat; i++) {
    const a = (i / nSeat) * TAU
    const sx = Math.sin(a)
    const sz = Math.cos(a)
    bk.box(0xd93829, 0.4, 0.2, 0.74, sx * seatR, SEAT_Y + 0.12, sz * seatR, a)
    bk.box(SPIN_YEL, 0.46, 0.88, 0.16, sx * (seatR - 0.45), SEAT_Y + 0.62, sz * (seatR - 0.45), a)
    // 前挡护垫（第一视角正前方）：内外两面
    bk.plane(0x22252a, 0.6, 0.34, sx * (seatR + 0.49), SEAT_Y + 0.56, sz * (seatR + 0.49), a, 0.5)
    bk.plane(0x22252a, 0.6, 0.34, sx * (seatR + 0.39), SEAT_Y + 0.56, sz * (seatR + 0.39), a + PI, -0.5)
  }
  // 第一视角：按 slot 分座（眼 = 座面 + 1.15，朝盘外），上座沿进口 → 上客梯 → 台面走到本座（rides/china.spin/seat.ts）
  const worldPose = (t: number, out: THREE.Matrix4) => spinPose(t, out).premultiply(restM)
  const deck = { deck: DECK, pz0: PZ0, pz, pw, run: 2.72, gin, fz }
  registerSeat(b, 'china.spin', spinSeat(worldPose, p.k.at(0, 0, 0).m.clone(), deck, { n: nSeat, seatR, seatY: SEAT_Y }, spinRestPsi, spinFlow.load ?? null))
}

// ── 神马影院（三层楼阁 + 可入内影厅） ─────────────────────────────────────────────

const SHENMA_ROOF: RoofPaint = { tile: 0x1f4d3a, under: 0xd8642a, ridge: 0x163a2c }
const WALL_RED = 0x8a2a22
const HALL_DARK = 0x2a1c20
const SEAT_RED = 0x8c1d24

/**
 * 报告：台基 20 × 17 + 前踏步；首层 18 × 14 × 5.6（真开门洞：正门 + 侧出口）、二 / 三层楼阁 + 歇山顶（≈ 19 m）；
 * 8 根朱红檐柱 + 彩画额枋 + 蓝底金字竖匾 + 海报灯箱 + LED 场次灯；厅内：深色内衬 + 5 排阶梯座 + 11 × 4.2 银幕（chase 闪动画面）+ 红幕。
 * 第一视角（参观类）：门外 → 上台阶 → 穿门 → 后横道 → 左侧走道 → 进第 3 排 → 坐下看银幕。
 */
export function shenma(b: ParkBuild): void {
  const s = MLD_SITES.shenma
  // 正立面朝排队口（spec 入口 / 出口都在 rot 一侧；frontToRoad 会按最近园路翻到背面）
  const p = place(b, 'china', s.x, s.z, s.rot)
  const k = p.k
  const D = desk(b)
  const at = attraction('china.shenma')
  const [ex] = toLocal(p, at.exit[0], at.exit[1])
  const Y0 = 0.9
  const W1 = 18
  const D1 = 14
  const ZC = -1.6
  const H1 = 5.6
  const T = 0.35
  const zF = ZC + D1 / 2
  const zB = ZC - D1 / 2
  const xE = Math.min(W1 / 2 - 1.6, Math.max(4.4, ex))

  // 台基 + 正面五级踏步 + 侧出口踏步。V2-E：后墙贴南城墙、台基后半落在中国城城台南缘放坡上（地面低到 0.1 m），
  // 台基按占地最低地面下探（HALL_BASE，ground.test 验），后沿 / 东西两侧不悬空
  const base = k.at()
  base.pat = PATTERN_INDEX.ashlar
  const sink = sinkUnder(p, HALL_BASE.hw, HALL_BASE.hd, 0, HALL_BASE.cz) + 0.05
  base.block(0xeae5dc, HALL_BASE.hw * 2, Y0 + 0.2 + sink, HALL_BASE.hd * 2, 0, -0.2 - sink, HALL_BASE.cz)
  const zP = HALL_BASE.cz + HALL_BASE.hd
  for (let i = 0; i < 5; i++) k.block(0xd8d2c4, 7.2, Y0 - 0.15 * (i + 1) + 0.2, 0.4, 0, -0.2, zP + 0.2 + i * 0.4)
  for (const e of [-1, 1]) k.block(0xd8d2c4, 0.4, Y0 + 0.2, 2.0, e * 3.8, -0.2, zP + 1.0)
  for (let i = 0; i < 4; i++) k.block(0xd8d2c4, 2.2, Y0 - 0.18 * (i + 1) + 0.2, 0.36, xE, -0.2, zP + 0.18 + i * 0.36)

  // 首层墙身（4 片 + 门洞）：正门 3.2 × 3.6，侧出口 1.6 × 3.0
  const wall = (w: number, h: number, d: number, x: number, y: number, z: number) => k.block(WHITE, w, h, d, x, Y0 + y, z)
  wall(W1, H1, T, 0, 0, zB + T / 2)
  for (const e of [-1, 1]) wall(T, H1, D1, e * (W1 / 2 - T / 2), 0, ZC)
  const zw = zF - T / 2
  const segs: readonly (readonly [number, number])[] = [[-W1 / 2, -1.6], [1.6, xE - 0.8], [xE + 0.8, W1 / 2]]
  for (const [x0, x1] of segs) wall(x1 - x0, H1, T, (x0 + x1) / 2, 0, zw)
  wall(3.2, H1 - 3.6, T, 0, 3.6, zw)
  wall(1.6, H1 - 3.0, T, xE, 3.0, zw)
  // 门框 + 敞开的朱红门扇（内开、贴墙收：不挡后横道与侧走道，V1 进出场走位从这里过）
  k.box(GOLD, 3.5, 0.18, T + 0.1, 0, Y0 + 3.69, zw)
  for (const e of [-1, 1]) {
    k.box(GOLD, 0.16, 3.6, T + 0.1, e * 1.68, Y0 + 1.8, zw)
    k.box(0xa82420, 1.55, 3.5, 0.08, e * (1.6 + 0.8), Y0 + 1.75, zw - T / 2 - 0.12)
  }
  k.box(0xa82420, 1.5, 2.9, 0.08, xE - 0.8 - 0.78, Y0 + 1.45, zw - T / 2 - 0.12)
  p.neon.plane(0x3fd07a, 0.5, 0.22, xE, Y0 + 3.25, zF + 0.03)
  p.neon.plane(0x3fd07a, 0.5, 0.22, xE, Y0 + 3.25, zF - T - 0.03, PI)

  // 首层腰檐 + 二 / 三层楼阁（歇山）
  const OV = 1.5
  const roof = { h: 2.6, overhang: OV, curl: 1.1, paint: SHENMA_ROOF, gable: 0xd8642a, finial: WALL_RED }
  const sk = 2.6 * 0.8
  paintRoof(k, { ...hipShape(W1 + OV * 2, D1 + OV * 2, Math.max(0.6, W1 - D1)), h: sk, curl: 0.88, flare: 0.55, thick: 0.26, tMax: 0.5, rows: 2, cols: 6 }, SHENMA_ROOF, 0, Y0 + H1, ZC)
  const Y2 = Y0 + H1 + sk * 0.5 ** 1.4 - 0.12
  k.block(WALL_RED, W1 - 0.2, Y2 - Y0 - H1 + 0.1, D1 - 0.2, 0, Y0 + H1 - 0.05, ZC)
  const ys = louge(k, [{ w: 14, d: 10.5, wallH: 3.8, wall: WHITE }, { w: 10.5, d: 7.5, wallH: 3.2, wall: WHITE }], roof, 0, Y2, ZC)
  const y3 = Y2 + ys[1]
  for (let i = 0; i < 4; i++) win(p, -4.8 + i * 3.2, Y2 + 1.9, ZC + 5.27, 1.4, 1.7)
  for (let i = 0; i < 3; i++) win(p, -2.8 + i * 2.8, y3 + 1.5, ZC + 3.77, 1.1, 1.3)
  for (const e of [-1, 1]) win(p, e * 7.03, Y2 + 1.9, ZC, 1.4, 1.6, e * PI / 2)

  // 檐柱 8 根 + 彩画额枋 + 雀替（正面廊下）
  const zc = zF + 1.05
  for (const x of [-8.4, -5.0, -2.2, 2.2, 5.0, 8.4]) {
    if (Math.abs(x - xE) < 1.3) continue
    k.block(MARBLE_W, 0.8, 0.3, 0.8, x, Y0, zc)
    k.cyl(COL_RED, 0.3, 0.28, H1 - 0.3, D ? 10 : 6, x, Y0 + 0.3, zc)
  }
  for (const e of [-1, 1]) k.cyl(COL_RED, 0.3, 0.28, H1 - 0.3, D ? 10 : 6, e * (W1 / 2 + 0.6), Y0 + 0.3, zc)
  k.box(0x2a6a7a, W1 + 1.6, 0.42, 0.38, 0, Y0 + H1 - 0.5, zc)
  k.box(COL_RED, W1 + 1.6, 0.36, 0.4, 0, Y0 + H1 - 0.12, zc)
  k.box(GOLD, W1 + 1.6, 0.06, 0.42, 0, Y0 + H1 - 0.3, zc)
  // 蓝底金字竖匾（挂在首层檐前、二层墙挑杆）+ 横杆
  const pw = 1.7
  const ph = signH('shenma', pw)
  const py = Y0 + H1 + 0.3 + ph / 2
  const pz = zF + OV + 0.45
  k.box(COL_RED, pw + 0.3, ph + 0.3, 0.1, 0, py, pz - 0.05)
  k.box(GOLD, pw + 0.14, ph + 0.14, 0.1, 0, py, pz)
  sign(p, 'shenma', pw, 0, py, pz + 0.06)
  k.box(DARK, 0.1, 0.1, pz - (ZC + 5.25), 0, py + ph / 2 + 0.25, (pz + ZC + 5.25) / 2)
  glow(p, 0, py, pz + 0.7, 0xfff0d0, 2.0)
  // 海报灯箱（金框，夜亮）+ LED 场次灯（chase）
  const POST = [0x3a6ad0, 0xd84a3a, 0xe8b03a, 0x2a9a6a] as const
  ;[-7.4, 4.2 - (xE < 5.5 ? 1.4 : 0)].forEach((x, i) => {
    k.plane(GOLD, 1.5, 2.1, x, Y0 + 2.2, zF + 0.05)
    p.neon.plane(POST[i], 1.3, 1.9, x, Y0 + 2.2, zF + 0.08)
    p.neon.plane(0xfff4d8, 1.0, 0.36, x, Y0 + 1.6, zF + 0.1)
  })
  k.plane(0x141414, 3.4, 0.5, 0, Y0 + 4.35, zF + 0.06)
  for (let i = 0; i < (D ? 12 : 6); i++) {
    p.chase.phase = i / 12
    p.chase.plane(i % 3 ? 0xff5a3a : 0xffd040, 0.18, 0.28, -1.4 + (i * 2.8) / ((D ? 12 : 6) - 1), Y0 + 4.35, zF + 0.09)
  }
  p.chase.phase = 0
  // 夜：檐下暖光带 + 廊下宫灯
  p.neon.plane(WARM, W1 + 1.4, 0.1, 0, Y0 + H1 - 0.75, zc + 0.26)
  p.neon.plane(WARM, 13.8, 0.08, 0, Y2 + 3.65, ZC + 5.34)
  p.neon.plane(WARM, 10.3, 0.08, 0, y3 + 3.05, ZC + 3.84)
  for (const x of [-3.6, 3.6]) {
    k.box(0xc0302a, 0.03, 0.5, 0.03, x, Y0 + H1 - 0.95, zc)
    palaceLantern(p, x, Y0 + H1 - 1.6, zc, 1.15)
  }
  // 售票窗（嵌在正立面，不占门前空地）：金框 + 玻璃（夜亮）+ 石台 + 小雨搭
  k.plane(GOLD, 1.7, 1.4, -4.4, Y0 + 1.75, zF + 0.05)
  p.neon.plane(WINDOW_GLASS, 1.4, 1.05, -4.4, Y0 + 1.8, zF + 0.08)
  k.box(0x3a2a22, 0.05, 1.05, 0.06, -4.4, Y0 + 1.8, zF + 0.14)
  k.box(MARBLE_W, 1.9, 0.1, 0.5, -4.4, Y0 + 1.05, zF + 0.25)
  k.box(COL_RED, 2.0, 0.08, 0.75, -4.4, Y0 + 2.62, zF + 0.36, 0, 0.18)

  // ── 影厅内部：深色内衬（朝内）+ 银幕 + 红幕 + 舞台 + 5 排阶梯座 + 侧壁灯 + 放映窗
  const xi = W1 / 2 - T - 0.01
  const zbi = zB + T + 0.01
  const zfi = zF - T - 0.01
  const hd = zfi - zbi
  k.plane(HALL_DARK, 2 * xi, H1, 0, Y0 + H1 / 2, zbi)
  for (const e of [-1, 1]) k.plane(HALL_DARK, hd, H1, e * -xi, Y0 + H1 / 2, (zbi + zfi) / 2, e * PI / 2)
  k.plane(0x1c1418, 2 * xi, hd, 0, Y0 + H1 - 0.01, (zbi + zfi) / 2, 0, PI / 2)
  k.plane(0x3a1a1e, 2 * xi, hd, 0, Y0 + 0.01, (zbi + zfi) / 2, 0, -PI / 2)
  for (const [x0, x1] of segs) k.plane(HALL_DARK, x1 - x0 - (x0 < -8 || x1 > 8 ? T : 0), H1, (x0 + x1) / 2 + (x0 < -8 ? T / 2 : x1 > 8 ? -T / 2 : 0), Y0 + H1 / 2, zfi, PI)
  k.plane(HALL_DARK, 3.2, H1 - 3.6, 0, Y0 + 3.6 + (H1 - 3.6) / 2, zfi, PI)
  k.plane(HALL_DARK, 1.6, H1 - 3.0, xE, Y0 + 3.0 + (H1 - 3.0) / 2, zfi, PI)
  // 银幕 11 × 4.2（黑框 + 冷白底 + chase 马赛克画面）
  const SY = Y0 + 3.0
  k.plane(0x0c0c0e, 12.0, 4.9, 0, SY, zbi + 0.06)
  p.neon.plane(0xdfe8ff, 11, 4.2, 0, SY, zbi + 0.1)
  const FILM = [0x8fc8ff, 0x7ad07a, 0xffd08a, 0xffa0c0, 0xa8e0ff, 0xf0f0ff] as const
  const cols = D ? 6 : 3
  const rows = D ? 3 : 2
  for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
    p.chase.phase = ((i * 7 + j * 3) % 11) / 11
    p.chase.plane(FILM[(i + j * 2) % FILM.length], 10.6 / cols - 0.05, 3.8 / rows - 0.05, -5.3 + (10.6 / cols) * (i + 0.5), SY - 1.9 + (3.8 / rows) * (j + 0.5), zbi + 0.14)
  }
  p.chase.phase = 0
  for (const e of [-1, 1]) p.cloth.box(0x9a1820, 1.3, H1 - 0.3, 0.16, e * 6.4, Y0 + (H1 - 0.3) / 2, zbi + 0.2)
  p.cloth.box(0x9a1820, 14.2, 0.5, 0.16, 0, Y0 + 5.3, zbi + 0.24)
  k.box(GOLD, 14.2, 0.06, 0.2, 0, Y0 + 5.05, zbi + 0.24)
  k.block(0x24181c, 14, 0.6, 1.4, 0, Y0, zbi + 0.7)
  k.box(GOLD, 14, 0.06, 0.06, 0, Y0 + 0.6, zbi + 1.4)
  glow(p, 0, SY, zbi + 1.5, 0xcfe0ff, 3.0)
  // 阶梯座：5 排（排深 1.2，每排抬 0.3），两侧走道 + 后横道
  const ROW0 = -2.4
  const RW = 12.4
  for (let i = 0; i < 5; i++) {
    const z0 = ROW0 + i * 1.2
    const fy = Y0 + 0.3 * i
    if (i > 0) k.block(0x2a2226, RW, 0.3 * i, 1.2, 0, Y0, z0 + 0.6)
    k.block(0x1a1214, RW - 0.4, 0.42, 0.42, 0, fy, z0 + 0.62)
    k.box(SEAT_RED, RW - 0.4, 0.12, 0.52, 0, fy + 0.48, z0 + 0.6)
    k.box(SEAT_RED, RW - 0.4, 0.72, 0.12, 0, fy + 0.86, z0 + 0.96)
    // 扶手隔板（两面朝 ±x，第一视角左右看得见）
    if (D) for (let j = 0; j <= 5; j++) for (const e of [-1, 1]) k.plane(0x1a1214, 0.5, 0.26, -RW / 2 + 0.2 + j * ((RW - 0.4) / 5) + e * 0.035, fy + 0.66, z0 + 0.62, (e * PI) / 2)
  }
  k.box(GOLD, RW, 0.06, 0.06, 0, Y0 + 1.2 + 0.95, ROW0 + 6.0 - 0.03)
  for (let j = 0; j < 4; j++) k.box(GOLD, 0.05, 0.95, 0.05, -RW / 2 + (j * RW) / 3, Y0 + 1.2 + 0.47, ROW0 + 6.0 - 0.03)
  for (const e of [-1, 1]) for (const z of [-5.5, -1.5, 2.5]) p.neon.plane(0xffc890, 0.3, 0.42, e * (xi - 0.04), Y0 + 3.2, z, (-e * PI) / 2)
  p.neon.plane(WINDOW_GLASS, 0.9, 0.5, -2.5, Y0 + H1 - 0.6, zfi - 0.03, PI)

  shade(p, 22, 20)
  b.clear.push({ x: s.x, z: s.z, r: 14 })

  // 第一视角（V1 乘坐流程，按 slot 分座）：上客点 → 正门踏步 → 正门 → 后横道 → 侧走道 → 本排本座看银幕（4D 抖动）→ 散场走东侧走道出侧出口门（rides/china.shenma/seat.ts）
  const hall = { Y0, zF, zP, xE, row0: ROW0, rowW: RW, sy: SY, zbi }
  registerSeat(b, 'china.shenma', shenmaSeat(hall, p.k.at(0, 0, 0).m.clone(), shenmaFlow.load ?? null))
}
