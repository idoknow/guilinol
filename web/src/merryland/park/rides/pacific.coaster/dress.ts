/**
 * 破浪过山车排队区与出口陈设（南太平洋）：迷宫外沿茅草伞（竹杆 + 双叠茅草 + 鲨齿流苏）、tiki 火把、
 * 热带灌木（龟背绿团 + 朱蕉红叶 + 扶桑花）、牌坊旁身高尺图腾（1.4 m 平伸木臂）、出口外乘坐照片亭（V2 钩子）、
 * 彩蛋「破浪快门」湖面相机桩（闪光星芒顶点段：建完压成一点，触发时展开）。
 * 静态体画进 k（cutout，双面）；夜里要亮的火焰 / 屏 / 闪光画进 lit（night 槽；移动档 lit === k）。
 */
import * as THREE from 'three'
import type { MldObstacle } from '../../../contract.ts'
import type { Bucket, Kit } from '../../../kit.ts'
import { PATTERN_INDEX } from '../../core/types.ts'
import { fringe, tapaBand, thatchHip } from '../../kits/polynesian.ts'
import { MLD_LAND_TONES } from '../../style/palette.ts'
import { WATER_Y } from '../../terrain.ts'
import { MOD_LABEL, PARASOL, type Spot } from './layout.ts'

const TAU = Math.PI * 2
const THATCH_L = MLD_LAND_TONES.pacific.thatch.light
const THATCH_D = MLD_LAND_TONES.pacific.thatch.dark
const FRINGE: readonly [number, number] = [0xe8662a, 0xf4efe6]
const BAMBOO = 0xc9a45a
const BAMBOO_D = 0x9a7a3a
const LASH = 0x3a2a1a
const WOOD = 0x6b4a2a
const WOOD_D = 0x4a3020
const COCO = 0x5a3a22
const FIRE = 0xff9a3a
const FIRE_CORE = 0xffe08a
const LEAF = [0x3d8636, 0x4f9a42] as const
const CORDYLINE = 0x8a2a3a
const HIBISCUS = 0xe0466a
const TIKI = { white: 0xf4efe6, black: 0x1c1c1c, orange: 0xe8662a, red: 0xb8352a, brown: 0x6b4226 } as const
const ROCK = 0x3c3a3a
const CREAM = 0xe8e2d4
const LENS = 0x4fc3e8
const WARM = 0xffd08a
const FLASH = 0xfffbe8
/** 照片屏：灭屏 / 闪屏 / 一张「破浪照」三段（天、浪、海）。 */
export const SCREEN_DIM = 0x223038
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

/** 茅草伞：竹杆 + 缠绳、茅草伞面（aPat thatch）+ 上叠小伞、檐口鲨齿流苏（桌面）。i 只用来错开转角。 */
export function drawParasol(k: Kit, x: number, y: number, z: number, i: number, mobile: boolean): void {
  const p = k.at(x, y, z, i * 0.7)
  const { r, eave, top } = PARASOL
  p.cyl(BAMBOO, 0.075, 0.06, top - 0.15, mobile ? 5 : 6, 0, 0, 0)
  if (!mobile) for (const h of [0.9, 1.9]) p.cyl(LASH, 0.088, 0.088, 0.07, 6, 0, h, 0)
  const th = p.at()
  th.pat = PATTERN_INDEX.thatch
  const seg = mobile ? 6 : 8
  th.cone(THATCH_L, r, top - eave, seg, 0, eave, 0)
  if (mobile) return
  th.cone(THATCH_D, r * 0.48, 0.42, 6, 0, top - 0.3, 0)
  for (let s = 0; s < seg; s++) {
    const a0 = (s / seg) * TAU
    const a1 = ((s + 1) / seg) * TAU
    fringe(p, FRINGE, [Math.sin(a0) * r, eave, Math.cos(a0) * r], [Math.sin(a1) * r, eave, Math.cos(a1) * r], 3, 0.26)
  }
}

/** tiki 火把：竹竿 + 缠绳 + 椰壳盏 + 火焰（lit）。 */
export function drawTorch(k: Kit, lit: Kit, x: number, y: number, z: number, mobile: boolean): void {
  k.cyl(BAMBOO_D, 0.07, 0.06, 2.1, mobile ? 5 : 6, x, y, z)
  if (!mobile) for (const h of [0.6, 1.2, 1.8]) k.cyl(LASH, 0.085, 0.085, 0.08, 6, x, y + h, z)
  k.cyl(COCO, 0.12, 0.2, 0.28, mobile ? 6 : 8, x, y + 2.08, z)
  lit.cone(FIRE, 0.17, 0.52, mobile ? 5 : 6, x, y + 2.34, z)
  if (!mobile) lit.cone(FIRE_CORE, 0.09, 0.32, 5, x, y + 2.38, z)
}

/** 热带灌木丛：绿团（桌面再加一团 + 朱蕉红叶 + 三朵扶桑）。 */
export function drawShrub(k: Kit, x: number, y: number, z: number, i: number, mobile: boolean): void {
  k.ball(LEAF[i % 2], 0.55, x, y + 0.34, z, mobile ? 6 : 7, mobile ? 4 : 5, 0.72)
  if (mobile) return
  const a = i * 2.1
  k.ball(LEAF[(i + 1) % 2], 0.4, x + Math.sin(a) * 0.45, y + 0.26, z + Math.cos(a) * 0.45, 6, 4, 0.78)
  k.cone(CORDYLINE, 0.2, 0.95, 4, x - Math.sin(a) * 0.28, y + 0.3, z - Math.cos(a) * 0.28, a)
  for (let f = 0; f < 3; f++) {
    const b = a + 0.9 + f * 1.7
    k.ball(HIBISCUS, 0.075, x + Math.sin(b) * 0.46, y + 0.6 - f * 0.08, z + Math.cos(b) * 0.46, 5, 3)
  }
}

/**
 * 身高尺图腾：石座 + 圆木图腾（白眼黑瞳、红嘴白牙、橙鼻）+ 橙冠；右侧 1.4 m 平伸木臂 + 掌（够不着它的手就别坐）。
 * 面朝局部 +z（来客）。返回碰撞圆。
 */
export function drawHeightTiki(k: Kit, s: Spot, y: number, mobile: boolean): MldObstacle {
  const p = k.at(s.x, y, s.z, s.ry)
  const seg = mobile ? 6 : 8
  p.block(ROCK, 0.6, 0.16, 0.6, 0, 0, 0)
  p.cyl(TIKI.brown, 0.24, 0.2, 1.62, seg, 0, 0.16, 0)
  // 脸（朝 +z）
  for (const e of [-1, 1]) {
    p.ball(TIKI.white, 0.07, e * 0.09, 1.38, 0.19, 5, 4, 1, 1, 0.5)
    p.ball(TIKI.black, 0.035, e * 0.09, 1.38, 0.22, 4, 3)
  }
  p.box(TIKI.orange, 0.06, 0.14, 0.06, 0, 1.26, 0.22)
  p.box(TIKI.red, 0.22, 0.08, 0.05, 0, 1.08, 0.2)
  if (!mobile) p.box(TIKI.white, 0.18, 0.025, 0.055, 0, 1.1, 0.205)
  p.cone(TIKI.orange, 0.3, 0.36, seg, 0, 1.78, 0)
  // 身高臂：1.4 m 平伸（木臂 + 橙色手掌 + 刻线）
  p.box(TIKI.brown, 0.62, 0.09, 0.12, 0.5, 1.4, 0)
  p.box(TIKI.orange, 0.2, 0.04, 0.2, 0.86, 1.38, 0)
  if (!mobile) p.box(TIKI.white, 0.02, 0.012, 0.13, 0.62, 1.452, 0)
  return { kind: 'circle', x: s.x, z: s.z, r: 0.32, label: MOD_LABEL }
}

/** 照片屏顶点段：每屏三段（天 / 浪 / 海）。 */
export type ScreenParts = readonly [readonly [number, number], readonly [number, number], readonly [number, number]]

export interface KioskGeo {
  readonly obstacle: MldObstacle
  readonly screens: readonly ScreenParts[]
}

/**
 * 出口 V2 钩子：乘坐照片取件亭（占位）。木台 + 竹墙 + 双叠茅草四坡顶（桌面加 tapa 饰带、鲨齿流苏），
 * 正面柜台窗 + 六块照片屏（lit，彩蛋取件时逐块亮起一张「破浪照」），屋脊上一台木雕相机。面朝局部 +z（园路）。
 */
export function drawPhotoKiosk(k: Kit, lit: Kit, s: Spot, y: number, mobile: boolean): KioskGeo {
  const p = k.at(s.x, y, s.z, s.ry)
  const l = lit.at(s.x, y, s.z, s.ry)
  const W = 2.0
  const D = 1.4
  p.block(WOOD_D, W + 0.3, 0.14, D + 0.3, 0, 0, 0)
  p.block(BAMBOO, W, 2.1, D, 0, 0.14, 0)
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      if (mobile) p.block(WOOD, 0.14, 2.2, 0.14, sx * (W / 2 + 0.02), 0.14, sz * (D / 2 + 0.02))
      else p.cyl(WOOD, 0.08, 0.07, 2.2, 6, sx * (W / 2 + 0.02), 0.14, sz * (D / 2 + 0.02))
    }
  }
  p.box(WOOD_D, W + 0.5, 0.12, D + 0.5, 0, 2.3, 0)
  const roofY = 2.36
  const rw = W + 0.9
  const rd = D + 0.9
  const top = thatchHip(p, { w: rw, d: rd, h: 0.8, tiers: mobile ? 1 : 2, inset: 0.4, rise: 0.4, light: THATCH_L, dark: THATCH_D }, 0, roofY, 0)
  // 正面：柜台窗 + 柜台板
  p.box(0x2a1e16, 0.86, 0.68, 0.02, -0.48, 1.32, D / 2 + 0.01)
  p.box(WOOD, 1.0, 0.07, 0.32, -0.48, 0.96, D / 2 + 0.15)
  // 照片屏：黑框 + 2 列 × 3 行（每屏天 / 浪 / 海三段，起始灭屏）
  p.box(TIKI.black, 0.8, 0.98, 0.04, 0.5, 1.42, D / 2 + 0.02)
  const screens: ScreenParts[] = []
  const fz = D / 2 + 0.045
  for (let i = 0; i < 6; i++) {
    const cx = 0.31 + (i % 2) * 0.38
    const cy = 1.73 - Math.floor(i / 2) * 0.3
    const a = vcount(lit.bucket)
    l.plane(SCREEN_DIM, 0.3, 0.11, cx, cy + 0.055, fz)
    const b = vcount(lit.bucket)
    l.plane(SCREEN_DIM, 0.3, 0.03, cx, cy - 0.015, fz + 0.002)
    const c = vcount(lit.bucket)
    l.plane(SCREEN_DIM, 0.3, 0.1, cx, cy - 0.08, fz)
    screens.push([[a, b], [b, c], [c, vcount(lit.bucket)]])
  }
  if (!mobile) {
    tapaBand(p, [TIKI.orange, TIKI.black], W, 0.2, 0, 2.12, D / 2 + 0.01)
    fringe(p, FRINGE, [-rw / 2, roofY, rd / 2], [rw / 2, roofY, rd / 2], 10, 0.28)
  }
  // 屋脊木雕相机（镜头朝园路）
  const cy = roofY + top
  p.box(TIKI.black, 0.52, 0.34, 0.28, 0, cy + 0.14, 0)
  p.cyl(WOOD_D, 0.12, 0.12, 0.12, mobile ? 6 : 8, 0, cy + 0.14, 0.14, 0, Math.PI / 2)
  p.cyl(LENS, 0.08, 0.08, 0.02, mobile ? 6 : 8, 0, cy + 0.14, 0.26, 0, Math.PI / 2)
  p.box(TIKI.white, 0.12, 0.08, 0.1, -0.15, cy + 0.35, 0)
  // 柜台小灯
  l.box(WARM, 0.14, 0.2, 0.14, -W / 2 + 0.12, 1.95, D / 2 + 0.12)
  return { obstacle: { kind: 'box', x: s.x, z: s.z, hw: W / 2 + 0.15, hd: D / 2 + 0.3, rot: s.ry, label: MOD_LABEL }, screens }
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
  /** 闪光星芒顶点段（lit 桶）。 */
  readonly flash: readonly [number, number]
  /** 闪光中心（园区 root 系）。 */
  readonly center: readonly [number, number, number]
}

/**
 * 彩蛋「破浪快门」相机桩：湖里一根木桩（桌面加礁石）、米白防水机壳 + 遮檐、镜头对着来车（局部 +z）、
 * 顶上闪光灯与录制红灯（lit），闪光星芒三向 × 正反面（lit，建完由 index 压成一点）。
 */
export function drawSplashCam(k: Kit, lit: Kit, s: Spot, mobile: boolean): CamGeo {
  const p = k.at(s.x, 0, s.z, s.ry)
  const l = lit.at(s.x, 0, s.z, s.ry)
  if (!mobile) {
    p.ball(ROCK, 0.6, 0.1, WATER_Y + 0.02, -0.12, 6, 4, 0.45)
    p.ball(ROCK, 0.42, -0.4, WATER_Y, 0.2, 5, 4, 0.5)
  }
  p.cyl(WOOD_D, 0.14, 0.11, CAM_Y - 0.15 - (WATER_Y - 0.3), mobile ? 5 : 6, 0, WATER_Y - 0.3, 0)
  p.box(CREAM, 0.42, 0.3, 0.5, 0, CAM_Y, 0)
  p.box(CREAM, 0.5, 0.04, 0.64, 0, CAM_Y + 0.17, 0.05)
  p.cyl(TIKI.black, 0.09, 0.09, 0.14, mobile ? 6 : 8, 0, CAM_Y, 0.25, 0, Math.PI / 2)
  p.cyl(LENS, 0.066, 0.066, 0.02, mobile ? 6 : 8, 0, CAM_Y, 0.39, 0, Math.PI / 2)
  l.box(FLASH, 0.16, 0.1, 0.08, 0.13, CAM_Y + 0.25, 0.2)
  l.box(0xff3020, 0.04, 0.04, 0.02, -0.15, CAM_Y + 0.08, 0.26)
  const fy = CAM_Y + 0.25
  const fz = 0.3
  const a = vcount(lit.bucket)
  for (const ry of [0, Math.PI / 3, (2 * Math.PI) / 3]) for (const back of [0, Math.PI]) l.geo(FLASH, starGeo(0.95, 0.16), 0.13, fy, fz, ry + back)
  const b = vcount(lit.bucket)
  return {
    flash: [a, b],
    center: [s.x + Math.sin(s.ry) * fz + Math.cos(s.ry) * 0.13, fy, s.z + Math.cos(s.ry) * fz - Math.sin(s.ry) * 0.13],
  }
}
