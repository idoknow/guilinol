/**
 * 欢乐中国城 · R3 定稿（LegacyLandAdapter + 片区卡 spec.ts；R4 各区照抄本文件结构）。
 *
 * 认得出（实拍 02_chinatown/vr720_05 等）：朱红三拱城门 + 米白条石敌台垛口 + 敌台上绿瓦歇山小亭 + 城楼重檐（下檐翠绿琉璃、
 * 上檐橘瓦绿脊）+ 深青金框「歡樂中國城」匾；神马影院三层楼阁（墨绿瓦橘红檐底 + 蓝底金字竖匾）；雅趣精舍白墙橘瓦歇山 +
 * 跨街灯笼串；民俗广场八角双檐旋转木马（木马转盘在转）+ 宫灯柱环 + 伞阵；疯狂秋千青花瓷柱（16 座吊椅随转速外张）；
 * 极限旋转黄色 U 轨（车盘沿轨摆荡并自转）。
 *
 * 坐标 / 占地全部 contract + spec.CHINA_LAYOUT（1:1）；不取 b.rng（共享随机序列不漂）。
 * 乘坐件是 base 常驻动态网格（3 DC：木马转盘 / 秋千吊椅实例化 / 极限旋转车盘），时钟取 spec.swingState / spinState，
 * 与 park.ts 的尖叫触发同拍。
 */
import * as THREE from 'three'
import { MLD_CHINA_SHOPS, MLD_PARK, MLD_SITES, chinaWallSouthEnd, localToWorld, wallBox, type MldSite } from '../../../contract.ts'
import { Bucket, Kit } from '../../../kit.ts'
import { PATTERN_INDEX, type LegacyLandAdapter } from '../../core/types.ts'
import type { XZ } from '../../survey.ts'
import { groundHeight } from '../../terrain.ts'
import { carousel, extremeSpin, shenma, swing } from './rides.ts'
import {
  archRing, balustrade, crenels, hipShape, jingshe, lanternString, louge, octRoof, paintRoof, palaceLantern, polyShape, xieshan,
  type RoofPaint,
} from '../../kits/chinese.ts'
import {
  DARK, GOLD, JADE, MARBLE, VERMILION, WALL_ASHLAR, WARM, WHITE, crenelWall, faceRoad, frontToRoad, glow, place, shade, sign, signBoard, signH, sinkUnder, triGeo, win, winRow,
  type ParkBuild, type Place,
} from '../../kits/legacy.ts'
import { PROP_COLORS, flowerbed, kiosk, parasol, queueLanes } from '../../kits/props.ts'
import { queueAt, queueLanesArgs } from '../queues.ts'
import { mazeYield } from '../../dress/queue-maze.ts'
import {
  CHINA_LAYOUT, CHINA_PAVE, CHINA_QUEUES, CHINA_SPEC, FOLK_PAVE, FOLK_TREE_PIT_R, SPIN_RIG, SWING_RIG, folkTreeSpots, shopYaw, spinState, swingState, type ChinaQueueId, type LanternRun,
} from './spec.ts'

export const chinaLand: LegacyLandAdapter & { readonly spec: typeof CHINA_SPEC } = {
  land: 'china',
  spec: CHINA_SPEC,
  build: (b: ParkBuild) => chinaTown(b),
}

const PI = Math.PI
const TAU = PI * 2
// R1b-5b 照实拍（vr720_05）：敌台 / 城墙是白灰毛石，不是米黄；压顶 / 垛口取更亮的灰白
const CREAM = 0xdcdbd5
const ASHLAR = 0xc8c9c3
const DECK_GREY = 0xb1b2ad
const WALL_RED = 0x8a2a22
const BEAM_TEAL = 0x2a6a7a
const POLE_RED = 0x9a2a20
const POLE_H = 4.6
const GATE_LOWER: RoofPaint = { tile: 0x1f7a5a, under: 0xc8502e, ridge: 0x1a5e46 }
const SHENMA_ROOF: RoofPaint = { tile: 0x1f4d3a, under: 0xd8642a, ridge: 0x163a2c }
const CAROUSEL_ROOF: RoofPaint = { tile: 0x1f8f8a, under: 0x9a2a5a, ridge: 0xd9a53f }
const SHOP_ROOF = { tile: 0xb5532e, ridge: 0x3c4448, trim: 0x7a2a20, under: 0x8a3a2a } as const
const LANTERNS = [0xe8442e, 0xf2b23a] as const

/** 本区自带确定性随机（不动共享 b.rng）。 */
function lcg(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

/** 动态件：独立桶画好 → 一张网格（几何归 base 账本）。 */
function dynamicGeo(draw: (k: Kit) => void): THREE.BufferGeometry | null {
  const bucket = new Bucket()
  draw(new Kit(bucket))
  return bucket.build()
}

/** 宫灯挂在 anchorY 下（灯顶 y + 0.46s；不足处补红挂绳，不悬空）。 */
function hungLantern(p: Place, x: number, y: number, z: number, s: number, anchorY: number): void {
  const top = y + 0.46 * s
  palaceLantern(p, x, y, z, s)
  if (anchorY - top > 0.02) p.k.box(0xc0302a, 0.03, anchorY - top, 0.03, x, (anchorY + top) / 2, z)
}

function rigAt(b: ParkBuild, p: Place, name: string): THREE.Group {
  const g = new THREE.Group()
  g.name = name
  g.position.set(p.x, p.y, p.z)
  g.rotation.y = p.ry
  // park.ts 按玩家距离显隐（> 180 m 不画，省 DC）
  g.userData.mldRide = true
  b.root.add(g)
  return g
}

// ── 歡樂中國城三拱城门 ─────────────────────────────────────────────────────────────

/** 三连券拱城门：外轮廓沿底边绕过 3 个拱洞（简单多边形，不用 holes）；baseY 向下延伸门墩防跨台地悬空，W 藏入敌台防共面闪烁。 */
function chinaGateGeo(baseY = 0): THREE.BufferGeometry {
  const P = MLD_PARK
  const W = P.chinaTowerHalf[0] + 0.15
  const [s0, s1] = P.chinaSideArch
  const sr = (s1 - s0) / 2
  const sc = (s0 + s1) / 2
  const sh = new THREE.Shape()
  sh.moveTo(-W, baseY)
  const arch = (cx: number, r: number, spring: number) => {
    sh.lineTo(cx - r, baseY)
    sh.lineTo(cx - r, spring)
    sh.absarc(cx, spring, r, Math.PI, 0, true)
    sh.lineTo(cx + r, baseY)
  }
  arch(-sc, sr, 2.4)
  arch(0, P.chinaArchHalf, 3.0)
  arch(sc, sr, 2.4)
  sh.lineTo(W, baseY)
  sh.lineTo(W, 7)
  sh.lineTo(-W, 7)
  sh.closePath()
  const g = new THREE.ExtrudeGeometry(sh, { depth: 8, bevelEnabled: false, curveSegments: 8 })
  g.translate(0, 0, -4)
  return g
}

/** R1b-5 城门竖向夸张（片区卡 exaggeration.height）：拱洞 / 敌台 / 城楼整体拉高，水平占地 = contract 碰撞体不变。 */
const GATE_H = CHINA_SPEC.exaggeration.height
const STRETCH = new THREE.Matrix4().makeScale(1, GATE_H, 1)
function tallKit(k: Kit): Kit {
  const t = k.at()
  t.m.multiply(STRETCH)
  return t
}
/** 同 Place、画笔局部 y × GATE_H（匾 / 宫灯 / glow 走原 Place、只把 y 乘 GATE_H，保持等比不拉伸）。 */
function tallPlace(p: Place): Place {
  return { ...p, k: tallKit(p.k), neon: tallKit(p.neon), cloth: tallKit(p.cloth), chase: tallKit(p.chase) }
}
/** 城楼顶檐：翠绿琉璃 + 金脊（实拍城楼三重檐绿琉璃；卡通化提亮）。 */
const GATE_TOP: RoofPaint = { tile: 0x23a06a, under: 0xc8502e, ridge: GOLD }

// ── M4 精雕构件（斗拱 / 瓦当 / 脊饰 / 宫灯 / 石作） ─────────────────────────────
const DOUG_RED = 0x7a1e18
const DOUG_JADE = 0x2f8a56
const TILE_BRIGHT = 0x2a9a6a
const WOOD_DARK = 0x4a2e1c
const RIDGE_DARK = 0x163a2c
/** 滴水（1 △，尖朝下；正反两面共用）。 */
const DRIP = triGeo(0.15, 0.17)

/** 斗拱一朵：坐斗 + 两层横枋 +（可选）外挑翘昂。ry = 出挑方向（局部 +z 朝外）。 */
function dougong(k: Kit, x: number, y: number, z: number, ry: number, s: number, ang: boolean): void {
  const t = k.at(x, y, z, ry)
  t.block(DOUG_RED, 0.3 * s, 0.16 * s, 0.3 * s, 0, 0, 0)
  t.box(BEAM_TEAL, 0.78 * s, 0.1 * s, 0.15 * s, 0, 0.21 * s, 0)
  t.box(DOUG_JADE, 1.06 * s, 0.1 * s, 0.15 * s, 0, 0.33 * s, 0)
  if (ang) t.box(BEAM_TEAL, 0.13 * s, 0.09 * s, 0.85 * s, 0, 0.3 * s, 0.3 * s, 0, 0.32)
}

/** 檐口逐垄瓦当 + 滴水（前后两坡檐边 zc ± hd，沿局部 x；cn 翼角起翘随檐口曲线）。 */
function eaveTiles(k: Kit, halfW: number, y: number, zc: number, hd: number, curl: number, pitch: number): void {
  const n = Math.max(4, Math.floor((halfW * 2) / pitch))
  const step = (halfW * 2) / n
  for (const f of [-1, 1]) {
    const z = zc + f * hd
    for (let i = 0; i <= n; i++) {
      const x = -halfW + i * step
      const cn = Math.abs((2 * i) / n - 1) ** 3
      const ey = y + curl * cn
      k.box(TILE_BRIGHT, 0.14, 0.14, 0.08, x, ey - 0.07, z + f * 0.04)
      if (i < n) k.geo(TILE_BRIGHT, DRIP, x + step / 2, ey - 0.12, z + f * 0.04, f > 0 ? 0 : PI, 0, PI, 1, false)
    }
  }
}

/** 垂脊一段（a→b）+ 走兽剪影（beasts 尊）。 */
function hipRidge(k: Kit, a: readonly [number, number, number], b: readonly [number, number, number], beasts: number): void {
  k.beam(GATE_LOWER.ridge, new THREE.Vector3(a[0], a[1], a[2]), new THREE.Vector3(b[0], b[1], b[2]), 0.13)
  for (let i = 1; i <= beasts; i++) {
    const t = 0.12 + (i * 0.42) / beasts
    const x = a[0] + (b[0] - a[0]) * t
    const y = a[1] + (b[1] - a[1]) * t
    const z = a[2] + (b[2] - a[2]) * t
    k.box(GATE_LOWER.ridge, 0.16, 0.22, 0.14, x, y + 0.14, z)
    k.box(RIDGE_DARK, 0.1, 0.12, 0.1, x, y + 0.3, z)
  }
}

// ── M4 100× 精雕构件（券石 / 门扇 / 瓦垄 / 垂脊 / 风铃 / 飞椽 / 彩画） ─────────────
const MARBLE_D = 0xdcd6c8
const BRICK_RED = 0x6e2a20
const DOOR_RED = 0x8c1d1a
const TILE_RIB = 0x2fae74
const STUD = new THREE.TetrahedronGeometry(1)

/** 放射状汉白玉楔形拱券石（voussoirs）：绕券心逐块径向排布，正反两面；中央一块加大做拱心石。 */
function voussoirs(k: Kit, cx: number, r: number, spring: number, ring: number, n: number): void {
  const rr = r + ring / 2
  for (const f of [-1, 1]) {
    for (let i = 0; i < n; i++) {
      const th = ((i + 0.5) / n) * PI
      const mid = Math.abs(i - (n - 1) / 2) < 0.5
      const rad = mid ? ring + 0.14 : ring + 0.06
      const tan = ((PI * rr) / n) * 0.82
      k.box(mid ? MARBLE : i % 2 ? MARBLE_D : MARBLE, tan, rad, 0.12, cx + Math.cos(th) * rr, spring + Math.sin(th) * rr, f * 4.12, 0, 0, th - PI / 2)
    }
  }
}

/** 券内暗红砖拱衬面：朝内的半圆筒面（brick 纹样），盖住券洞顶弧。 */
function archLining(k: Kit, cx: number, r: number, spring: number): void {
  const R = r - 0.02
  const n = 10
  const pos: number[] = []
  for (let i = 0; i < n; i++) {
    const t0 = (i / n) * PI
    const t1 = ((i + 1) / n) * PI
    const ax = cx + Math.cos(t0) * R, ay = spring + Math.sin(t0) * R
    const bx = cx + Math.cos(t1) * R, by = spring + Math.sin(t1) * R
    pos.push(ax, ay, -3.98, bx, by, 3.98, bx, by, -3.98, ax, ay, -3.98, ax, ay, 3.98, bx, by, 3.98)
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.computeVertexNormals()
  const t = k.at()
  t.pat = PATTERN_INDEX.brick
  t.geo(BRICK_RED, g)
}

/** 半敞开朱红大门扇一扇（铰链在 hx/hz，朝洞内 swung）：5×5 鎏金门钉 + 铺首衔环 + 金边。 */
function gateDoorLeaf(k: Kit, hx: number, hz: number, ry: number): void {
  const t = k.at(hx, 0, hz, ry)
  const W = 2.05, H = 3.0
  t.box(DOOR_RED, W, H, 0.14, W / 2, H / 2, 0)
  for (const e of [0.06, W - 0.06]) t.box(GOLD, 0.07, H, 0.16, e, H / 2, 0)
  for (const y of [0.08, H - 0.08, H * 0.52]) t.box(GOLD, W, 0.07, 0.16, W / 2, y, 0)
  for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) for (const f of [-1, 1]) {
    t.geo(GOLD, STUD, 0.3 + i * 0.36, 0.42 + j * 0.54, f * 0.09, 0, 0, 0, 0.06, false)
  }
  // 铺首衔环（外侧面）
  t.ball(GOLD, 0.11, W * 0.5, H * 0.58, 0.1, 6, 4)
  t.geo(GOLD, new THREE.TorusGeometry(0.1, 0.022, 3, 8), W * 0.5, H * 0.58 - 0.14, 0.12, 0, 0.25)
  t.box(0x5a3020, 0.1, H, 0.2, 0.02, H / 2, 0)
}

/** 坡顶曲面采样（与 kits/chinese.ts roofGeo vert 同式）：边 e0→e1、脊 r0→r1，u 沿檐、t 由檐向脊。 */
function roofPt(e0: readonly [number, number], e1: readonly [number, number], r0: readonly [number, number], r1: readonly [number, number], h: number, curl: number, flare: number, u: number, t: number): [number, number, number] {
  const ex = e0[0] + (e1[0] - e0[0]) * u
  const ez = e0[1] + (e1[1] - e0[1]) * u
  const rx = r0[0] + (r1[0] - r0[0]) * u
  const rz = r0[1] + (r1[1] - r0[1]) * u
  let x = ex + (rx - ex) * t
  let z = ez + (rz - ez) * t
  const cn = Math.abs(2 * u - 1) ** 3
  const c = u < 0.5 ? e0 : e1
  const cl = Math.hypot(c[0], c[1]) || 1
  const fl = (1 - t) * (1 - t)
  x += (c[0] / cl) * flare * cn * fl
  z += (c[1] / cl) * flare * cn * fl
  return [x, h * t ** 1.4 + curl * cn * fl, z]
}

/** 3D 凸起筒瓦垄肋：前后两坡逐垄贴曲面起肋（两段折线随凹曲）。 */
function tileRibs(k: Kit, hw: number, hd: number, hr: number, h: number, curl: number, flare: number, tMax: number, y: number, zc: number, n: number): void {
  for (const f of [-1, 1]) {
    const e0: readonly [number, number] = f > 0 ? [-hw, hd] : [hw, -hd]
    const e1: readonly [number, number] = f > 0 ? [hw, hd] : [-hw, -hd]
    const r0: readonly [number, number] = f > 0 ? [-hr, 0] : [hr, 0]
    const r1: readonly [number, number] = f > 0 ? [hr, 0] : [-hr, 0]
    for (let j = 0; j < n; j++) {
      const u = (j + 0.5) / n
      const pts = [0.04, tMax * 0.55, tMax].map(t => roofPt(e0, e1, r0, r1, h, curl, flare, u, t))
      for (let s = 0; s + 1 < pts.length; s++) {
        const a = pts[s], b = pts[s + 1]
        k.beam(TILE_RIB, new THREE.Vector3(a[0], y + a[1] + 0.05, zc + a[2]), new THREE.Vector3(b[0], y + b[1] + 0.05, zc + b[2]), 0.1, 0.1)
      }
    }
  }
}

/** 立体弧曲垂脊：沿翼角曲面三段折线起脊 + 走兽。corner = 角点方位（ex, ez）。 */
function curvedHip(k: Kit, hw: number, hd: number, hr: number, h: number, curl: number, flare: number, tMax: number, y: number, zc: number, ex: number, ez: number, beasts: number): void {
  const e0: readonly [number, number] = ez > 0 ? [-hw, hd] : [hw, -hd]
  const e1: readonly [number, number] = ez > 0 ? [hw, hd] : [-hw, -hd]
  const r0: readonly [number, number] = ez > 0 ? [-hr, 0] : [hr, 0]
  const r1: readonly [number, number] = ez > 0 ? [hr, 0] : [-hr, 0]
  const u = ex * (ez > 0 ? 1 : -1) > 0 ? 1 : 0
  const ts = [0, tMax * 0.38, tMax * 0.72, tMax]
  const pts = ts.map(t => roofPt(e0, e1, r0, r1, h, curl, flare, u, t))
  for (let s = 0; s + 1 < pts.length; s++) {
    const a = pts[s], b = pts[s + 1]
    k.beam(GATE_LOWER.ridge, new THREE.Vector3(a[0], y + a[1] + 0.09, zc + a[2]), new THREE.Vector3(b[0], y + b[1] + 0.09, zc + b[2]), 0.15, 0.15)
  }
  for (let i = 1; i <= beasts; i++) {
    const p = pts[Math.min(i, pts.length - 1)]
    k.box(GATE_LOWER.ridge, 0.16, 0.22, 0.14, p[0], y + p[1] + 0.24, zc + p[2])
    k.box(RIDGE_DARK, 0.1, 0.12, 0.1, p[0], y + p[1] + 0.4, zc + p[2])
  }
}

/** 翼角尖端垂挂鎏金小风铃：挂绳 + 钟体 + 铃舌 + 迎风片。 */
function cornerBell(k: Kit, x: number, y: number, z: number): void {
  k.box(GOLD, 0.02, 0.16, 0.02, x, y - 0.08, z)
  k.cone(GOLD, 0.075, 0.13, 6, x, y - 0.29, z)
  k.geo(GOLD, STUD, x, y - 0.34, z, 0, 0, 0, 0.035, false)
  k.plane(GOLD, 0.09, 0.12, x, y - 0.44, z)
}

/** 檐底成排彩绘飞椽：椽头出挑、青绿 / 朱红相间，随翼角起翘。 */
function flyRafters(k: Kit, halfW: number, y: number, zc: number, hd: number, curl: number, thick: number, n: number): void {
  for (const f of [-1, 1]) {
    for (let i = 0; i < n; i++) {
      const u = (i + 0.5) / n
      const x = -halfW + u * halfW * 2
      const cn = Math.abs(2 * u - 1) ** 3
      k.box(i % 2 ? BEAM_TEAL : DOUG_RED, 0.08, 0.08, 0.42, x, y + curl * cn - thick - 0.05, zc + f * (hd + 0.18))
    }
  }
}

/** 彩绘额枋带：枋心（青绿）+ 藻头（朱红）+ 箍头金线，沿局部 x 逐间排布（前后两面）。 */
function paintedBeam(k: Kit, halfW: number, y: number, zc: number, hd: number, bays: number): void {
  for (const f of [-1, 1]) {
    for (let i = 0; i < bays; i++) {
      const x = -halfW + ((i + 0.5) / bays) * halfW * 2
      const ry = f > 0 ? 0 : PI
      k.plane(0x2f8a56, (halfW * 2) / bays * 0.52, 0.24, x, y, zc + f * (hd + 0.01), ry)
      for (const e of [-1, 1]) k.plane(DOUG_RED, (halfW * 2) / bays * 0.2, 0.24, x + e * (halfW * 2) / bays * 0.38, y, zc + f * (hd + 0.01), ry)
    }
  }
}

/** 翼角尖端世界点（t = 0，含起翘 / 外挑）。 */
function cornerTip(hw: number, hd: number, curl: number, flare: number, y: number, zc: number, ex: number, ez: number): [number, number, number] {
  const e0: readonly [number, number] = ez > 0 ? [-hw, hd] : [hw, -hd]
  const e1: readonly [number, number] = ez > 0 ? [hw, hd] : [-hw, -hd]
  const u = ex * (ez > 0 ? 1 : -1) > 0 ? 1 : 0
  const p = roofPt(e0, e1, [0, 0], [0, 0], 0, curl, flare, u, 0)
  return [p[0], y + p[1], zc + p[2]]
}

/** 深褐雕花木棂窗框（套在既有 neon 窗外）：边框 + 竖棂两根 + 横棂。 */
function carvedWin(k: Kit, x: number, y: number, z: number, w: number, h: number): void {
  k.box(WOOD_DARK, w + 0.24, h + 0.24, 0.1, x, y, z - 0.03)
  for (const e of [-1, 1]) k.box(WOOD_DARK, 0.05, h + 0.1, 0.05, x + (e * w) / 3, y, z + 0.06)
  k.box(WOOD_DARK, w + 0.1, 0.05, 0.05, x, y, z + 0.06)
}

/** 拱心石雕花：金色菱花 + 汉白玉团花心（两面）。 */
function archCarve(k: Kit, cx: number, topY: number): void {
  for (const f of [-1, 1]) {
    k.box(GOLD, 0.55, 0.55, 0.07, cx, topY, f * 4.09, 0, 0, PI / 4)
    k.ball(MARBLE, 0.15, cx, topY, f * 4.14, 6, 4)
  }
}

/** 汉白玉抱鼓石：底座（西坡下探防悬空）+ 圆鼓 + 压顶。 */
function drumStone(k: Kit, x: number, z: number, baseY = 0): void {
  if (z > 0 && baseY < -0.02) k.block(0xb6b7b1, 0.56, -baseY, 0.46, x, baseY, z)
  k.block(MARBLE, 0.52, 0.16, 0.42, x, 0, z)
  k.cyl(MARBLE, 0.3, 0.3, 0.14, 8, x, 0.5, z - 0.07, 0, PI / 2)
  k.box(MARBLE, 0.46, 0.09, 0.36, x, 0.86, z)
}

/** 八角大红宫灯（金顶盖 + 红流苏，灯体进 neon 夜亮）；y / anchorY 已乘 GATE_H。 */
function octLantern(p: Place, x: number, y: number, z: number, s: number, anchorY: number): void {
  const k = p.k
  const top = y + 0.44 * s
  if (anchorY - top > 0.02) k.box(0xc0302a, 0.03, anchorY - top, 0.03, x, (anchorY + top) / 2, z)
  k.cone(GOLD, 0.36 * s, 0.18 * s, 8, x, y + 0.26 * s, z)
  p.neon.cyl(0xe8302a, 0.3 * s, 0.3 * s, 0.52 * s, 8, x, y - 0.26 * s, z, 0, 0, 0, true)
  k.cyl(GOLD, 0.2 * s, 0.14 * s, 0.08 * s, 6, x, y - 0.34 * s, z)
  k.box(0xc0302a, 0.05 * s, 0.26 * s, 0.05 * s, x, y - 0.5 * s, z)
  k.cone(0xc0302a, 0.09 * s, 0.14 * s, 4, x, y - 0.7 * s, z)
  glow(p, x, y, z, 0xff8a50, 1.1 * s)
}

/**
 * 歡樂中國城三拱城门（R1b-5 样板定稿）：朱红三拱 + 汉白玉拱圈 + 米白条石敌台垛口 + 汉白玉栏杆 + 三层三重檐翠绿琉璃城楼 + 深青金框匾。
 * 竖向 ×GATE_H、檐口起翘 ×1.3；匾宽 ×1.25（片区卡 sign）。
 */
function chinaGate(b: ParkBuild): void {
  const P = MLD_PARK
  const cg = P.chinaGate
  const p0 = place(b, 'china', cg.x, cg.z, cg.yaw)
  const p = tallPlace(p0)
  const H = GATE_H
  const k = p.k
  // 城门骑中国城城台西缘（西半边地面降 2 m）：门墩、拱圈立枋与两座敌台按最低地面实心下探，不封拱洞、不悬空
  const gateSink = sinkUnder(p0, 11.2, 4.5, 0, 0) + 0.15
  const baseY = -gateSink / H
  k.geo(VERMILION, chinaGateGeo(baseY))
  const sr = (P.chinaSideArch[1] - P.chinaSideArch[0]) / 2
  const sc = (P.chinaSideArch[0] + P.chinaSideArch[1]) / 2
  // zFront = 4.05 使厚 0.06 的立枋背面落在 4.02，离开红墙正面 4.00 防共面闪烁；立枋下探至 baseY 防悬空
  archRing(k, MARBLE, -sc, sr, 2.4, 4.05, 0.42, baseY)
  archRing(k, MARBLE, 0, P.chinaArchHalf, 3.0, 4.05, 0.5, baseY)
  archRing(k, MARBLE, sc, sr, 2.4, 4.05, 0.42, baseY)
  // M4 100×：三券放射楔形券石（正反两面）+ 券内暗红砖拱衬 + 中券朱红大门半敞（门钉 / 铺首衔环）
  const D = b.toon.tier === 'desktop'
  if (D) {
    voussoirs(k, 0, P.chinaArchHalf, 3.0, 0.5, 13)
    voussoirs(k, -sc, sr, 2.4, 0.42, 9)
    voussoirs(k, sc, sr, 2.4, 0.42, 9)
    archLining(k, 0, P.chinaArchHalf, 3.0)
    archLining(k, -sc, sr, 2.4)
    archLining(k, sc, sr, 2.4)
    gateDoorLeaf(k, -2.18, 2.7, 0.95)
    gateDoorLeaf(k, 2.18, 2.7, PI - 0.95)
    k.box(WOOD_DARK, 4.5, 0.14, 0.6, 0, 0.02, 2.7)
    k.box(GOLD, 4.5, 0.05, 0.62, 0, 0.14, 2.7)
    k.box(DOOR_RED, 4.5, 0.26, 0.4, 0, 3.0, 2.7)
  }
  // M4：三券拱心石雕花 + 汉白玉抱鼓石（中拱两面、边拱迎面；西坡侧下探至 baseY 防悬空）
  archCarve(k, 0, 3.0 + P.chinaArchHalf + 0.25)
  archCarve(k, -sc, 2.4 + sr + 0.21)
  archCarve(k, sc, 2.4 + sr + 0.21)
  for (const e of [-1, 1]) {
    drumStone(k, e * 2.55, 4.32, baseY)
    drumStone(k, e * 3.85, 4.32, baseY)
    drumStone(k, e * 6.85, 4.32, baseY)
    drumStone(k, e * 2.55, -4.32, 0)
  }
  // M4：条石基座收脚（券洞之间墙墩宽 1.94 内退 3 cm 防与 2.20/4.20 红拱壁共面闪烁，底面下探至 baseY 防悬空）
  const pl = k.at()
  pl.pat = PATTERN_INDEX.ashlar
  for (const e of [-1, 1]) pl.block(0xb6b7b1, 1.94, 0.44 - baseY, 8.34, e * 3.2, baseY, 0)

  // 两端米白条石敌台（内壁外退 0.08 m 离侧拱洞红壁 7.20 防 Z-fighting；主体自 0.49 起接在基座收脚之上避免内侧共面）+ 拱形小窗 + 压顶 + 垛口
  const tw = P.chinaTowerHalf[1] - P.chinaTowerHalf[0]
  const ash = k.at()
  ash.pat = PATTERN_INDEX.ashlar
  for (const e of [-1, 1]) {
    const cx = e * (P.chinaTowerHalf[0] + 0.08 + (tw + 0.12) / 2)
    ash.block(ASHLAR, tw + 0.12, 7.4 - 0.49, 9.0, cx, 0.49, 0)
    // M4 敌台基座收脚：内壁齐平 7.28 不侵入侧拱洞，底面下探至 baseY 防悬空
    ash.block(0xb6b7b1, tw + 0.24, 0.49 - baseY, 9.3, cx + e * 0.06, baseY, 0)
    k.box(0x3a3430, 0.7, 1.1, 0.06, cx, 4.4, 4.52)
    k.cyl(0x3a3430, 0.35, 0.35, 0.06, 10, cx, 4.95, 4.52, 0, PI / 2, 0)
  }
  k.box(CREAM, 22.8, 0.3, 9.2, 0, 7.5, 0)
  for (const e of [-1, 1]) {
    const [x0, x1] = e > 0 ? [7.4, 11.3] : [-11.3, -7.4]
    crenels(k, CREAM, x0, x1, 7.65, 4.3, 0.45, 0.8, 0.95, 1.3)
    crenels(k, CREAM, x0, x1, 7.65, -4.3, 0.45, 0.8, 0.95, 1.3)
    // M4：垛口石压顶线条（逐齿盖帽，与 crenels 同位）
    const s = (x0 + x1) / 2 - 1.95 + 0.65
    for (let i = 0; i < 3; i++) for (const f of [-1, 1]) k.box(0xe6e5df, 0.92, 0.09, 0.56, s + i * 1.3, 8.64, f * 4.3)
  }
  balustrade(k, MARBLE, -7.2, 7.2, 7.65, 4.3, 0.95, 1.6)
  balustrade(k, MARBLE, -7.2, 7.2, 7.65, -4.3, 0.95, 1.6)

  // 敌台上绿瓦歇山小亭（山花朝前）
  for (const e of [-1, 1]) {
    const x = e * 9.2
    k.block(DECK_GREY, 3.0, 0.25, 3.0, x, 7.65, 0)
    for (const cx of [-1.05, 1.05]) for (const cz of [-1.05, 1.05]) k.cyl(VERMILION, 0.13, 0.13, 2.4, 8, x + cx, 7.9, cz)
    k.box(BEAM_TEAL, 2.5, 0.22, 2.5, x, 10.2, 0)
    xieshan(k, { w: 2.5, d: 2.5, h: 1.5, overhang: 0.75, curl: 0.9, paint: GATE_LOWER, gable: 0xc8502e, finial: GOLD }, x, 10.32, 0, PI / 2)
    p.neon.box(WARM, 2.4, 0.08, 0.08, x, 10.06, 1.29)
    hungLantern(p0, x, 9.6 * H, 1.75, 0.8, 10.36 * H)
  }

  // 城楼三层三重檐：朱红柱廊 + 红墙窗 + 青绿金线额枋 → 下檐翠绿琉璃 → 二层红墙 → 中檐翠绿琉璃 → 三层红墙 → 顶檐翠绿金脊歇山
  const tz = -0.2
  k.block(DECK_GREY, 15.2, 0.3, 6.6, 0, 7.65, tz)
  for (let i = 0; i < 6; i++) for (const lz of [-2.8, 2.4]) k.cyl(VERMILION, 0.26, 0.26, 3.4, 8, -6.5 + i * 2.6, 7.95, lz)
  k.block(WALL_RED, 13.4, 3.0, 4.4, 0, 7.95, tz)
  for (let i = 0; i < 4; i++) {
    win(p, -4.5 + i * 3, 9.6, tz + 2.24, 1.6, 1.4)
    carvedWin(k, -4.5 + i * 3, 9.6, tz + 2.24, 1.6, 1.4)
  }
  // M4：首层柱头雀替 + 下檐斗拱群（坐斗翘昂横枋，前后带昂、两山简作）
  for (let i = 0; i < 6; i++) for (const lz of [-2.8, 2.4]) for (const e of [-1, 1]) k.box(DOUG_RED, 0.5, 0.16, 0.13, -6.5 + i * 2.6 + e * 0.42, 10.78, lz, 0, 0, e * 0.5)
  for (let i = 0; i < 11; i++) for (const f of [-1, 1]) dougong(k, -7.8 + i * 1.56, 11.33, tz + f * 2.62, f > 0 ? 0 : PI, 0.85, true)
  for (let i = 0; i < 3; i++) for (const e of [-1, 1]) dougong(k, e * 6.55, 11.33, tz - 1.8 + i * 1.8, (e * PI) / 2, 0.7, false)
  k.box(BEAM_TEAL, 15.0, 0.42, 5.8, 0, 11.12, tz)
  k.box(GOLD, 15.1, 0.08, 5.9, 0, 10.88, tz)
  paintRoof(k, { ...hipShape(18.6, 9.6, 9.0), h: 2.6, curl: 1.3, flare: 0.72, thick: 0.28, tMax: 0.55, rows: 2, cols: 6 }, GATE_LOWER, 0, 11.33, tz)
  eaveTiles(k, 8.8, 11.33, tz, 4.8, 1.3, 0.62)
  if (D) {
    // M4 100×：下檐筒瓦垄肋 + 四条弧曲垂脊（随曲面起翘）+ 飞椽 + 额枋彩画 + 柱础
    tileRibs(k, 9.3, 4.8, 4.5, 2.6, 1.3, 0.72, 0.55, 11.33, tz, 9)
    for (const ex of [-1, 1]) for (const ez of [-1, 1]) curvedHip(k, 9.3, 4.8, 4.5, 2.6, 1.3, 0.72, 0.55, 11.33, tz, ex, ez, 1)
    flyRafters(k, 8.8, 11.33, tz, 4.8, 1.3, 0.28, 22)
    paintedBeam(k, 7.2, 11.12, tz, 2.9, 10)
    for (let i = 0; i < 6; i++) for (const lz of [-2.8, 2.4]) k.block(MARBLE, 0.66, 0.16, 0.66, -6.5 + i * 2.6, 7.95, lz)
  } else {
    for (const ex of [-1, 1]) for (const ez of [-1, 1]) hipRidge(k, [ex * 9.6, 12.5, tz + ez * 5.0], [ex * 6.9, 12.75, tz + ez * 2.3], 1)
  }
  // 总高锁 18.4（× GATE_H = 23.9 m）：PLAN_VISTAS arrival-flyingTower 要求下车点看城楼仰角 ≈ 15.6°、飞翔塔冠从其上露出
  k.block(WALL_RED, 11.6, 1.75, 4.2, 0, 12.2, tz)
  k.box(BEAM_TEAL, 11.8, 0.24, 4.4, 0, 13.85, tz)
  for (let i = 0; i < 4; i++) {
    win(p, -3.6 + i * 2.4, 13.3, tz + 2.13, 1.5, 0.6)
    carvedWin(k, -3.6 + i * 2.4, 13.3, tz + 2.13, 1.5, 0.6)
  }
  for (let i = 0; i < 9; i++) for (const f of [-1, 1]) dougong(k, -6.4 + i * 1.6, 13.97, tz + f * 2.05, f > 0 ? 0 : PI, 0.7, false)
  for (let i = 0; i < 2; i++) for (const e of [-1, 1]) dougong(k, e * 5.5, 13.97, tz - 1.1 + i * 2.2, (e * PI) / 2, 0.6, false)
  // 二 / 三层平座 + 汉白玉栏杆（实拍「白栏杆层层收分」：逐层内收）+ M4 挑出回廊托座 / 望柱莲头
  k.block(MARBLE, 12.8, 0.16, 5.4, 0, 12.75, tz)
  for (let i = 0; i < 5; i++) for (const f of [-1, 1]) k.box(MARBLE, 0.2, 0.24, 0.34, -5 + i * 2.5, 12.62, tz + f * 2.5)
  for (const f of [-1, 1]) balustrade(k, MARBLE, -6.2, 6.2, 12.91, tz + f * 2.62, 0.55, 1.25)
  for (let i = 0; i <= 10; i++) for (const f of [-1, 1]) k.cone(MARBLE, 0.07, 0.12, 4, -6.2 + i * 1.24, 13.63, tz + f * 2.62)
  k.block(MARBLE, 9.8, 0.14, 4.4, 0, 14.96, tz)
  for (let i = 0; i < 4; i++) for (const f of [-1, 1]) k.box(MARBLE, 0.18, 0.2, 0.3, -3.6 + i * 2.4, 14.85, tz + f * 2.0)
  for (const f of [-1, 1]) balustrade(k, MARBLE, -4.7, 4.7, 15.1, tz + f * 2.12, 0.45, 1.2)
  paintRoof(k, { ...hipShape(15.0, 7.6, 7.2), h: 1.6, curl: 1.1, flare: 0.62, thick: 0.22, tMax: 0.55, rows: 2, cols: 5 }, GATE_LOWER, 0, 13.95, tz)
  eaveTiles(k, 7.0, 13.95, tz, 3.8, 1.1, 0.62)
  if (D) {
    tileRibs(k, 7.5, 3.8, 3.6, 1.6, 1.1, 0.62, 0.55, 13.95, tz, 7)
    for (const ex of [-1, 1]) for (const ez of [-1, 1]) curvedHip(k, 7.5, 3.8, 3.6, 1.6, 1.1, 0.62, 0.55, 13.95, tz, ex, ez, 1)
    flyRafters(k, 7.0, 13.95, tz, 3.8, 1.1, 0.22, 16)
    paintedBeam(k, 5.6, 13.85, tz, 2.2, 8)
  } else {
    for (const ex of [-1, 1]) for (const ez of [-1, 1]) hipRidge(k, [ex * 8.0, 14.95, tz + ez * 4.05], [ex * 5.6, 14.9, tz + ez * 1.85], 1)
  }
  k.block(WALL_RED, 8.8, 1.4, 3.4, 0, 14.7, tz)
  k.box(BEAM_TEAL, 9.0, 0.24, 3.6, 0, 15.98, tz)
  for (let i = 0; i < 3; i++) {
    win(p, -2.4 + i * 2.4, 15.35, tz + 1.73, 1.2, 0.6)
    carvedWin(k, -2.4 + i * 2.4, 15.35, tz + 1.73, 1.2, 0.6)
  }
  for (let i = 0; i < 7; i++) for (const f of [-1, 1]) dougong(k, -5.4 + i * 1.8, 16.1, tz + f * 1.65, f > 0 ? 0 : PI, 0.6, false)
  for (const e of [-1, 1]) for (const ez of [-1, 1]) dougong(k, e * 4.3, 16.1, tz + ez * 1.1, (e * PI) / 2, 0.5, false)
  xieshan(k, { w: 8.8, d: 3.4, h: 2.3, overhang: 1.6, curl: 1.3, paint: GATE_TOP, gable: 0xc8502e, finial: GOLD }, 0, 16.1, tz)
  eaveTiles(k, 5.5, 16.1, tz, 3.3, 1.3, 0.62)
  // M4：顶檐四角垂脊吻兽 + 仙人 + 正脊鎏金宝瓶
  for (const ex of [-1, 1]) for (const ez of [-1, 1]) {
    hipRidge(k, [ex * 6.68, 17.4, tz + ez * 3.68], [ex * 3.0, 18.45, tz], 3)
    k.cone(GOLD, 0.09, 0.24, 4, ex * 6.4, 17.55, tz + ez * 3.5)
  }
  k.cyl(GOLD, 0.17, 0.11, 0.34, 6, 0, 18.5, tz)
  k.ball(GOLD, 0.19, 0, 18.95, tz, 8, 5)
  k.cone(GOLD, 0.06, 0.2, 4, 0, 19.1, tz)
  if (D) {
    // M4 100×：顶檐瓦垄 / 飞椽 + 三重檐共 12 只翼角鎏金风铃
    tileRibs(k, 6.0, 3.3, 2.865, 2.3, 1.3, 0.78, 0.92, 16.1, tz, 5)
    flyRafters(k, 5.5, 16.1, tz, 3.3, 1.3, 0.276, 12)
    for (const ex of [-1, 1]) for (const ez of [-1, 1]) {
      cornerBell(k, ...cornerTip(9.3, 4.8, 1.3, 0.72, 11.33, tz, ex, ez))
      cornerBell(k, ...cornerTip(7.5, 3.8, 1.1, 0.62, 13.95, tz, ex, ez))
      cornerBell(k, ...cornerTip(6.0, 3.3, 1.3, 0.78, 16.1, tz, ex, ez))
    }
  }

  // 深青金框「歡樂中國城」匾（宽 ×1.25）：中拱拱圈之上（7.41）、压顶之下（9.56），等比不拉伸
  const sw = 7.0
  const sh = signH('china', sw)
  const fh = sh + 0.18
  const sy = 7.55 + fh / 2
  p0.k.box(GOLD, sw + 0.3, fh, 0.1, 0, sy, 4.04)
  sign(p0, 'china', sw, 0, sy, 4.12)
  glow(p0, 0, sy, 4.7, 0xfff0d0, 1.9)

  // 夜：宫灯（中国城灯笼自发光 = 样板 G 层唯一夜景件）+ 檐下暖光带 + 下 / 中檐金色跑马
  for (const e of [-1, 1]) {
    // 压顶底 7.35 下挂；城楼下檐底 ≈ 11.1、中檐底 ≈ 14.3 下挂（让开额枋金线 / 暖光带）
    hungLantern(p0, e * 4.5, 6.8 * H, 4.55, 1.3, 7.36 * H)
    hungLantern(p0, e * 5.3, 10.4 * H, tz + 3.6, 1.2, 11.15 * H)
    hungLantern(p0, e * 4.6, 13.25 * H, tz + 3.25, 1.0, 13.9 * H)
  }
  // M4：三重檐角八角大红宫灯（金顶盖红流苏，灯体进 neon 夜亮）
  for (const ex of [-1, 1]) for (const ez of [-1, 1]) {
    octLantern(p0, ex * 8.7, 11.15 * H, tz + ez * 4.45, 1.1, 12.05 * H)
    octLantern(p0, ex * 7.0, 13.45 * H, tz + ez * 3.55, 0.9, 14.5 * H)
    octLantern(p0, ex * 5.5, 15.7 * H, tz + ez * 3.05, 0.8, 16.85 * H)
  }
  for (const f of [-1, 1]) p.neon.box(WARM, 15.2, 0.1, 0.1, 0, 10.8, tz + f * 3.0)
  p.neon.box(WARM, 11.8, 0.08, 0.08, 0, 13.68, tz + 2.25)
  p.neon.box(WARM, 9.0, 0.08, 0.08, 0, 15.8, tz + 1.85)
  const ch = p0.chase
  for (let i = 0; i < 20; i++) {
    ch.phase = i / 20
    ch.box(0xffe08a, 0.16, 0.16, 0.16, -8 + (i * 16) / 19, 11.0 * H, tz + 4.86)
  }
  for (let i = 0; i < 14; i++) {
    ch.phase = i / 14
    ch.box(0xffe08a, 0.14, 0.14, 0.14, -6.2 + (i * 12.4) / 13, 13.88 * H, tz + 3.85)
  }
  ch.phase = 0

  // 西城墙（x = 134 北到湖岸、南接园区围墙），外侧（西）垛口；R1b-5：南段补到与园区北围墙相交（原留 ≈ 1 m 缝）
  const north = cg.z - P.chinaTowerHalf[1]
  const south = cg.z + P.chinaTowerHalf[1]
  // R1b-5b：城墙同敌台白灰毛石（条石纹样）+ 亮灰垛口
  const wk = b.solid.china.at()
  wk.pat = PATTERN_INDEX.ashlar
  crenelWall(wk, [P.chinaWallX, P.chinaWallNorthZ], [P.chinaWallX, north], 5.5, 1.8, CREAM, 0, WALL_ASHLAR)
  crenelWall(wk, [P.chinaWallX, south], [P.chinaWallX, chinaWallSouthEnd()], 5.5, 1.8, CREAM, 0, WALL_ASHLAR)
  // M4：城墙垛口石压顶线条（与 crenelWall 垛齿同位盖帽）
  const wkc = b.solid.china.at()
  for (const [az, cz] of [[P.chinaWallNorthZ, north], [south, chinaWallSouthEnd()]] as const) {
    const len = cz - az
    if (Math.abs(len) < 0.05) continue
    const nz = Math.sign(len)
    const m = Math.max(1, Math.floor(Math.abs(len) / 2.2))
    for (let j = 0; j < m; j++) {
      const t = (j + 0.5) / m
      wkc.box(0xe6e5df, 0.56, 0.08, 1.2, P.chinaWallX - nz * 0.75, 7.29, az + len * t)
    }
  }
  // M4 100×：广场入口两侧仿古石刻宫灯柱（门前 23 m、路中心线两侧 ±4.1 m，面朝城楼）
  if (D) {
    for (const e of [-1, 1]) {
      const w = localToWorld(cg.x, cg.z, cg.yaw, e * 4.1, 23.0)
      stoneLampPost(place(b, 'china', w.x, w.z, PI / 2))
      b.extra.push({ kind: 'circle', x: w.x, z: w.z, r: 0.34, label: 'china-stone-lamp' })
    }
  }
  b.clear.push({ x: cg.x, z: cg.z, r: 15 })
}

const STONE = 0xc9c1b0

/** 蹲坐石狮（面朝局部 +z）：须弥座（坡肩下探裙座防悬空）+ 后身 + 前腿 + 鬃毛头 + 绣球。桌面档 100×：三层须弥座 / 卷鬃 / 绶带铃铛 / 尾卷。 */
function stoneLion(p: Place): void {
  const k = p.k
  const s = sinkUnder(p, 0.85, 1.0, 0, 0, 0.4)
  if (p.b.toon.tier !== 'desktop') {
    if (s > 0.02) k.block(0x8e8677, 1.38, s + 0.15, 1.78, 0, -(s + 0.15), 0)
    k.block(0xa8a090, 1.3, 0.22, 1.7, 0, 0, 0)
    k.block(0xd6cfbf, 1.1, 0.72, 1.5, 0, 0.22, 0)
    k.box(0xa8a090, 1.16, 0.08, 1.56, 0, 0.9, 0)
    k.ball(STONE, 0.42, 0, 1.3, -0.2, 8, 6, 1.0, 0.95, 1.15)
    for (const e of [-1, 1]) k.block(STONE, 0.17, 0.62, 0.2, e * 0.2, 0.94, 0.32)
    k.ball(0xb3aa98, 0.4, 0, 1.78, 0.14, 8, 6, 0.95, 1.0, 0.85)
    k.ball(STONE, 0.3, 0, 1.86, 0.36, 8, 6)
    for (const e of [-1, 1]) k.ball(0x2a2622, 0.05, e * 0.11, 1.92, 0.63, 6, 4)
    k.ball(0xb3aa98, 0.15, 0.32, 1.08, 0.5, 6, 4)
    if (s <= 0.08) shade(p, 1.8, 2.1)
    return
  }
  // 坡肩下探裙座 + 三层须弥座（下枋 / 束腰 / 上枋）+ 正面雕花 panel
  if (s > 0.02) k.block(0x8e8677, 1.58, s + 0.15, 1.98, 0, -(s + 0.15), 0)
  k.block(0xa8a090, 1.5, 0.26, 1.9, 0, 0, 0)
  k.block(0xbfb7a5, 1.24, 0.42, 1.64, 0, 0.26, 0)
  k.block(0xd6cfbf, 1.42, 0.16, 1.82, 0, 0.68, 0)
  k.box(0xa8a090, 1.48, 0.08, 1.88, 0, 0.84, 0)
  k.plane(0xb3aa98, 0.8, 0.3, 0, 0.47, 0.83)
  // 后身 + 胸
  k.ball(STONE, 0.44, 0, 1.34, -0.22, 8, 6, 1.05, 0.95, 1.15)
  k.ball(0xb3aa98, 0.3, 0, 1.42, 0.16, 6, 4, 1.1, 1.0, 0.9)
  for (const e of [-1, 1]) {
    k.block(STONE, 0.18, 0.66, 0.22, e * 0.21, 0.92, 0.34)
    k.box(0xb3aa98, 0.22, 0.1, 0.3, e * 0.21, 0.92, 0.42)
  }
  // 头 + 吻 + 眼 + 耳
  k.ball(0xb3aa98, 0.4, 0, 1.86, 0.14, 8, 6, 0.95, 1.0, 0.85)
  k.box(STONE, 0.3, 0.2, 0.22, 0, 1.78, 0.42)
  for (const e of [-1, 1]) {
    k.ball(0x2a2622, 0.05, e * 0.12, 1.96, 0.46, 6, 4)
    k.cone(0xb3aa98, 0.07, 0.12, 4, e * 0.26, 2.14, 0.05)
  }
  // 卷鬃一圈
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU
    k.ball(0xa89f8c, 0.11, Math.sin(a) * 0.36, 1.86 + Math.cos(a) * 0.3, 0.0, 6, 4)
  }
  // 绶带 + 金铃 + 绣球（右前爪）+ 尾卷
  k.box(0x8c1d1a, 0.5, 0.07, 0.06, 0, 1.56, 0.34)
  k.ball(GOLD, 0.07, 0, 1.48, 0.4, 6, 4)
  k.ball(MARBLE, 0.16, 0.3, 1.02, 0.52, 6, 4)
  k.plane(0x8c1d1a, 0.3, 0.06, 0.3, 1.02, 0.69)
  k.ball(0xa89f8c, 0.13, 0, 1.5, -0.62, 6, 4)
  if (s <= 0.08) shade(p, 1.8, 2.1)
}

/** 广场入口仿古石刻宫灯柱：须弥座（坡地自动下探）+ 雕箍石柱 + 石框四面棂窗灯室（neon 夜亮）+ 四坡石顶金珠。 */
function stoneLampPost(p: Place): void {
  const k = p.k
  const s = sinkUnder(p, 0.4, 0.4, 0, 0, 0.3)
  if (s > 0.02) k.block(0x8e8677, 0.78, s + 0.15, 0.78, 0, -(s + 0.15), 0)
  k.block(0xa8a090, 0.72, 0.26, 0.72, 0, 0, 0)
  k.block(0xbfb7a5, 0.56, 0.34, 0.56, 0, 0.26, 0)
  k.block(0xa8a090, 0.66, 0.1, 0.66, 0, 0.6, 0)
  k.cyl(STONE, 0.15, 0.12, 2.3, 6, 0, 0.7, 0)
  k.cyl(0xb3aa98, 0.17, 0.17, 0.08, 6, 0, 1.5, 0)
  k.cyl(0xb3aa98, 0.16, 0.16, 0.08, 6, 0, 2.4, 0)
  k.block(0xa8a090, 0.5, 0.08, 0.5, 0, 3.0, 0)
  for (const e1 of [-1, 1]) for (const e2 of [-1, 1]) k.box(STONE, 0.07, 0.5, 0.07, e1 * 0.21, 3.3, e2 * 0.21)
  for (const [fx, fz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
    p.neon.plane(WARM, 0.3, 0.4, fx * 0.22, 3.3, fz * 0.22, Math.atan2(fx, fz))
  }
  k.block(0xa8a090, 0.56, 0.08, 0.56, 0, 3.56, 0)
  k.cone(0x8a8478, 0.44, 0.3, 4, 0, 3.64, 0, PI / 4)
  k.ball(GOLD, 0.09, 0, 4.0, 0, 6, 4)
  glow(p, 0, 3.3, 0, 0xffc06a, 1.0)
  if (s <= 0.08) shade(p, 1.0, 1.0)
}

/** 城门前宫灯柱：朱红柱 + 横担双宫灯 + 正面蓝底竖幅（实拍 vr720_05 门前灯柱挂蓝幅）；底座按坡下探防悬空。 */
function gateLanternPost(p: Place): void {
  const k = p.k
  const s = sinkUnder(p, 0.35, 0.35, 0, 0, 0.3)
  const pad = s > 0.02 ? s + 0.15 : 0
  k.block(0x6a5a4a, 0.55, 0.4 + pad, 0.55, 0, -pad, 0)
  k.block(POLE_RED, 0.24, 4.6, 0.24, 0, 0.4, 0)
  k.ball(GOLD, 0.16, 0, 5.12, 0, 8, 5)
  k.box(POLE_RED, 1.7, 0.09, 0.09, 0, 4.72, 0)
  for (const e of [-1, 1]) hungLantern(p, e * 0.75, 4.1, 0, 1.25, 4.68)
  k.box(0x5a5e60, 0.7, 0.05, 0.05, 0, 3.45, 0.2)
  p.cloth.plane(0x2f6fc0, 0.6, 1.8, 0, 2.5, 0.22)
  p.cloth.plane(0xf2c94a, 0.6, 0.12, 0, 1.62, 0.225)
  if (s <= 0.08) shade(p, 0.9, 0.9)
}

const KIOSK_TONES: readonly { body: number; roof: number; awning: readonly [number, number] }[] = [
  { body: 0x8a2a22, roof: 0x1f5a44, awning: [0xd8452f, 0xf2c94a] },
  { body: 0x7a3a26, roof: 0x2a3a3c, awning: [0xf2c94a, 0x2f7fc0] },
]

function layoutProps(b: ParkBuild): void {
  const rnd = lcg(0xc41a0644)
  for (const it of CHINA_LAYOUT.props) {
    const p = place(b, 'china', it.at[0], it.at[1], it.yaw)
    switch (it.kind) {
      case 'lion':
        stoneLion(p)
        break
      case 'gate-lantern':
        gateLanternPost(p)
        break
      case 'long-bed':
        flowerbed(p, 'long', rnd, 5)
        break
      case 'parasol':
        parasol(p, 0, 0, PROP_COLORS.parasols[(it.tone ?? 0) % PROP_COLORS.parasols.length], 1.1)
        shade(p, 2.8, 2.8)
        break
      case 'kiosk': {
        const t = KIOSK_TONES[(it.tone ?? 0) % KIOSK_TONES.length]
        kiosk(p, t.body, t.roof, t.awning)
        break
      }
      default:
        break
    }
  }
}

function folkPlaza(b: ParkBuild): void {
  const s = MLD_SITES.folkPlaza
  const p = place(b, 'china', s.x, s.z, faceRoad(s.x, s.z, s.r))
  const R = s.r - 1
  // 土黄 / 褐灰仿古石板 + 深灰条石网格：整片范围（广场 + 秋千场地 + #150 前庭带）由地面着色器铺（spec.FOLK_PAVE，0 三角形、贴地形不埋）
  signBoard(p, 'folk', 2.4, 0, R - 2, 1.4)
  b.clear.push({ x: s.x, z: s.z, r: s.r })
  for (const l of FOLK_PAVE.lines) {
    for (let i = 0; i + 1 < l.line.length; i++) {
      const [ax, az] = l.line[i]
      const [cx, cz] = l.line[i + 1]
      const n = Math.max(1, Math.ceil(Math.hypot(cx - ax, cz - az) / 4))
      for (let k = 0; k <= n; k++) b.clear.push({ x: ax + ((cx - ax) * k) / n, z: az + ((cz - az) * k) / n, r: l.half + 1 })
    }
  }
  for (const c of FOLK_PAVE.circles) b.clear.push({ x: c.x, z: c.z, r: c.r + 1 })
  folkTrees(b)

  // 宫灯柱环（柱头挑宫灯朝广场中心）+ 柱间灯笼串
  for (const [x, z] of CHINA_LAYOUT.plazaPosts) {
    const pp = place(b, 'china', x, z, Math.atan2(s.x - x, s.z - z))
    lanternPole(pp, true)
  }
  for (const run of CHINA_LAYOUT.plazaRuns) hangRun(b, run, 1.0)
}

/**
 * 民俗广场树池（R3b，手种：不受 plantTrees 清空圈限制）：广场外沿 5 株（让开南侧园路 / 木马队列口与东出口）
 * + #150 前庭带南侧行道树（10 m 一株）；让开秋千甩幅（≤ 9 m）、排队区、伞位、机位视线。树干进碰撞。
 */
function folkTrees(b: ParkBuild): void {
  for (const { x, z, s: sc, rot } of folkTreeSpots()) {
    // 树池压到排队迷宫就不种（迷宫先排，dress/queue-maze mazeYield）
    if (mazeYield(x, z, FOLK_TREE_PIT_R)) continue
    b.trees.round.push({ x, z, s: sc, rot, tint: 0.95 })
    b.extra.push({ kind: 'circle', x, z, r: 0.28 * sc, label: 'tree' })
    // 树池：褐灰条石圈 + 种植土
    const k = place(b, 'china', x, z, 0).k
    k.cyl(0x8c7f6e, FOLK_TREE_PIT_R, FOLK_TREE_PIT_R, 0.16, 8, 0, 0, 0)
    k.cyl(0x4e3a2a, 0.7, 0.7, 0.18, 8, 0, 0, 0)
  }
}

// ── 雅趣精舍 + 跨街灯笼串 ─────────────────────────────────────────────────────────

function chinaShop(b: ParkBuild, s: MldSite): void {
  const hw = s.hw ?? 4
  const hd = s.hd ?? 3
  const p = place(b, 'china', s.x, s.z, shopYaw(s))
  const k = p.k
  jingshe(p, { hw, hd, wallH: 3.2, wall: WHITE, ...SHOP_ROOF, overhang: 1.2, curl: 0.7 })
  // 门楣木匾（盖在额枋前）+ 门侧宫灯 + 檐角幌子（纯色）
  k.box(0x3b2a20, 2.15, 0.62, 0.06, 0, 3.44, hd + 0.1)
  sign(p, 'shop', 2.0, 0, 3.44, hd + 0.14)
  for (const e of [-1, 1]) {
    k.box(0x5a3020, 0.05, 0.05, 0.45, e * 1.15, 3.32, hd + 0.25)
    hungLantern(p, e * 1.15, 2.9, hd + 0.45, 0.75, 3.3)
  }
  k.box(0x5a3020, 0.05, 0.05, 0.8, hw - 0.45, 3.3, hd + 0.4)
  p.cloth.plane(0xc4302a, 0.5, 1.5, hw - 0.45, 2.45, hd + 0.72, PI / 2)
  p.cloth.plane(GOLD, 0.52, 0.1, hw - 0.45, 1.66, hd + 0.72, PI / 2)
  shade(p, hw * 2 + 1.5, hd * 2 + 1.5)
}

/** 同侧相邻精舍（MLD_CHINA_SHOPS 下标）：南侧 0–3、北侧 4–5。 */
const SHOP_ROWS: readonly (readonly [number, number])[] = [[0, 1], [1, 2], [2, 3], [4, 5]]

/**
 * R1b-5 精舍街连续铺面：同侧相邻精舍之间补白墙瓦顶连墙（退门脸 0.8 m）+ 月洞窗 + 宫灯，街景不再露后院。
 * 连墙进碰撞（b.extra，厚 0.5）；空隙 < 0.8 或 > 8 m 的不补。
 */
function shopInfill(b: ParkBuild): void {
  const edge = (s: MldSite, toward: MldSite) => {
    const hw = s.hw ?? 4
    const hd = s.hd ?? 3
    const y = shopYaw(s)
    const l = localToWorld(s.x, s.z, y, -hw, hd - 0.8)
    const r = localToWorld(s.x, s.z, y, hw, hd - 0.8)
    return Math.hypot(l.x - toward.x, l.z - toward.z) < Math.hypot(r.x - toward.x, r.z - toward.z) ? l : r
  }
  for (const [i, j] of SHOP_ROWS) {
    const A = MLD_CHINA_SHOPS[i]
    const B = MLD_CHINA_SHOPS[j]
    const a = edge(A, B)
    const c = edge(B, A)
    const len = Math.hypot(c.x - a.x, c.z - a.z)
    if (len < 0.8 || len > 8) continue
    // 局部 +x 沿墙、+z 朝街（与 A 门脸同向）
    const ya = shopYaw(A)
    let th = Math.atan2(-(c.z - a.z), c.x - a.x)
    if (Math.sin(th) * Math.sin(ya) + Math.cos(th) * Math.cos(ya) < 0) th += PI
    const p = place(b, 'china', (a.x + c.x) / 2, (a.z + c.z) / 2, th)
    const k = p.k
    k.block(WHITE, len + 0.1, 2.7, 0.4, 0, 0, 0)
    k.block(0x8a8478, len + 0.12, 0.32, 0.44, 0, 0, 0)
    k.box(SHOP_ROOF.tile, len + 0.5, 0.2, 1.0, 0, 2.82, 0)
    k.box(SHOP_ROOF.ridge, len + 0.5, 0.16, 0.18, 0, 2.98, 0)
    k.cyl(GOLD, 0.7, 0.7, 0.02, 14, 0, 1.5, 0.19, 0, PI / 2)
    k.cyl(0x2a2622, 0.6, 0.6, 0.04, 14, 0, 1.5, 0.2, 0, PI / 2)
    hungLantern(p, 0, 2.3, 0.56, 0.7, 2.72)
    b.extra.push(wallBox([a.x, a.z], [c.x, c.z], 0.25, 'china-shop-infill'))
  }
}

/** 北排补铺面：窗上布篷 / 幌子轮换色（纯色，不写字）；小卖摊货品色。 */
const FRONT_AWNING = [0xc4302a, 0xd9a53f, 0x2a6a9a] as const
const FRONT_BANNER = [0x2f8a5a, 0xc4302a, 0x2a6a9a] as const
const STALL_GOODS = [0xe8442e, 0xf2b23a, 0x4aa6ec, 0xf27fb0, 0x55c490] as const

/**
 * R1b-5b 精舍街北排补铺面（样板 t30 左半画不再是空地）：三间小精舍（门楣「雅趣精舍」原文匾 + 窗上布篷 + 门侧宫灯 + 纯色幌子，
 * 墙高错落）+ 折角瓦顶小卖摊（柜台货品 + 檐口宫灯）。占地碰撞在 spec.layoutObstacles；这里只画 + 不种树。
 */
function northFronts(b: ParkBuild): void {
  const { shops, stall } = CHINA_LAYOUT.streetFronts
  shops.forEach((f, i) => {
    const { hw, hd, wallH } = f
    const p = place(b, 'china', f.x, f.z, f.yaw)
    const k = p.k
    jingshe(p, { hw, hd, wallH, wall: WHITE, ...SHOP_ROOF, overhang: 0.9, curl: 0.6 })
    const by = wallH + 0.24
    k.box(0x3b2a20, 2.15, 0.62, 0.06, 0, by, hd + 0.1)
    sign(p, 'shop', 2.0, 0, by, hd + 0.14)
    // 窗上斜布篷（顶边贴墙、外沿下垂 0.4 m）
    const winW = Math.max(1.2, (hw * 2 - 2.6) / 2 - 0.5)
    for (const e of [-1, 1]) p.cloth.plane(FRONT_AWNING[i % 3], winW + 0.2, 0.95, e * (hw / 2 + 0.55), 3.0, hd + 0.45, 0, -1.15)
    for (const e of [-1, 1]) {
      k.box(0x5a3020, 0.05, 0.05, 0.45, e * 1.0, wallH + 0.12, hd + 0.25)
      hungLantern(p, e * 1.0, wallH - 0.3, hd + 0.45, 0.75, wallH + 0.1)
    }
    // 幌子挑在东山墙角（布篷外 ≥ 5 cm）
    const bx = hw - 0.12
    k.box(0x5a3020, 0.05, 0.05, 0.8, bx, wallH + 0.1, hd + 0.4)
    p.cloth.plane(FRONT_BANNER[i % 3], 0.5, 1.2, bx, wallH - 0.6, hd + 0.72, PI / 2)
    p.cloth.plane(GOLD, 0.52, 0.1, bx, wallH - 1.24, hd + 0.72, PI / 2)
    shade(p, hw * 2 + 1.2, hd * 2 + 1.2)
    b.clear.push({ x: f.x, z: f.z, r: Math.hypot(hw, hd) + 1.5 })
  })
  if (!stall) return
  const { hw, hd } = stall
  const H = stall.wallH
  const p = place(b, 'china', stall.x, stall.z, stall.yaw)
  const k = p.k
  // 后墙（白墙 + 青灰墙裙）+ 四根朱红柱
  k.block(WHITE, hw * 2, H, 0.24, 0, 0, -hd + 0.12)
  k.block(0x8a8f8c, hw * 2 + 0.04, 0.6, 0.28, 0, 0, -hd + 0.12)
  for (const ex of [-1, 1]) for (const ez of [-1, 1]) k.block(POLE_RED, 0.2, H, 0.2, ex * (hw - 0.1), 0, ez * (hd - 0.1))
  // 柜台 + 金边 + 货品
  k.block(0x7a2a20, hw * 2 - 0.5, 0.95, 0.55, 0, 0, hd - 0.4)
  k.box(GOLD, hw * 2 - 0.4, 0.06, 0.62, 0, 0.98, hd - 0.4)
  for (let j = 0; j < 5; j++) k.box(STALL_GOODS[j], 0.34, 0.26, 0.3, -hw + 0.7 + (j * (hw * 2 - 1.4)) / 4, 1.14, hd - 0.42)
  xieshan(k, {
    w: hw * 2, d: hd * 2, h: 0.9, overhang: 0.55, curl: 0.5,
    paint: { tile: SHOP_ROOF.tile, under: SHOP_ROOF.under, ridge: SHOP_ROOF.ridge }, gable: SHOP_ROOF.trim, finial: SHOP_ROOF.ridge,
  }, 0, H, 0)
  for (const e of [-1, 1]) hungLantern(p, e * (hw - 0.5), H - 0.55, hd + 0.15, 0.7, H)
  shade(p, hw * 2 + 0.8, hd * 2 + 0.8)
  b.clear.push({ x: stall.x, z: stall.z, r: Math.hypot(hw, hd) + 1.5 })
}

/** 立柱（宫灯柱）：朱红柱 + 金帽；arm = 柱头朝局部 +z 挑一盏宫灯。 */
function lanternPole(p: Place, arm: boolean): void {
  const k = p.k
  k.block(0x6a5a4a, 0.48, 0.35, 0.48, 0, 0, 0)
  k.block(POLE_RED, 0.22, POLE_H, 0.22, 0, 0.35, 0)
  k.ball(GOLD, 0.15, 0, POLE_H + 0.45, 0, 8, 5)
  if (!arm) return
  k.box(POLE_RED, 0.08, 0.08, 1.05, 0, POLE_H - 0.5, 0.5)
  hungLantern(p, 0, POLE_H - 1.0, 0.95, 1.0, POLE_H - 0.54)
  shade(p, 0.8, 0.8)
}

/** 一串灯笼：Place 落在两端中点地面，端点高度按各自地面修正。 */
function hangRun(b: ParkBuild, run: LanternRun, s: number): void {
  const mx = (run.a[0] + run.c[0]) / 2
  const mz = (run.a[2] + run.c[2]) / 2
  const p = place(b, 'china', mx, mz, 0)
  const ya = groundHeight(run.a[0], run.a[2]) - p.y
  const yc = groundHeight(run.c[0], run.c[2]) - p.y
  lanternString(p, [run.a[0] - mx, run.a[1] + ya, run.a[2] - mz], [run.c[0] - mx, run.c[1] + yc, run.c[2] - mz], run.n, run.sag, s, LANTERNS)
}

function streetLanterns(b: ParkBuild): void {
  for (const [x, z] of CHINA_LAYOUT.street.poles) lanternPole(place(b, 'china', x, z, 0), false)
  for (const run of CHINA_LAYOUT.street.runs) hangRun(b, run, 1.0)
  for (const [x, z] of CHINA_LAYOUT.street.poles) b.clear.push({ x, z, r: 1.2 })
}

// ── 主题排队栏（四组） ─────────────────────────────────────────────────────────────

function queueGroups(b: ParkBuild): void {
  for (const id of Object.keys(CHINA_QUEUES) as ChinaQueueId[]) {
    const g = CHINA_QUEUES[id]
    const a = queueLanesArgs(g)
    queueLanes(place(b, 'china', a.x, a.z, a.yaw), 'china', a.x0, a.dirX, a.lanes, a.pitch, a.z0, a.z1)
    const mid = (g.rails[0] + g.rails[g.rails.length - 1]) / 2
    const [cx, cz] = queueAt(g, (g.s0 + g.s1) / 2, mid)
    b.clear.push({ x: cx, z: cz, r: (g.s1 - g.s0) / 2 + 1.5 })
  }
}

function chinaTown(b: ParkBuild): void {
  chinaGate(b)
  layoutProps(b)
  shenma(b)
  carousel(b)
  folkPlaza(b)
  swing(b)
  extremeSpin(b)
  for (const s of MLD_CHINA_SHOPS) chinaShop(b, s)
  shopInfill(b)
  northFronts(b)
  // R1b-5：门前石板广场 / 精舍街整幅石面上不种散树（plantTrees 清空圈）
  for (const c of CHINA_PAVE.forecourt) b.clear.push({ x: c.x, z: c.z, r: c.r + 1 })
  for (const l of CHINA_PAVE.street) {
    for (let i = 0; i + 1 < l.line.length; i++) {
      const [ax, az] = l.line[i]
      const [cx, cz] = l.line[i + 1]
      const n = Math.max(1, Math.ceil(Math.hypot(cx - ax, cz - az) / 4))
      for (let k = 0; k <= n; k++) b.clear.push({ x: ax + ((cx - ax) * k) / n, z: az + ((cz - az) * k) / n, r: l.half })
    }
  }
  streetLanterns(b)
  queueGroups(b)
  b.extra.push(...CHINA_SPEC.obstacles)
}
