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
import { MLD_CHINA_SHOPS, MLD_PARK, MLD_SHOTS_ALL, MLD_SITES, chinaWallSouthEnd, localToWorld, wallBox, type MldSite } from '../../../contract.ts'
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
  DARK, GOLD, MARBLE, VERMILION, WALL_ASHLAR, WARM, WHITE, crenelWall, faceRoad, frontToRoad, glow, place, shade, sign, signBoard, signH, win, winRow,
  type ParkBuild, type Place,
} from '../../kits/legacy.ts'
import { PROP_COLORS, flowerbed, kiosk, parasol, queueLanes } from '../../kits/props.ts'
import { queueAt, queueLanesArgs } from '../queues.ts'
import {
  CHINA_LAYOUT, CHINA_PAVE, CHINA_QUEUES, CHINA_SPEC, FOLK_PAVE, SPIN_RIG, SWING_RIG, shopYaw, spinState, swingState, type ChinaQueueId, type LanternRun,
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

/** 三连券拱城门：外轮廓沿底边绕过 3 个拱洞（简单多边形，不用 holes）。 */
function chinaGateGeo(): THREE.BufferGeometry {
  const P = MLD_PARK
  const W = P.chinaTowerHalf[1]
  const [s0, s1] = P.chinaSideArch
  const sr = (s1 - s0) / 2
  const sc = (s0 + s1) / 2
  const sh = new THREE.Shape()
  sh.moveTo(-W, 0)
  const arch = (cx: number, r: number, spring: number) => {
    sh.lineTo(cx - r, 0)
    sh.lineTo(cx - r, spring)
    sh.absarc(cx, spring, r, Math.PI, 0, true)
    sh.lineTo(cx + r, 0)
  }
  arch(-sc, sr, 2.4)
  arch(0, P.chinaArchHalf, 3.0)
  arch(sc, sr, 2.4)
  sh.lineTo(W, 0)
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
  k.geo(VERMILION, chinaGateGeo())
  const sr = (P.chinaSideArch[1] - P.chinaSideArch[0]) / 2
  const sc = (P.chinaSideArch[0] + P.chinaSideArch[1]) / 2
  archRing(k, MARBLE, -sc, sr, 2.4, 4.03, 0.42)
  archRing(k, MARBLE, 0, P.chinaArchHalf, 3.0, 4.03, 0.5)
  archRing(k, MARBLE, sc, sr, 2.4, 4.03, 0.42)

  // 两端米白条石敌台（外侧多出 0.2 m 防共面）+ 拱形小窗 + 压顶 + 垛口；中段前后汉白玉栏杆
  const tw = P.chinaTowerHalf[1] - P.chinaTowerHalf[0]
  const ash = k.at()
  ash.pat = PATTERN_INDEX.ashlar
  for (const e of [-1, 1]) {
    const cx = e * (P.chinaTowerHalf[0] + (tw + 0.2) / 2)
    ash.block(ASHLAR, tw + 0.2, 7.4, 9.0, cx, 0, 0)
    k.box(0x3a3430, 0.7, 1.1, 0.06, cx, 4.4, 4.52)
    k.cyl(0x3a3430, 0.35, 0.35, 0.06, 10, cx, 4.95, 4.52, 0, PI / 2, 0)
  }
  k.box(CREAM, 22.8, 0.3, 9.2, 0, 7.5, 0)
  for (const e of [-1, 1]) {
    const [x0, x1] = e > 0 ? [7.4, 11.3] : [-11.3, -7.4]
    crenels(k, CREAM, x0, x1, 7.65, 4.3, 0.45, 0.8, 0.95, 1.3)
    crenels(k, CREAM, x0, x1, 7.65, -4.3, 0.45, 0.8, 0.95, 1.3)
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
  for (let i = 0; i < 4; i++) win(p, -4.5 + i * 3, 9.6, tz + 2.24, 1.6, 1.4)
  k.box(BEAM_TEAL, 15.0, 0.42, 5.8, 0, 11.12, tz)
  k.box(GOLD, 15.1, 0.08, 5.9, 0, 10.88, tz)
  paintRoof(k, { ...hipShape(18.6, 9.6, 9.0), h: 2.6, curl: 1.3, flare: 0.72, thick: 0.28, tMax: 0.55, rows: 2, cols: 6 }, GATE_LOWER, 0, 11.33, tz)
  // 总高锁 18.4（× GATE_H = 23.9 m）：PLAN_VISTAS arrival-flyingTower 要求下车点看城楼仰角 ≈ 15.6°、飞翔塔冠从其上露出
  k.block(WALL_RED, 11.6, 1.75, 4.2, 0, 12.2, tz)
  k.box(BEAM_TEAL, 11.8, 0.24, 4.4, 0, 13.85, tz)
  for (let i = 0; i < 4; i++) win(p, -3.6 + i * 2.4, 13.3, tz + 2.13, 1.5, 0.6)
  // 二 / 三层平座 + 汉白玉栏杆（实拍「白栏杆层层收分」：逐层内收）
  k.block(MARBLE, 12.8, 0.16, 5.4, 0, 12.75, tz)
  for (const f of [-1, 1]) balustrade(k, MARBLE, -6.2, 6.2, 12.91, tz + f * 2.62, 0.55, 1.25)
  k.block(MARBLE, 9.8, 0.14, 4.4, 0, 14.96, tz)
  for (const f of [-1, 1]) balustrade(k, MARBLE, -4.7, 4.7, 15.1, tz + f * 2.12, 0.45, 1.2)
  paintRoof(k, { ...hipShape(15.0, 7.6, 7.2), h: 1.6, curl: 1.1, flare: 0.62, thick: 0.22, tMax: 0.55, rows: 2, cols: 5 }, GATE_LOWER, 0, 13.95, tz)
  k.block(WALL_RED, 8.8, 1.4, 3.4, 0, 14.7, tz)
  k.box(BEAM_TEAL, 9.0, 0.24, 3.6, 0, 15.98, tz)
  for (let i = 0; i < 3; i++) win(p, -2.4 + i * 2.4, 15.35, tz + 1.73, 1.2, 0.6)
  xieshan(k, { w: 8.8, d: 3.4, h: 2.3, overhang: 1.6, curl: 1.3, paint: GATE_TOP, gable: 0xc8502e, finial: GOLD }, 0, 16.1, tz)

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
  b.clear.push({ x: cg.x, z: cg.z, r: 15 })
}

const STONE = 0xc9c1b0

/** 蹲坐石狮（面朝局部 +z）：须弥座 + 后身 + 前腿 + 鬃毛头 + 绣球。 */
function stoneLion(p: Place): void {
  const k = p.k
  k.block(0xa8a090, 1.3, 0.22, 1.7, 0, 0, 0)
  k.block(0xd6cfbf, 1.1, 0.72, 1.5, 0, 0.22, 0)
  k.box(0xa8a090, 1.16, 0.08, 1.56, 0, 0.9, 0)
  k.ball(STONE, 0.42, 0, 1.3, -0.2, 8, 6, 1.0, 0.95, 1.15)
  for (const e of [-1, 1]) k.block(STONE, 0.17, 0.62, 0.2, e * 0.2, 0.94, 0.32)
  k.ball(0xb3aa98, 0.4, 0, 1.78, 0.14, 8, 6, 0.95, 1.0, 0.85)
  k.ball(STONE, 0.3, 0, 1.86, 0.36, 8, 6)
  for (const e of [-1, 1]) k.ball(0x2a2622, 0.05, e * 0.11, 1.92, 0.63, 6, 4)
  k.ball(0xb3aa98, 0.15, 0.32, 1.08, 0.5, 6, 4)
  shade(p, 1.8, 2.1)
}

/** 城门前宫灯柱：朱红柱 + 横担双宫灯 + 正面蓝底竖幅（实拍 vr720_05 门前灯柱挂蓝幅）。 */
function gateLanternPost(p: Place): void {
  const k = p.k
  k.block(0x6a5a4a, 0.55, 0.4, 0.55, 0, 0, 0)
  k.block(POLE_RED, 0.24, 4.6, 0.24, 0, 0.4, 0)
  k.ball(GOLD, 0.16, 0, 5.12, 0, 8, 5)
  k.box(POLE_RED, 1.7, 0.09, 0.09, 0, 4.72, 0)
  for (const e of [-1, 1]) hungLantern(p, e * 0.75, 4.1, 0, 1.25, 4.68)
  k.box(0x5a5e60, 0.7, 0.05, 0.05, 0, 3.45, 0.2)
  p.cloth.plane(0x2f6fc0, 0.6, 1.8, 0, 2.5, 0.22)
  p.cloth.plane(0xf2c94a, 0.6, 0.12, 0, 1.62, 0.225)
  shade(p, 0.9, 0.9)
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

/** 机位视线走廊（机位 → 落点前方 14 m，近宽 3.5 m、每米外扩 0.3 m）：手种树不进。 */
function inShotCorridor(x: number, z: number): boolean {
  for (const s of MLD_SHOTS_ALL) {
    const back = s.boom * Math.cos(s.pitch)
    const fx = -Math.sin(s.yaw)
    const fz = -Math.cos(s.yaw)
    const vx = x - (s.x - fx * back)
    const vz = z - (s.z - fz * back)
    const along = vx * fx + vz * fz
    if (along < -3 || along > back + 14) continue
    if (Math.abs(vx * fz - vz * fx) < 3.5 + Math.max(0, along) * 0.3) return true
  }
  return false
}

/**
 * 民俗广场树池（R3b，手种：不受 plantTrees 清空圈限制）：广场外沿 5 株（让开南侧园路 / 木马队列口与东出口）
 * + #150 前庭带南侧行道树（10 m 一株）；让开秋千甩幅（≤ 9 m）、排队区、伞位、机位视线。树干进碰撞。
 */
function folkTrees(b: ParkBuild): void {
  const s = MLD_SITES.folkPlaza
  const sw = MLD_SITES.swing
  const ring = [45, 135, 180, 225, 270].map((deg): XZ => [s.x + Math.sin((deg / 180) * PI) * 21.8, s.z + Math.cos((deg / 180) * PI) * 21.8])
  const lane: XZ[] = []
  for (const l of FOLK_PAVE.lines) {
    const off = l.half - 0.8
    let acc = 4
    for (let i = 0; i + 1 < l.line.length; i++) {
      const [ax, az] = l.line[i]
      const [cx, cz] = l.line[i + 1]
      const len = Math.hypot(cx - ax, cz - az)
      const tx = (cx - ax) / len
      const tz = (cz - az) / len
      // 左法向 (−tz, tx)：#150 此段自西向东，指向南侧（背离广场）
      for (; acc < len; acc += 10) lane.push([ax + tx * acc - tz * off, az + tz * acc + tx * off])
      acc -= len
    }
  }
  const queues = (Object.keys(CHINA_QUEUES) as ChinaQueueId[]).map(id => {
    const g = CHINA_QUEUES[id]
    const [x, z] = queueAt(g, (g.s0 + g.s1) / 2, (g.rails[0] + g.rails[g.rails.length - 1]) / 2)
    return { x, z, r: (g.s1 - g.s0) / 2 + 3 }
  })
  const parasols = CHINA_LAYOUT.props.filter(p => p.kind === 'parasol').map(p => p.at)
  const ok = ([x, z]: XZ): boolean =>
    Math.hypot(x - sw.x, z - sw.z) >= 12.5 &&
    !queues.some(q => Math.hypot(x - q.x, z - q.z) < q.r) &&
    !parasols.some(([px, pz]) => Math.hypot(x - px, z - pz) < 4) &&
    !inShotCorridor(x, z)
  const keep = [...ring.filter(ok), ...lane.filter(p => Math.hypot(p[0] - s.x, p[1] - s.z) > s.r + 3 && ok(p))]
  keep.forEach(([x, z], n) => {
    const sc = 1.0 + ((n * 7) % 5) * 0.05
    b.trees.round.push({ x, z, s: sc, rot: n * 1.37, tint: 0.95 })
    b.extra.push({ kind: 'circle', x, z, r: 0.28 * sc, label: 'tree' })
    // 树池：褐灰条石圈 + 种植土
    const k = place(b, 'china', x, z, 0).k
    k.cyl(0x8c7f6e, 0.85, 0.85, 0.16, 8, 0, 0, 0)
    k.cyl(0x4e3a2a, 0.7, 0.7, 0.18, 8, 0, 0, 0)
  })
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
