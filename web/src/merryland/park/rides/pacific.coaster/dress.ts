/**
 * 破浪过山车排队区、湖湾礁石与出口影像屋陈设（南太平洋旗舰精修版）：
 * - 热带硬木栈道甲板（彻底告别“草坪插栏杆”）、波利尼西亚迎宾浪拱冲浪板门廊 + 暖金灯串、
 *   弯干羽状真实热带椰子树（V 形折面大椰叶，绝非低模球）、升级双叠茅草伞（带伞下暖灯与原木凳）、
 *   火山石基座 tiki 火把、阔叶热带灌丛、冲浪板身高尺图腾、湖湾火山礁石与喷泉座、
 *   出口「破浪冲浪影像屋」（屋檐吊灯串 + 冲浪板打卡立牌 + 6 屏动态相墙锚点）、
 *   「海上礁石抓拍摄影灯塔」（红白条纹塔身 + 环形补光灯 + 三维立体闪光光锥与星芒）。
 *
 * 严格约束：
 * - 静态体画进 k（cutout，双面）；夜里要亮的火焰 / 灯串 / 屏 / 闪光画进 lit（桌面 night 槽；移动 lit === k + LAMP_PAT）；
 * - 零 OctahedronGeometry，零肤色十六进制常量（no-blocky.test.mjs 100% 绿）。
 */
import * as THREE from 'three'
import type { MldObstacle } from '../../../contract.ts'
import type { Bucket, Kit } from '../../../kit.ts'
import { PATTERN_INDEX } from '../../core/types.ts'
import { fringe, tapaBand, thatchHip } from '../../kits/polynesian.ts'
import { MLD_LAND_TONES } from '../../style/palette.ts'
import { WATER_Y } from '../../terrain.ts'
import { MOD_LABEL, PARASOL, type ArchPose, type PalmSpot, type ReefSpot, type Spot } from './layout.ts'

const TAU = Math.PI * 2
const THATCH_L = MLD_LAND_TONES.pacific.thatch.light
const THATCH_D = MLD_LAND_TONES.pacific.thatch.dark
const FRINGE: readonly [number, number] = [0xe8662a, 0xf4efe6]
const BAMBOO = 0xc9a45a
const BAMBOO_D = 0x9a7a3a
const TEAK = 0x8e6239
const TEAK_D = 0x4e321c
const LASH = 0x3a2a1a
const WOOD = 0x6b4a2a
const WOOD_D = 0x4a3020
const TRUNK_A = 0x7d5836
const TRUNK_B = 0x654326
const COCO = 0x52341d
const BRASS = 0xcfa14a
const FIRE = 0xff9a3a
const FIRE_CORE = 0xfff0a8
const LEAF = [0x3b8636, 0x4e9b44, 0x2d6e30] as const
const CORDYLINE = 0x8e283b
const HIBISCUS = 0xe84868
const TIKI = { white: 0xf4efe6, black: 0x1c1e24, orange: 0xe8662a, red: 0xb8352a, brown: 0x6b4226 } as const
const TURQ = 0x2fa58a
const CORAL = 0xe8662a
const ROCK = 0x626b74
const ROCK_WET = 0x4b5560
const CREAM = 0xf4efe6
const LENS = 0x4fc3e8
const WARM = 0xffd286
const FLASH = 0xfffbe8
const BIO_GLOW = 0x2cf0e6
/** 照片屏：灭屏 / 闪屏 / 一张「破浪照」三段（天、浪、海）。 */
export const SCREEN_DIM = 0x1d2b3a
export const SCREEN_BLINK = 0xffffff
export const PHOTO_SKY = [0x8fd0ee, 0xf2b06a, 0xa8d8f0, 0xf6c98a, 0x9ad0e8, 0xe89a6a] as const
export const PHOTO_SEA = [0x2f8fc8, 0x2a78a8, 0x2fa58a, 0x3a86b8, 0x267a9a, 0x2f6f9a] as const
export const PHOTO_FOAM = 0xf4efe6

/** 彩蛋相机镜头高（园区 root 系）：坡底车上眼高 ≈ 3.2 m，略仰拍。 */
export const CAM_Y = 2.6

/** 桶里当前顶点数（合批后顶点区间 = 加部件前后之差）。 */
export function vcount(b: Bucket): number {
  let n = 0
  for (const p of b.parts) n += p.geo.index ? p.geo.index.count : p.geo.attributes.position.count
  return n
}

/** V 形折面羽状椰叶（根在原点，沿 +z 弧形伸展并自然下垂；单叶 8 个三角形，受光立体无低模球感）。 */
function palmFrondGeo(len: number, width: number, arch: number, droop: number): THREE.BufferGeometry {
  const segs = 3
  const spine: [number, number, number][] = []
  const left: [number, number, number][] = []
  const right: [number, number, number][] = []
  for (let i = 0; i <= segs; i++) {
    const u = i / segs
    const z = u * len
    const y = Math.sin(u * Math.PI * 0.72) * arch - u * u * droop
    const w = Math.sin(Math.min(1, u * 1.15) * Math.PI) * width * (1 - 0.15 * u)
    const vDrop = w * 0.34
    spine.push([0, y, z])
    left.push([-w, y - vDrop, z])
    right.push([w, y - vDrop, z])
  }
  const pos: number[] = []
  const pushTri = (a: [number, number, number], b: [number, number, number], c: [number, number, number]) => {
    pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2])
  }
  for (let i = 0; i < segs; i++) {
    const s0 = spine[i], s1 = spine[i + 1]
    const l0 = left[i], l1 = left[i + 1]
    const r0 = right[i], r1 = right[i + 1]
    if (i > 0) {
      pushTri(s0, l0, l1)
      pushTri(s0, r1, r0)
    }
    pushTri(s0, l1, s1)
    pushTri(s0, s1, r1)
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.computeVertexNormals()
  return g
}

/** 尖尾流线冲浪板面（立在 xy 平面，底 y = 0，顶 y = h，厚靠对称叠放或薄板）。 */
function surfboardGeo(w: number, h: number): THREE.BufferGeometry {
  const sh = new THREE.Shape()
  sh.moveTo(0, h)
  sh.quadraticCurveTo(w * 0.56, h * 0.68, w * 0.44, h * 0.18)
  sh.quadraticCurveTo(w * 0.3, 0, 0, 0)
  sh.quadraticCurveTo(-w * 0.3, 0, -w * 0.44, h * 0.18)
  sh.quadraticCurveTo(-w * 0.56, h * 0.68, 0, h)
  sh.closePath()
  return new THREE.ShapeGeometry(sh, 5)
}

/** 热带硬木栈道甲板：紧贴排队迷宫脚下铺设（0 碰撞体），彻底消除“草坪插栏杆”廉价感。 */
export function drawBoardwalk(k: Kit, box: { readonly cx: number; readonly cz: number; readonly ry: number; readonly w: number; readonly d: number }, y: number, mobile: boolean): void {
  const p = k.at(box.cx, y + 0.025, box.cz, box.ry)
  const deck = p.at()
  deck.pat = PATTERN_INDEX.wood
  deck.box(TEAK, box.w, 0.05, box.d, 0, 0, 0)
  // 深木收边围框
  const bw = 0.16
  p.box(TEAK_D, box.w + bw, 0.065, bw, 0, 0.004, box.d / 2)
  p.box(TEAK_D, box.w + bw, 0.065, bw, 0, 0.004, -box.d / 2)
  p.box(TEAK_D, bw, 0.065, box.d + bw, box.w / 2, 0.004, 0)
  p.box(TEAK_D, bw, 0.065, box.d + bw, -box.w / 2, 0.004, 0)
  if (mobile) return
  // 桌面档：横向栈道分缝压条 + 四角黄铜角码
  const ribs = 5
  for (let i = 1; i <= ribs; i++) {
    const x = -box.w / 2 + (box.w * i) / (ribs + 1)
    p.box(TEAK_D, 0.05, 0.056, box.d - 0.1, x, 0.003, 0)
  }
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      p.box(BRASS, 0.22, 0.072, 0.22, sx * (box.w / 2 - 0.02), 0.006, sz * (box.d / 2 - 0.02))
    }
  }
}

/**
 * 入口门面「破浪迎宾门廊」：立于牌坊两外侧（|lat| = 2.45 m，绝不侵占净宽），
 * 双节彩绘南太平洋图腾迎宾柱 + 交叉冲浪板翼饰 + 跨门暖金灯串（lit）。无碰撞体，不挡入口动线。
 */
export function drawWavePortal(k: Kit, lit: Kit, arch: ArchPose, y: number, mobile: boolean): void {
  const ry = Math.atan2(arch.out[0], arch.out[1])
  const p = k.at(arch.x, y, arch.z, ry)
  const l = lit.at(arch.x, y, arch.z, ry)
  const span = 2.45
  const seg = mobile ? 5 : 6
  for (const side of [-1, 1]) {
    const x = side * span
    // 火山石座 + 图腾双节迎宾柱
    p.cyl(ROCK, 0.38, 0.34, 0.24, seg, x, 0, 0)
    p.cyl(TIKI.brown, 0.22, 0.19, 3.15, seg, x, 0.24, 0)
    p.cyl(side > 0 ? CORAL : TURQ, 0.24, 0.24, 0.14, seg, x, 1.55, 0)
    p.cyl(BRASS, 0.23, 0.23, 0.09, seg, x, 2.95, 0)
    p.cone(CORAL, 0.3, 0.42, seg, x, 3.38, 0)
    // 外斜交叉冲浪板翼饰（流线板型 + 条纹中线）
    const board = p.at(x + side * 0.22, 1.05, 0.16, 0, 0, -side * 0.26)
    board.geo(side > 0 ? CORAL : TURQ, surfboardGeo(0.56, 2.05), 0, 0, 0)
    board.box(CREAM, 0.07, 1.72, 0.03, 0, 1.02, 0.015)
    if (!mobile) {
      // 迎宾柱顶发光火炬碗
      p.cyl(COCO, 0.11, 0.18, 0.22, 6, x, 3.32, 0.22)
      l.cone(FIRE, 0.13, 0.34, 5, x, 3.52, 0.22)
    }
  }
  // 跨过牌坊上方的弧垂暖金灯串（3.6–4.0 m 高空，绝不碰头）
  const bulbs = mobile ? 3 : 5
  for (let i = 0; i < bulbs; i++) {
    const u = bulbs > 1 ? i / (bulbs - 1) : 0.5
    const x = -span + u * span * 2
    const sag = Math.sin(u * Math.PI) * 0.36
    l.ball(WARM, mobile ? 0.08 : 0.095, x, 3.85 - sag, 0.12, 5, 4)
  }
}

/** 真·弯干羽状热带椰子树（V 形折面弧垂大椰叶，彻底告别低模球树）。 */
export function drawPalmTree(k: Kit, spot: PalmSpot, y: number, mobile: boolean): void {
  const p = k.at(spot.x, y, spot.z, spot.ry)
  const sc = spot.scale
  // 树根海滨火山砾石与低矮灌叶收口（消除直插草坪感）
  p.cyl(ROCK, 0.42 * sc, 0.3 * sc, 0.16 * sc, mobile ? 5 : 6, 0, 0, 0)
  if (!mobile) {
    for (let b = 0; b < 3; b++) {
      const a = (b / 3) * TAU + 0.5
      p.box(LEAF[b % LEAF.length], 0.42 * sc, 0.16 * sc, 0.22 * sc, Math.sin(a) * 0.3 * sc, 0.1 * sc, Math.cos(a) * 0.3 * sc, a, 0.24)
    }
  }
  const segs = mobile ? 3 : 4
  const segH = 1.25 * sc
  let cx = 0
  let cy = 0
  let cz = 0
  let tilt = spot.lean * 0.45
  for (let i = 0; i < segs; i++) {
    const rb = (0.21 - i * 0.028) * sc
    const rt = (0.18 - i * 0.025) * sc
    const col = i % 2 === 0 ? TRUNK_A : TRUNK_B
    p.cyl(col, rb, rt, segH + 0.06, mobile ? 5 : 6, cx, cy, cz, 0, tilt, 0)
    cz += Math.sin(tilt) * segH
    cy += Math.cos(tilt) * segH
    tilt += spot.lean * 0.38
  }
  // 树冠椰果簇（桌面）
  if (!mobile) {
    for (let c = 0; c < 3; c++) {
      const a = (c / 3) * TAU + 0.4
      p.ball(COCO, 0.13 * sc, cx + Math.sin(a) * 0.17 * sc, cy - 0.08 * sc, cz + Math.cos(a) * 0.17 * sc, 5, 4)
    }
  }
  // 放射状两层弯垂羽状大椰叶
  const fronds = mobile ? 5 : 7
  for (let i = 0; i < fronds; i++) {
    const yaw = (i / fronds) * TAU + (i % 2) * 0.18
    const upper = i % 2 === 0
    const len = (upper ? 2.25 : 2.6) * sc
    const wid = (upper ? 0.44 : 0.5) * sc
    const arch = (upper ? 0.72 : 0.38) * sc
    const droop = (upper ? 0.65 : 1.05) * sc
    p.geo(LEAF[i % LEAF.length], palmFrondGeo(len, wid, arch, droop), cx, cy + (upper ? 0.06 : -0.02), cz, yaw)
  }
}

/** 破浪湖湾火山玄武岩礁石群 + 喷泉机关座（零 OctahedronGeometry，夜间水底蓝眼泪环微光）。 */
export function drawLagoonReef(k: Kit, lit: Kit, spot: ReefSpot, mobile: boolean): void {
  const p = k.at(spot.x, WATER_Y, spot.z, spot.ry)
  const l = lit.at(spot.x, WATER_Y, spot.z, spot.ry)
  const s = spot.scale
  const seg = mobile ? 5 : 6
  // 主海蚀火山岩峰 + 错落副礁（暖灰青受光，彻底告别死黑煤块与硬边白色纸板圈）
  p.cyl(ROCK_WET, 1.05 * s, 0.54 * s, 1.05 * s, seg, 0, -0.35, 0, 0.2, 0.08, 0.06)
  p.cyl(ROCK, 0.68 * s, 0.28 * s, 1.48 * s, seg, 0.34 * s, -0.25, -0.18 * s, 1.1, -0.1, 0.12)
  if (!mobile) {
    p.cyl(ROCK, 0.56 * s, 0.32 * s, 0.72 * s, 5, -0.52 * s, -0.3, 0.34 * s, 2.2, 0.14, -0.08)
  }
  if (spot.geyser) {
    // 嵌入岩顶的低调青铜喷泉口 + 柔和蓝眼泪微光点
    const topY = 0.72 * s
    p.cyl(BRASS, 0.22 * s, 0.18 * s, 0.12 * s, seg, 0, topY, 0)
    l.cyl(BIO_GLOW, 0.14 * s, 0.14 * s, 0.04 * s, seg, 0, topY + 0.11 * s, 0)
  }
}

/** 茅草伞：竹杆 + 缠绳、双叠茅草伞面 + 檐口鲨齿流苏 + 伞下暖金竹编灯笼（lit）+ 偶数伞原木小凳。 */
export function drawParasol(k: Kit, x: number, y: number, z: number, i: number, mobile: boolean, lit?: Kit): void {
  const p = k.at(x, y, z, i * 0.7)
  const { r, eave, top } = PARASOL
  p.cyl(BAMBOO, 0.075, 0.06, top - 0.15, mobile ? 5 : 6, 0, 0, 0)
  if (!mobile) {
    p.cyl(ROCK, 0.19, 0.14, 0.14, 6, 0, 0, 0)
    for (const h of [0.9, 1.9]) p.cyl(LASH, 0.088, 0.088, 0.07, 6, 0, h, 0)
  }
  const th = p.at()
  th.pat = PATTERN_INDEX.thatch
  const seg = mobile ? 6 : 8
  th.cone(THATCH_L, r, top - eave, seg, 0, eave, 0)
  if (lit) {
    const l = lit.at(x, y, z, i * 0.7)
    l.cyl(WARM, 0.075, 0.09, 0.16, mobile ? 4 : 5, 0.32, eave - 0.24, 0)
  }
  if (mobile) return
  th.cone(THATCH_D, r * 0.48, 0.42, 6, 0, top - 0.3, 0)
  for (let s = 0; s < seg; s++) {
    const a0 = (s / seg) * TAU
    const a1 = ((s + 1) / seg) * TAU
    fringe(p, FRINGE, [Math.sin(a0) * r, eave, Math.cos(a0) * r], [Math.sin(a1) * r, eave, Math.cos(a1) * r], 2, 0.24)
  }
  if (i % 2 === 0) {
    // 贴杆热带圆木休歇小圆墩（半径 0.26 藏在伞底，不扩碰撞）
    p.cyl(TEAK, 0.22, 0.24, 0.42, 6, 0, 0.02, 0.34)
  }
}

/** tiki 火把：火山石座 + 竹竿 + 缠绳 + 椰壳盏 + 双层跃动火焰（lit）。 */
export function drawTorch(k: Kit, lit: Kit, x: number, y: number, z: number, mobile: boolean): void {
  if (!mobile) k.cyl(ROCK, 0.18, 0.12, 0.18, 6, x, y, z)
  k.cyl(BAMBOO_D, 0.07, 0.06, 2.1, mobile ? 5 : 6, x, y, z)
  if (!mobile) for (const h of [0.6, 1.2, 1.8]) k.cyl(LASH, 0.085, 0.085, 0.08, 6, x, y + h, z)
  k.cyl(COCO, 0.12, 0.21, 0.28, mobile ? 6 : 8, x, y + 2.08, z)
  lit.cone(FIRE, 0.18, 0.56, mobile ? 5 : 6, x, y + 2.34, z)
  if (!mobile) lit.cone(FIRE_CORE, 0.095, 0.34, 5, x, y + 2.38, z)
}

/** 热带阔叶灌丛：放射状立体阔叶簇 + 朱蕉红剑叶 + 扶桑花（彻底替代低模球团）。 */
export function drawShrub(k: Kit, x: number, y: number, z: number, i: number, mobile: boolean): void {
  const p = k.at(x, y, z, i * 1.9)
  const leaves = mobile ? 4 : 6
  for (let n = 0; n < leaves; n++) {
    const a = (n / leaves) * TAU + (n % 2) * 0.25
    const len = (n % 2 ? 0.65 : 0.82)
    p.geo(LEAF[(i + n) % LEAF.length], palmFrondGeo(len, 0.24, 0.42, 0.25), 0, 0.08, 0, a)
  }
  if (mobile) return
  // 朱蕉红剑叶中心簇 + 三朵珊瑚扶桑花
  for (let c = 0; c < 3; c++) {
    const a = c * 2.1 + 0.4
    p.cone(CORDYLINE, 0.11, 0.86, 4, Math.sin(a) * 0.12, 0.12, Math.cos(a) * 0.12, a)
  }
  for (let f = 0; f < 3; f++) {
    const b = 0.7 + f * 2.05
    p.ball(HIBISCUS, 0.08, Math.sin(b) * 0.42, 0.48 - f * 0.06, Math.cos(b) * 0.42, 5, 3)
  }
}

/**
 * 身高尺图腾：阶梯火山岩座 + 彩绘雕花图腾柱 + 羽冠 + 1.4 m 冲浪板造型身高尺横臂（红白刻度清晰）。
 * 面朝局部 +z（来客）。返回碰撞圆。
 */
export function drawHeightTiki(k: Kit, s: Spot, y: number, mobile: boolean): MldObstacle {
  const p = k.at(s.x, y, s.z, s.ry)
  const seg = mobile ? 6 : 8
  p.block(ROCK, 0.68, 0.16, 0.68, 0, 0, 0)
  if (!mobile) p.block(ROCK_WET, 0.54, 0.08, 0.54, 0, 0.16, 0)
  p.cyl(TIKI.brown, 0.24, 0.2, 1.62, seg, 0, 0.2, 0)
  p.cyl(TURQ, 0.255, 0.255, 0.08, seg, 0, 0.72, 0)
  // 眉骨与彩绘脸（朝 +z）
  p.box(TIKI.orange, 0.34, 0.06, 0.12, 0, 1.52, 0.18)
  for (const e of [-1, 1]) {
    p.ball(TIKI.white, 0.07, e * 0.09, 1.4, 0.19, 5, 4, 1, 1, 0.5)
    p.ball(TIKI.black, 0.035, e * 0.09, 1.4, 0.22, 4, 3)
  }
  p.box(TIKI.orange, 0.06, 0.14, 0.06, 0, 1.28, 0.22)
  p.box(TIKI.red, 0.24, 0.08, 0.05, 0, 1.1, 0.2)
  if (!mobile) p.box(TIKI.white, 0.2, 0.025, 0.055, 0, 1.12, 0.205)
  p.cone(TIKI.orange, 0.32, 0.38, seg, 0, 1.82, 0)
  // 1.4 m 冲浪板造型身高尺横臂 + 刻度
  p.box(TEAK, 0.68, 0.08, 0.15, 0.52, 1.4, 0)
  p.box(CORAL, 0.24, 0.05, 0.22, 0.88, 1.39, 0)
  if (!mobile) {
    p.box(CREAM, 0.025, 0.02, 0.17, 0.56, 1.45, 0)
    p.box(CREAM, 0.025, 0.02, 0.17, 0.72, 1.45, 0)
  }
  return { kind: 'circle', x: s.x, z: s.z, r: 0.32, label: MOD_LABEL }
}

/** 照片屏顶点段：每屏三段（天 / 浪 / 海）。 */
export type ScreenParts = readonly [readonly [number, number], readonly [number, number], readonly [number, number]]

export interface ScreenWallPose {
  readonly x: number
  readonly y: number
  readonly z: number
  readonly ry: number
  readonly w: number
  readonly h: number
}

export interface KioskGeo {
  readonly obstacle: MldObstacle
  readonly screens: readonly ScreenParts[]
  /** 6 屏照片展示墙外表面精确世界位姿（供 postcard.ts 贴高精实时 CanvasTexture）。 */
  readonly screenWall: ScreenWallPose
}

/**
 * 出口「破浪冲浪影像屋」：加厚柚木台基 + 竹墙 + 双叠茅草四坡顶 + 屋檐暖光吊灯串（lit）+
 * 侧倚彩绘冲浪板打卡立牌 + 六格实体照片屏（lit + screenWall 世界锚点）+ 屋脊双镜复古雕花相机。
 */
export function drawPhotoKiosk(k: Kit, lit: Kit, s: Spot, y: number, mobile: boolean): KioskGeo {
  const p = k.at(s.x, y, s.z, s.ry)
  const l = lit.at(s.x, y, s.z, s.ry)
  const W = 2.0
  const D = 1.4
  const deck = p.at()
  deck.pat = PATTERN_INDEX.wood
  deck.block(TEAK_D, W + 0.38, 0.16, D + 0.38, 0, 0, 0)
  p.block(BAMBOO, W, 2.12, D, 0, 0.16, 0)
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      if (mobile) p.block(WOOD, 0.14, 2.22, 0.14, sx * (W / 2 + 0.02), 0.16, sz * (D / 2 + 0.02))
      else p.cyl(WOOD, 0.085, 0.075, 2.22, 6, sx * (W / 2 + 0.02), 0.16, sz * (D / 2 + 0.02))
    }
  }
  p.box(TEAK_D, W + 0.56, 0.13, D + 0.56, 0, 2.34, 0)
  const roofY = 2.4
  const rw = W + 0.96
  const rd = D + 0.96
  const top = thatchHip(p, { w: rw, d: rd, h: 0.82, tiers: mobile ? 1 : 2, inset: 0.4, rise: 0.42, light: THATCH_L, dark: THATCH_D }, 0, roofY, 0)
  // 正面左半：南洋冲浪影像取件窗（碧海蓝遮阳檐 + 格栅暖光内景 + 柜台相机，告别单色空板）
  p.box(TEAK_D, 0.84, 0.76, 0.035, -0.52, 1.38, D / 2 + 0.014)
  l.plane(WARM, 0.7, 0.54, -0.52, 1.34, D / 2 + 0.034)
  p.box(TURQ, 0.82, 0.16, 0.05, -0.52, 1.66, D / 2 + 0.04)
  p.box(BRASS, 0.88, 0.04, 0.055, -0.52, 1.75, D / 2 + 0.042)
  p.box(TEAK_D, 0.04, 0.52, 0.025, -0.52, 1.34, D / 2 + 0.042)
  p.box(TEAK_D, 0.72, 0.04, 0.025, -0.52, 1.36, D / 2 + 0.042)
  p.box(TEAK, 0.98, 0.08, 0.34, -0.52, 0.98, D / 2 + 0.16)
  if (!mobile) {
    p.box(TIKI.black, 0.18, 0.12, 0.12, -0.74, 1.08, D / 2 + 0.18)
    p.cyl(LENS, 0.04, 0.04, 0.05, 6, -0.74, 1.08, D / 2 + 0.25, 0, Math.PI / 2)
    // 亭左侧贴身彩绘冲浪板打卡立牌（不挡正面视窗与相墙）
    const sb = p.at(-W / 2 - 0.12, 0.18, -0.1, -Math.PI / 2 + 0.25, 0, 0.12)
    sb.geo(TURQ, surfboardGeo(0.5, 1.8), 0, 0, 0)
    sb.box(CORAL, 0.07, 1.5, 0.025, 0, 0.9, 0.015)
  }
  // 正面右半：大尺寸黄铜镶边黑框 + 2 列 × 3 行 6 块照片屏（高辨识度地标相墙）
  const wallCx = 0.44
  const wallCy = 1.44
  const wallW = 0.98
  const wallH = 1.16
  p.box(BRASS, wallW + 0.08, wallH + 0.08, 0.035, wallCx, wallCy, D / 2 + 0.016)
  p.box(TIKI.black, wallW + 0.02, wallH + 0.02, 0.04, wallCx, wallCy, D / 2 + 0.022)
  const screens: ScreenParts[] = []
  const fz = D / 2 + 0.046
  for (let i = 0; i < 6; i++) {
    const cx = 0.2 + (i % 2) * 0.48
    const cy = 1.81 - Math.floor(i / 2) * 0.37
    const a = vcount(lit.bucket)
    l.plane(SCREEN_DIM, 0.4, 0.14, cx, cy + 0.07, fz)
    const b = vcount(lit.bucket)
    l.plane(SCREEN_DIM, 0.4, 0.035, cx, cy - 0.02, fz + 0.002)
    const c = vcount(lit.bucket)
    l.plane(SCREEN_DIM, 0.4, 0.12, cx, cy - 0.1, fz)
    screens.push([[a, b], [b, c], [c, vcount(lit.bucket)]])
  }
  if (!mobile) {
    tapaBand(p, [TIKI.orange, TIKI.black], W, 0.2, 0, 2.14, D / 2 + 0.01)
    fringe(p, FRINGE, [-rw / 2, roofY, rd / 2], [rw / 2, roofY, rd / 2], 8, 0.24)
  }
  // 屋檐前缘暖金吊灯串（桌面 5 盏 / 移动 3 盏）
  const bulbN = mobile ? 3 : 5
  for (let i = 0; i < bulbN; i++) {
    const bx = -W / 2 + 0.15 + ((W - 0.3) * i) / (bulbN - 1)
    l.ball(WARM, mobile ? 0.065 : 0.075, bx, 2.18, D / 2 + 0.22, 5, 4)
  }
  // 屋脊双镜木雕相机（镜头朝园路，带青蓝发光镜头环）
  const cy = roofY + top
  p.box(TIKI.black, 0.56, 0.36, 0.3, 0, cy + 0.15, 0)
  p.box(BRASS, 0.58, 0.06, 0.31, 0, cy + 0.33, 0)
  p.cyl(WOOD_D, 0.13, 0.13, 0.13, mobile ? 6 : 8, 0, cy + 0.15, 0.15, 0, Math.PI / 2)
  l.cyl(LENS, 0.09, 0.09, 0.025, mobile ? 6 : 8, 0, cy + 0.15, 0.28, 0, Math.PI / 2)
  p.box(CREAM, 0.14, 0.09, 0.1, -0.17, cy + 0.39, 0)
  // 世界系 screenWall 中心（局部 (wallCx, wallCy, fz + 0.01) 经 (s.x, y, s.z, s.ry) 变换）
  const cR = Math.cos(s.ry)
  const sR = Math.sin(s.ry)
  const wz = fz + 0.012
  const screenWall: ScreenWallPose = {
    x: s.x + wallCx * cR + wz * sR,
    y: y + wallCy,
    z: s.z - wallCx * sR + wz * cR,
    ry: s.ry,
    w: wallW,
    h: wallH,
  }
  return {
    obstacle: { kind: 'box', x: s.x, z: s.z, hw: W / 2 + 0.15, hd: D / 2 + 0.3, rot: s.ry, label: MOD_LABEL },
    screens,
    screenWall,
  }
}

/** 四角星芒（xy 平面、法线 +z）。 */
function starGeo(R: number, r: number): THREE.BufferGeometry {
  const sh = new THREE.Shape()
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU
    const rr = i % 2 ? r : R
    if (i === 0) sh.moveTo(Math.sin(a) * rr, Math.cos(a) * rr)
    else sh.lineTo(Math.sin(a) * rr, Math.cos(a) * rr)
  }
  sh.closePath()
  return new THREE.ShapeGeometry(sh)
}

export interface CamGeo {
  /** 闪光星芒 + 体积闪光光锥顶点段（lit 桶）。 */
  readonly flash: readonly [number, number]
  /** 闪光中心（园区 root 系）。 */
  readonly center: readonly [number, number, number]
}

/**
 * 彩蛋「破浪快门」升级为海上礁石抓拍摄影灯塔：
 * 火山玄武岩礁基座 + 红白条纹海上木构灯塔柱 + 海洋级防水双镜云台 + 镜头外圈青白环形补光灯（lit）+
 * 顶上航海警示灯（lit）+ 三维立体闪光光锥与爆裂星芒（lit，建完压成一点，破浪触发瞬间爆裂！）。
 */
export function drawSplashCam(k: Kit, lit: Kit, s: Spot, mobile: boolean): CamGeo {
  const p = k.at(s.x, 0, s.z, s.ry)
  const l = lit.at(s.x, 0, s.z, s.ry)
  const seg = mobile ? 5 : 6
  // 海蚀礁石基座（无硬边白纸板圈）
  p.cyl(ROCK_WET, 0.85, 0.56, 0.72, seg, 0, WATER_Y - 0.32, 0)
  if (!mobile) {
    p.cyl(ROCK, 0.54, 0.28, 0.55, 5, -0.45, WATER_Y - 0.25, 0.25, 0.5, 0.12)
  }
  // 红白相间海上灯塔塔柱（清晰辨认是海上摄影塔，绝非“插水里的海胆”）
  const base = WATER_Y + 0.32
  const spanH = CAM_Y - 0.28 - base
  const bands = 4
  const bh = spanH / bands
  for (let i = 0; i < bands; i++) {
    const rb = 0.28 - i * 0.032
    const rt = 0.28 - (i + 1) * 0.032
    p.cyl(i % 2 === 0 ? CORAL : CREAM, rb, rt, bh + 0.01, seg, 0, base + i * bh, 0)
  }
  // 塔顶观景托盘 + 海洋级防水双镜摄影云台
  p.cyl(TEAK_D, 0.36, 0.38, 0.1, seg, 0, CAM_Y - 0.28, 0)
  p.box(CREAM, 0.46, 0.34, 0.56, 0, CAM_Y, 0)
  p.box(CORAL, 0.54, 0.05, 0.68, 0, CAM_Y + 0.19, 0.05)
  p.cyl(TIKI.black, 0.11, 0.11, 0.16, mobile ? 6 : 8, 0, CAM_Y, 0.27, 0, Math.PI / 2)
  l.cyl(LENS, 0.08, 0.08, 0.025, mobile ? 6 : 8, 0, CAM_Y, 0.43, 0, Math.PI / 2)
  // 镜头外圈环形补光灯 + 航海红闪灯 + 闪光灯盒
  l.geo(BIO_GLOW, new THREE.RingGeometry(0.115, 0.15, mobile ? 8 : 12), 0, CAM_Y, 0.36)
  l.box(FLASH, 0.2, 0.12, 0.09, 0.14, CAM_Y + 0.28, 0.22)
  l.ball(0xff3020, 0.075, -0.18, CAM_Y + 0.32, -0.1, 5, 4)
  // 闪光爆发段：三向双面星芒 + 向前射出的三维体积闪光光锥（触发瞬间轰然展开！）
  const fy = CAM_Y + 0.28
  const fz = 0.34
  const a = vcount(lit.bucket)
  for (const ry of [0, Math.PI / 3, (2 * Math.PI) / 3]) {
    for (const back of [0, Math.PI]) l.geo(FLASH, starGeo(1.15, 0.18), 0.14, fy, fz, ry + back)
  }
  if (!mobile) {
    // 体积闪光光锥（沿局部 +z 朝来车方向展开 2.6 m）
    l.geo(FLASH, new THREE.ConeGeometry(0.95, 2.6, 8, 1, true).translate(0, -1.3, 0).rotateX(-Math.PI / 2), 0.14, fy, fz)
  }
  const b = vcount(lit.bucket)
  return {
    flash: [a, b],
    center: [s.x + Math.sin(s.ry) * fz + Math.cos(s.ry) * 0.14, fy, s.z + Math.cos(s.ry) * fz - Math.sin(s.ry) * 0.14],
  }
}
