/**
 * 梦幻旅程 · 西部黄金驿站馆外高精升级模块。
 * 替代 index.ts 原「3 方块马赛克」馆外陈设：骑楼精雕柱廊 / 维多利亚齿檐、矿石桶晶簇 / 黄铜海报立架 / 机车辐条轮、
 * 双层斜流淘金槽 + 水车 + 矿灯 + 狗头金王、出口维多利亚冲印亭（坐标 / 朝向 / userData.exitHook 语义不变）。
 * 预算：静态 cutout 1 DC（desktop ≤ 5500△ / mobile ≤ 1600△）；fxMesh 近距专属 1 DC（远距 / 进馆 0 DC）。
 * 金块顶点仍在静态网格末尾，showNugget 只改 y（0 额外 DC）。
 */
import * as THREE from 'three'
import type { MldObstacle } from '../../../contract.ts'
import { Bucket, Kit } from '../../../kit.ts'
import type { ModCtx } from '../../mods/host.ts'
import { groundHeight } from '../../terrain.ts'
import { MOD_LABEL, PROP_R, rectAt, RIDE_ID, TROUGH_R, type JourneyLayout, type XZ } from './layout.ts'

const WHITE = 0xf2f0e6
const YELLOW = 0xf2c94c
const WOOD = 0x9a6a3e
const WOOD_D = 0x5e3a22
const IRON = 0x2b2d30
const RED = 0xc83a2a
const WATER = 0x5f9fc0
const GOLD = 0xf0c030
const TIN = 0x9a9890
const BRASS = 0xd8a830
const STONE = 0x9a958a
const ICE = 0x9fd8ef
const AMBER = 0xe8a83c
const CURTAIN = 0x1e2a4a
const LAMP_GLASS = 0xf6e08a
const SACK = 0xc8a878
const WINE = 0x7c2220

const ROOF_H = 3.3
const FX_NEAR = { desktop: 42, mobile: 28 } as const
const NUGGET_SINK = 3

export interface JourneyExterior {
  readonly staticMesh: THREE.Mesh | null
  readonly fxMesh: THREE.Mesh | null
  showNugget(on: boolean): void
  triggerPanBurst(intensity?: number): void
  update(dt: number, t: number, night: number, visible: boolean, nearDist: number): void
  readonly budget: { staticTri: number; fxTri: number }
  dispose(): void
}

function vcount(b: Bucket): number {
  let n = 0
  for (const p of b.parts) n += p.geo.index ? p.geo.index.count : p.geo.attributes.position.count
  return n
}

/** 局部点 → 世界（只绕 y 转 ry，与 Kit.at 一致）。 */
function toWorld(at: XZ, gy: number, ry: number, lx: number, ly: number, lz: number): [number, number, number] {
  const c = Math.cos(ry)
  const s = Math.sin(ry)
  return [at[0] + lx * c + lz * s, gy + ly, at[1] - lx * s + lz * c]
}

// ── 静态精雕 ─────────────────────────────────────────────────────────────────

interface LampSpot {
  readonly x: number
  readonly y: number
  readonly z: number
}

/** 八角石基座 + 奶白柱身 + 黄铜腰箍 + 四向牛腿 + 顶挂暖金风灯。 */
function drawPost(k: Kit, x: number, y: number, z: number, mobile: boolean, lamps: LampSpot[]): void {
  k.cyl(STONE, 0.26, 0.22, 0.2, mobile ? 6 : 8, x, y, z)
  k.cyl(WHITE, 0.12, 0.1, ROOF_H - 0.62, mobile ? 5 : 8, x, y + 0.2, z)
  k.block(WHITE, 0.32, 0.12, 0.32, x, y + ROOF_H - 0.42, z)
  if (mobile) {
    k.box(LAMP_GLASS, 0.12, 0.16, 0.12, x, y + ROOF_H - 0.22, z)
    k.cone(BRASS, 0.12, 0.08, 4, x, y + ROOF_H - 0.14, z)
    lamps.push({ x, y: y + ROOF_H - 0.22, z })
    return
  }
  k.cyl(BRASS, 0.135, 0.135, 0.07, 8, x, y + 1.1, z, 0, 0, 0, true)
  for (const sx of [-1, 1]) {
    k.box(WHITE, 0.07, 0.22, 0.07, x + sx * 0.13, y + ROOF_H - 0.52, z, 0, 0, sx * 0.45)
    k.box(WHITE, 0.07, 0.22, 0.07, x, y + ROOF_H - 0.52, z + sx * 0.13, 0, sx * -0.45, 0)
  }
  k.box(IRON, 0.04, 0.04, 0.34, x, y + ROOF_H - 0.36, z + 0.17)
  k.box(LAMP_GLASS, 0.12, 0.16, 0.12, x, y + ROOF_H - 0.56, z + 0.32)
  k.cone(BRASS, 0.13, 0.09, 6, x, y + ROOF_H - 0.48, z + 0.32)
  k.cone(BRASS, 0.05, 0.06, 4, x, y + ROOF_H - 0.7, z + 0.32)
  lamps.push({ x, y: y + ROOF_H - 0.56, z: z + 0.32 })
}

/** 深胡桃双梁 + 阶梯暖黄檐 + 朱红压檐 + 白色齿状垂檐挂板 + 黄铜脊（桌面）。 */
function drawEave(k: Kit, corners: readonly XZ[], y: number, mobile: boolean): void {
  const [a, b, , d] = corners
  const cx = (corners[0][0] + corners[1][0] + corners[2][0] + corners[3][0]) / 4
  const cz = (corners[0][1] + corners[1][1] + corners[2][1] + corners[3][1]) / 4
  const lx = Math.hypot(b[0] - a[0], b[1] - a[1])
  const lz = Math.hypot(d[0] - a[0], d[1] - a[1])
  const ry = Math.atan2(b[0] - a[0], b[1] - a[1])
  const p = k.at(cx, y, cz, ry)
  for (const e of [-1, 1]) p.box(WOOD_D, 0.16, 0.22, lx + 0.4, e * (lz / 2), -0.14, 0)
  const steps = mobile ? 2 : 3
  for (let i = 0; i < steps; i++) {
    const f = 1 - i * 0.28
    p.box(YELLOW, (lz + 0.7) * f, 0.08, lx + 0.2 - i * 0.1, 0, 0.02 + i * 0.09, 0)
  }
  for (const e of [-1, 1]) p.box(WHITE, 0.05, 0.3, lx + 0.2, e * (lz / 2 + 0.33), -0.12, 0)
  if (mobile) {
    p.box(RED, lz + 0.78, 0.06, lx + 0.24, 0, -0.02, 0)
    return
  }
  for (const e of [-1, 1]) {
    p.box(RED, 0.08, 0.07, lx + 0.24, e * (lz / 2 + 0.36), 0.06, 0)
    for (let i = 0; i < 4; i++) p.box(WHITE, 0.05, 0.1, 0.08, e * (lz / 2 + 0.33), -0.3, -lx / 2 + ((i + 0.5) * lx) / 4)
  }
  p.box(BRASS, 0.1, 0.08, lx + 0.1, 0, 0.28, 0)
  for (const e of [-1, 1]) p.cone(BRASS, 0.06, 0.14, 4, 0, 0.3, e * (lx / 2 + 0.02))
}

/** 铁箍矿石桶堆 + 桶口冰蓝 / 琥珀晶簇 + 斜靠矿镐。 */
function drawBarrel(k: Kit, mobile: boolean): void {
  k.cyl(WOOD, 0.3, 0.26, 0.82, mobile ? 6 : 8, -0.15, 0, 0)
  k.cyl(WOOD, 0.22, 0.19, 0.56, mobile ? 6 : 8, 0.34, 0, 0.22)
  if (mobile) {
    k.cone(ICE, 0.08, 0.2, 5, -0.2, 0.8, 0.04)
    return
  }
  for (const y of [0.14, 0.6]) k.cyl(IRON, 0.31, 0.31, 0.05, 8, -0.15, y, 0, 0, 0, 0, true)
  k.cyl(IRON, 0.23, 0.23, 0.05, 8, 0.34, 0.42, 0.22, 0, 0, 0, true)
  k.cone(ICE, 0.08, 0.22, 5, -0.22, 0.8, 0.04)
  k.cone(AMBER, 0.07, 0.16, 5, -0.08, 0.8, -0.08, 0.5)
  k.cone(ICE, 0.05, 0.12, 4, -0.12, 0.8, 0.12, 1.1)
  k.beam(WOOD_D, new THREE.Vector3(0.46, 0, -0.3), new THREE.Vector3(0.12, 0.88, -0.06), 0.04)
  k.at(0.12, 0.88, -0.06, 0.6).box(IRON, 0.32, 0.05, 0.06, 0, 0, 0, 0, 0, 0.2)
}

/** 黄铜框剧场海报立架：双雕花木柱 + 顶灯罩 + 深蓝幕布火车剪影 + 金星浮雕（无文字）。 */
function drawPoster(k: Kit, mobile: boolean): void {
  for (const e of [-1, 1]) k.block(WOOD_D, 0.12, 1.95, 0.12, e * 0.5, 0, 0)
  if (mobile) {
    k.box(BRASS, 1.04, 0.86, 0.04, 0, 1.42, 0)
    k.box(CURTAIN, 0.92, 0.74, 0.05, 0, 1.42, 0.01)
    k.box(IRON, 0.5, 0.16, 0.02, 0, 1.32, 0.045)
    k.cone(BRASS, 0.14, 0.1, 4, 0, 2.0, 0.08)
    return
  }
  for (const e of [-1, 1]) k.block(WOOD, 0.18, 0.1, 0.18, e * 0.5, 1.95, 0)
  k.cone(BRASS, 0.16, 0.12, 6, 0, 2.05, 0.1)
  k.box(CURTAIN, 0.98, 0.78, 0.05, 0, 1.42, 0)
  for (const e of [-1, 1]) {
    k.box(BRASS, 1.06, 0.06, 0.07, 0, 1.42 + e * 0.42, 0.01)
    k.box(BRASS, 0.06, 0.9, 0.07, e * 0.53, 1.42, 0.01)
  }
  k.box(0x101418, 0.42, 0.16, 0.02, -0.1, 1.32, 0.04)
  k.box(0x101418, 0.16, 0.24, 0.02, 0.22, 1.36, 0.04)
  k.box(0x101418, 0.5, 0.06, 0.02, 0, 1.2, 0.04)
  k.cone(GOLD, 0.05, 0.1, 4, -0.32, 1.62, 0.04)
  k.cone(GOLD, 0.04, 0.08, 4, 0.3, 1.66, 0.04)
}

/** 蒸汽机车铸铁辐条轮 + 副黄铜齿轮 + 斜靠金矿石木箱。 */
function drawWheel(k: Kit, mobile: boolean): void {
  k.block(WOOD, 0.5, 0.18, 0.5, 0.35, 0, -0.3)
  const p = k.at(0, 0, 0, 0, -0.25)
  p.cyl(IRON, 0.5, 0.5, 0.08, mobile ? 6 : 12, 0, 0.5, 0, 0, Math.PI / 2, 0, true)
  p.cyl(WOOD_D, 0.1, 0.1, 0.14, mobile ? 5 : 6, 0, 0.5, -0.07, 0, Math.PI / 2)
  const spokes = mobile ? [0, Math.PI / 2] : [0, Math.PI / 4, Math.PI / 2, (3 * Math.PI) / 4]
  for (const r of spokes) p.box(WOOD_D, 0.92, 0.05, 0.04, 0, 0.5, 0, 0, 0, r)
  k.block(WOOD, 0.44, 0.3, 0.34, -0.42, 0, 0.28)
  k.cone(GOLD, 0.07, 0.1, 5, -0.48, 0.3, 0.24)
  if (mobile) return
  k.box(WOOD_D, 0.46, 0.05, 0.36, -0.42, 0.18, 0.28)
  k.cone(GOLD, 0.06, 0.09, 5, -0.34, 0.3, 0.34, 0.7)
  const g = k.at(0.48, 0, 0.24, 0.5, -0.2)
  g.cyl(BRASS, 0.2, 0.2, 0.05, 8, 0, 0.24, 0, 0, Math.PI / 2, 0, true)
  g.box(BRASS, 0.08, 0.08, 0.07, 0, 0.24, 0)
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2 + 0.4
    g.box(BRASS, 0.07, 0.07, 0.05, Math.cos(a) * 0.22, 0.24 + Math.sin(a) * 0.22, 0, 0, 0, a)
  }
}

/** 高低双层斜流木槽 + 矿洞牌门架挂暖金矿灯 + 木水车 + 沉金格栅 + 矿灯立杆 + 双锡盘 + 麻袋。 */
function drawTrough(k: Kit, mobile: boolean): void {
  for (const x of [-0.8, 0.8]) for (const z of [-0.22, 0.22]) k.block(WOOD_D, 0.08, x < 0 ? 0.82 : 0.54, 0.08, x, 0, z)
  k.box(WOOD, 1.1, 0.08, 0.5, -0.42, 0.86, 0, 0, 0, -0.09)
  for (const z of [-0.25, 0.25]) k.box(WOOD_D, 1.1, 0.16, 0.04, -0.42, 0.93, z, 0, 0, -0.09)
  k.box(WATER, 1.02, 0.02, 0.44, -0.42, 0.91, 0, 0, 0, -0.09)
  // 木质矿洞牌门架：双柱 + 横梁 + 坡顶 + 双面挂牌 + 吊挂暖金矿灯
  for (const z of [-0.36, 0.36]) k.block(WOOD_D, 0.09, 1.5, 0.09, -0.42, 0, z)
  k.box(WOOD_D, 0.14, 0.12, 0.9, -0.42, 1.56, 0)
  if (!mobile) {
    for (const e of [-1, 1]) k.box(WOOD, 0.34, 0.05, 0.56, -0.42, 1.68, e * 0.22, 0, e * 0.4, 0)
    for (const e of [-1, 1]) k.plane(SACK, 0.34, 0.16, -0.42 + e * 0.075, 1.56, 0, (e * Math.PI) / 2)
  }
  k.box(IRON, 0.02, 0.12, 0.02, -0.42, 1.44, 0)
  k.box(LAMP_GLASS, 0.12, 0.15, 0.12, -0.42, 1.3, 0)
  k.cone(BRASS, 0.1, 0.07, 4, -0.42, 1.38, 0)
  if (mobile) {
    k.cyl(TIN, 0.26, 0.2, 0.06, 6, -1.2, 0.02, 0.1)
    k.cone(SACK, 0.2, 0.42, 6, 1.2, 0, 0.12)
    return
  }
  k.box(WOOD, 0.95, 0.08, 0.5, 0.5, 0.62, 0, 0, 0, -0.09)
  for (const z of [-0.25, 0.25]) k.box(WOOD_D, 0.95, 0.16, 0.04, 0.5, 0.69, z, 0, 0, -0.09)
  k.box(WATER, 0.88, 0.02, 0.44, 0.5, 0.67, 0, 0, 0, -0.09)
  for (const x of [-0.6, -0.3, 0]) k.box(WOOD_D, 0.04, 0.05, 0.44, x, 0.9 - x * 0.09, 0)
  // 左侧小木水车（轴沿 z）
  for (const z of [-0.55, -0.15]) k.block(WOOD_D, 0.06, 0.7, 0.06, -1, 0, z)
  k.box(WOOD_D, 0.05, 0.05, 0.5, -1, 0.45, -0.35)
  k.cyl(WOOD, 0.3, 0.3, 0.06, 8, -1, 0.45, -0.35, 0, Math.PI / 2, 0, true)
  for (const a of [0, 2.09, 4.19]) k.box(WOOD_D, 0.05, 0.14, 0.08, -1 + Math.cos(a) * 0.3, 0.45 + Math.sin(a) * 0.3, -0.35, 0, 0, a)
  // 右侧矿灯立杆
  k.cyl(IRON, 0.035, 0.03, 1.5, 6, 1.15, 0, -0.3)
  k.box(LAMP_GLASS, 0.12, 0.16, 0.12, 1.15, 1.58, -0.3)
  k.cone(BRASS, 0.1, 0.08, 4, 1.15, 1.66, -0.3)
  k.cyl(TIN, 0.26, 0.2, 0.06, 6, -1.2, 0.02, 0.1)
  k.cyl(TIN, 0.22, 0.17, 0.05, 6, -0.85, 0.02, 0.32)
  k.ball(SACK, 0.22, 1.2, 0.2, 0.12, 6, 4, 1.25)
  k.cone(WOOD_D, 0.06, 0.1, 4, 1.2, 0.44, 0.12)
}

/** 多簇金矿晶块堆狗头金王（约 0.44 m 高，主锡盘 + 斜流槽末端；顶点并网格末尾，showNugget 只改 y）。 */
function drawNugget(k: Kit, mobile: boolean): void {
  k.cone(0xffd448, 0.2, 0.42, mobile ? 5 : 6, -1.2, 0.08, 0.1)
  k.cone(0xffe87a, 0.13, mobile ? 0.28 : 0.34, mobile ? 4 : 5, -1.09, 0.08, 0.02, 0.5)
  k.cone(0xd89818, 0.09, mobile ? 0.18 : 0.26, mobile ? 4 : 5, -1.31, 0.07, 0.18, 1.2)
  if (mobile) {
    k.cone(0xffd448, 0.05, 0.1, 4, -1.06, 0.07, 0.22)
    return
  }
  k.cyl(0xd89818, 0.09, 0.06, 0.3, 6, -1.31, 0.07, 0.15, 0.4, 0.3, 0)
  k.cyl(0xffd448, 0.07, 0.05, 0.22, 5, -1.24, 0.07, -0.04, 0, -0.35, 0.2)
  k.cone(0xffe87a, 0.09, 0.22, 5, -1.09, 0.08, 0.19, 1.9)
  k.cone(0xd89818, 0.07, 0.15, 4, -1.02, 0.07, 0.1, 0.7)
  k.cone(0xffe87a, 0.055, 0.13, 4, -1.35, 0.07, 0.22)
  k.cone(0xffd448, 0.05, 0.11, 4, -1.16, 0.07, 0.28)
  // 斜流槽末端伴生金块
  k.cone(0xffd448, 0.07, 0.14, 5, 0.92, 0.62, 0.05)
  k.cone(0xffe87a, 0.05, 0.1, 4, 0.98, 0.6, -0.08)
}

/** 维多利亚典藏照相亭：深酒红重檐塔顶 + 鎏金八角钟塔 + 胡桃护壁雕花柱 + 前后暖光壁灯 + 黄铜风箱相机 + 双面鎏金样片橱窗。 */
function drawPhoto(k: Kit, x: number, y: number, z: number, ry: number, mobile: boolean): void {
  const p = k.at(x, y, z, ry)
  p.block(WOOD_D, 1.9, 0.12, 1.4, 0, 0, 0)
  p.block(WOOD, 1.7, 0.95, 0.45, 0, 0.12, 0.42)
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) p.block(WHITE, 0.12, 2.3, 0.12, sx * 0.85, 0.12, sz * 0.62)
  // 深酒红斜坡重檐 + 黄铜脊饰 + 四角翘饰
  p.box(WINE, 1.15, 0.08, 1.74, -0.52, 2.62, 0, 0, 0, 0.18)
  p.box(WINE, 1.15, 0.08, 1.74, 0.52, 2.62, 0, 0, 0, -0.18)
  p.box(BRASS, 0.12, 0.09, 1.8, 0, 2.72, 0)
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) p.cone(BRASS, 0.05, 0.14, 4, sx * 0.98, 2.4, sz * 0.86)
  if (mobile) {
    p.cone(WINE, 0.2, 0.24, 4, 0, 2.76, 0)
    p.cone(BRASS, 0.04, 0.1, 4, 0, 3.0, 0)
  } else {
    p.box(WINE, 1.35, 0.06, 1.98, -0.62, 2.44, 0, 0, 0, 0.16)
    p.box(WINE, 1.35, 0.06, 1.98, 0.62, 2.44, 0, 0, 0, -0.16)
    for (const e of [-1, 1]) p.box(BRASS, 2.3, 0.06, 0.06, 0, 2.4, e * 0.97)
    // 屋顶中央鎏金八角小钟塔
    p.cyl(BRASS, 0.18, 0.16, 0.22, 8, 0, 2.76, 0, 0, 0, 0, true)
    for (const e of [-1, 1]) p.plane(WHITE, 0.15, 0.15, 0, 2.87, e * 0.185, e > 0 ? 0 : Math.PI)
    p.cone(WINE, 0.24, 0.22, 8, 0, 2.98, 0)
    p.cone(BRASS, 0.04, 0.12, 4, 0, 3.2, 0)
  }
  // 双面鎏金样片橱窗：青蓝晶洞 / 丹霞赤焰 / 星渊深蓝 / 黄金圣殿
  p.box(BRASS, 1.32, 0.92, 0.05, 0, 1.6, -0.6)
  p.box(LAMP_GLASS, 1.2, 0.8, 0.07, 0, 1.6, -0.6)
  const samples = [0x46c8e8, 0xe85a28, 0x2c3e9f, 0xf6c832]
  for (const e of [-1, 1]) {
    for (let i = 0; i < 4; i++) {
      const sx = -0.42 + i * 0.28
      if (!mobile) p.plane(BRASS, 0.26, 0.3, sx, 1.6, -0.6 + e * 0.041, e > 0 ? 0 : Math.PI)
      p.plane(samples[i], 0.22, 0.26, sx, 1.6, -0.6 + e * 0.045, e > 0 ? 0 : Math.PI)
    }
  }
  p.box(WOOD_D, 1.32, 0.16, 0.09, 0, 2.12, -0.6)
  // 前后双侧黄铜暖光壁灯
  for (const sz of [-1, 1]) {
    if (!mobile) p.box(BRASS, 0.04, 0.04, 0.16, 0, 2.16, sz * 0.7)
    p.box(LAMP_GLASS, 0.11, 0.15, 0.11, 0, 2.0, sz * 0.78)
    p.cone(BRASS, 0.1, 0.08, 4, 0, 2.08, sz * 0.78)
    if (!mobile) p.cone(BRASS, 0.04, 0.06, 4, 0, 1.86, sz * 0.78)
  }
  // 深胡桃木雕花半高护壁板 + 拱形门楣横梁
  for (const sx of [-1, 1]) {
    p.box(WOOD_D, 0.18, 1.0, 0.18, sx * 0.85, 0.62, 0.62)
    if (!mobile) p.box(WOOD_D, 0.18, 1.0, 0.18, sx * 0.85, 0.62, -0.62)
  }
  for (const sz of [-1, 1]) p.box(WOOD_D, 1.86, 0.14, 0.1, 0, 2.3, sz * 0.62)
  if (mobile) {
    p.box(WOOD_D, 0.16, 0.14, 0.2, 0.35, 1.2, 0.42)
    p.box(WOOD, 0.12, 0.1, 0.1, 0.35, 1.2, 0.56)
    p.box(BRASS, 0.06, 0.06, 0.08, 0.35, 1.2, 0.64)
    return
  }
  for (const sz of [-1, 1]) for (const sx of [-1, 1]) p.box(WOOD_D, 0.3, 0.08, 0.09, sx * 0.7, 2.18, sz * 0.62, 0, 0, sx * 0.5)
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) p.box(WOOD, 0.07, 0.26, 0.07, sx * 0.78, 2.1, sz * 0.62, 0, 0, sx * 0.7)
  p.block(WOOD, 1.5, 0.08, 0.5, 0, 0, 0.85)
  p.box(BRASS, 1.78, 0.06, 0.52, 0, 1.1, 0.42)
  for (const e of [-1, 1]) p.box(WOOD_D, 0.5, 0.6, 0.03, e * 0.45, 0.55, 0.66)
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) p.box(WHITE, 0.2, 0.08, 0.2, sx * 0.85, 2.46, sz * 0.62)
  // 大尺寸黄铜风箱老式相机：胡桃木三脚架 + 折叠皮腔 + 黄铜大镜头筒 + 镁粉闪光反射罩
  const top = new THREE.Vector3(0.35, 1.32, 0.42)
  for (const a of [0, 2.09, 4.19]) {
    p.beam(WOOD_D, new THREE.Vector3(0.35 + Math.cos(a) * 0.14, 1.07, 0.42 + Math.sin(a) * 0.14), top, 0.025)
  }
  p.box(WOOD_D, 0.2, 0.18, 0.1, 0.35, 1.42, 0.34)
  p.box(0x3a2418, 0.16, 0.14, 0.05, 0.35, 1.42, 0.42)
  p.box(0x2e1c12, 0.14, 0.12, 0.05, 0.35, 1.42, 0.48)
  p.box(0x3a2418, 0.12, 0.1, 0.05, 0.35, 1.42, 0.54)
  p.box(WOOD, 0.14, 0.16, 0.04, 0.35, 1.42, 0.58)
  p.cyl(BRASS, 0.06, 0.05, 0.12, 8, 0.35, 1.42, 0.6, 0, Math.PI / 2)
  p.plane(ICE, 0.09, 0.09, 0.35, 1.42, 0.725)
  p.box(IRON, 0.03, 0.12, 0.03, 0.35, 1.56, 0.34)
  p.at(0.35, 1.62, 0.32, 0, -0.5).cone(BRASS, 0.11, 0.09, 6, 0, 0, 0)
}

// ── 动态微光 fx（aKind / aPhase / aSub 驱动，1 DC）─────────────────────────────

interface FxArrays {
  pos: number[]
  col: number[]
  corner: number[]
  kind: number[]
  phase: number[]
  size: number[]
  sub: number[]
}

const CORNERS: readonly (readonly [number, number])[] = [[-1, -1], [1, -1], [1, 1], [-1, 1]]

function fxQuad(f: FxArrays, pts: readonly (readonly [number, number, number])[], color: number, kind: number, phase: number, size: number, sub: number): void {
  const c = new THREE.Color(color)
  for (const i of [0, 1, 2, 0, 2, 3]) {
    f.pos.push(pts[i][0], pts[i][1], pts[i][2])
    f.col.push(c.r, c.g, c.b)
    f.corner.push(CORNERS[i][0], CORNERS[i][1])
    f.kind.push(kind)
    f.phase.push(phase)
    f.size.push(size)
    f.sub.push(sub)
  }
}

/** 广告牌 quad：4 顶点同锚点，顶点着色器里朝相机展开。 */
function fxBill(f: FxArrays, x: number, y: number, z: number, color: number, kind: number, phase: number, size: number, sub = 0): void {
  fxQuad(f, [[x, y, z], [x, y, z], [x, y, z], [x, y, z]], color, kind, phase, size, sub)
}

const FX_VERT = /* glsl */ `
attribute vec2 aCorner;
attribute float aKind;
attribute float aPhase;
attribute float aSize;
attribute float aSub;
attribute vec3 aColor;
uniform float uTime;
uniform float uBurst;
uniform float uNugget;
varying vec2 vUv;
varying vec3 vCol;
varying float vKind;
varying float vPhase;
varying float vSub;
varying float vFade;
void main() {
  vUv = aCorner;
  vCol = aColor;
  vKind = aKind;
  vPhase = aPhase;
  vSub = aSub;
  vFade = 1.0;
  vec4 mv;
  if (aKind < 0.5) {
    mv = modelViewMatrix * vec4(position, 1.0);
    mv.xy += aCorner * aSize;
  } else if (aKind < 1.5) {
    mv = modelViewMatrix * vec4(position, 1.0);
  } else if (aKind < 2.5) {
    float life = 1.0 - uBurst;
    if (aSub < 0.5) {
      float ang = aPhase * 6.28318 + life * 2.6 + uTime * 0.6;
      float r = 0.06 + life * 0.8;
      vec3 c = position + vec3(cos(ang) * r, 0.1 + life * 1.25, sin(ang) * r);
      mv = modelViewMatrix * vec4(c, 1.0);
      mv.xy += aCorner * aSize * (0.35 + 0.65 * uBurst);
      vFade = uBurst * uBurst;
    } else if (aSub < 1.5) {
      mv = modelViewMatrix * vec4(position, 1.0);
      mv.x += aCorner.x * aSize * (0.3 + 0.7 * uBurst);
      mv.y += (aCorner.y * 0.5 + 0.5) * 1.5 * uBurst;
      vFade = uBurst * 0.8;
    } else {
      mv = modelViewMatrix * vec4(position, 1.0);
      vFade = uBurst;
    }
  } else if (aKind < 3.5) {
    mv = modelViewMatrix * vec4(position, 1.0);
    mv.xy += aCorner * aSize;
    float sh = fract(uTime * 0.12 + aPhase);
    vFade = 0.7 + 0.2 * sin(uTime * 0.9 + aPhase * 6.28318)
      + smoothstep(0.0, 0.015, sh) * (1.0 - smoothstep(0.015, 0.06, sh)) * 1.4;
  } else {
    if (aSub < 0.5) {
      mv = modelViewMatrix * vec4(position, 1.0);
      mv.xy += aCorner * aSize * (0.9 + 0.1 * sin(uTime * 1.7 + aPhase * 6.28318));
      vFade = uNugget * (0.75 + 0.25 * sin(uTime * 1.3 + aPhase * 6.28318));
    } else {
      float rise = fract(uTime * 0.22 + aPhase);
      vec3 c = position + vec3(sin(aPhase * 40.0 + uTime * 0.7) * 0.1, rise * 0.55, cos(aPhase * 31.0) * 0.1);
      mv = modelViewMatrix * vec4(c, 1.0);
      mv.xy += aCorner * aSize * (1.0 - rise * 0.6);
      vFade = uNugget * sin(rise * 3.14159) * (0.6 + 0.4 * sin(uTime * 6.0 + aPhase * 50.0));
    }
  }
  gl_Position = projectionMatrix * mv;
}
`

const FX_FRAG = /* glsl */ `
uniform float uTime;
uniform float uNight;
uniform float uBurst;
varying vec2 vUv;
varying vec3 vCol;
varying float vKind;
varying float vPhase;
varying float vSub;
varying float vFade;
float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
void main() {
  float d = length(vUv);
  float a = 0.0;
  vec3 col = vCol;
  if (vKind < 0.5) {
    if (d > 1.0) discard;
    float breath = 0.78 + 0.22 * sin(uTime * 1.3 + vPhase * 6.28318);
    float core = exp(-d * d * 7.0);
    float halo = pow(1.0 - d, 2.6);
    a = (core * 0.65 + halo * 0.3) * breath * mix(0.3, 1.0, uNight);
  } else if (vKind < 1.5) {
    float edge = (1.0 - smoothstep(0.8, 1.0, abs(vUv.x))) * (1.0 - smoothstep(0.75, 1.0, abs(vUv.y)));
    float w = sin(vUv.x * 9.0 - uTime * 2.2 + sin(vUv.y * 7.0 + uTime * 1.1) * 0.9);
    float glint = smoothstep(0.86, 0.995, w) * 0.55;
    vec2 cell = floor((vUv + 1.0) * vec2(7.0, 3.0));
    float h = hash21(cell);
    float tw = step(0.72, h) * (0.5 + 0.5 * sin(uTime * (2.0 + h * 3.0) + h * 40.0));
    a = (glint + tw * 0.5) * edge * 0.6;
    col = mix(col, vec3(1.0, 0.85, 0.4), tw * 0.8);
  } else if (vKind < 2.5) {
    if (vSub < 0.5) {
      if (d > 1.0) discard;
      float core = exp(-d * d * 9.0);
      float arm = exp(-abs(vUv.x) * 9.0) + exp(-abs(vUv.y) * 9.0);
      a = (core * 0.8 + arm * 0.35 * (1.0 - d)) * vFade;
    } else if (vSub < 1.5) {
      float gx = max(0.0, 1.0 - abs(vUv.x));
      a = gx * gx * (1.0 - (vUv.y * 0.5 + 0.5)) * vFade * 0.5;
    } else {
      float life = 1.0 - uBurst;
      float ring = 1.0 - smoothstep(0.0, 0.16, abs(d - life * 0.95));
      a = ring * vFade * 0.55;
    }
  } else if (vKind < 3.5) {
    float box = max(abs(vUv.x), abs(vUv.y) * 1.3);
    a = (1.0 - smoothstep(0.45, 1.0, box)) * 0.4 * vFade * mix(0.55, 1.0, uNight);
  } else {
    if (d > 1.0) discard;
    float core = exp(-d * d * 6.0);
    if (vSub < 0.5) {
      float halo = pow(1.0 - d, 2.2);
      a = (core * 0.5 + halo * 0.28) * vFade * mix(0.8, 1.0, uNight);
    } else {
      float arm = exp(-abs(vUv.x) * 8.0) + exp(-abs(vUv.y) * 8.0);
      a = (core * 0.7 + arm * 0.3 * (1.0 - d)) * vFade;
    }
  }
  if (a < 0.004) discard;
  gl_FragColor = vec4(col * a, a);
}
`

// ── 组装 ─────────────────────────────────────────────────────────────────────

export function createJourneyExterior(ctx: ModCtx, L: JourneyLayout, own: MldObstacle[]): JourneyExterior {
  const mobile = ctx.tier === 'mobile'
  const sb = new Bucket()
  const k = new Kit(sb)
  const lamps: LampSpot[] = []

  if (L.maze) {
    const m = L.maze
    for (const p of L.posts) {
      if (!p) continue
      drawPost(k, p[0], groundHeight(p[0], p[1]), p[1], mobile, lamps)
      own.push({ kind: 'circle', x: p[0], z: p[1], r: 0.18, label: MOD_LABEL })
    }
    const yTop = groundHeight(...rectAt(m, m.depth / 2, m.width / 2)) + ROOF_H
    for (const [s0, s1] of [[0, m.depth / 2], [m.depth / 2, m.depth]] as const) {
      drawEave(k, [rectAt(m, s0 + 0.1, -0.45), rectAt(m, s1 - 0.1, -0.45), rectAt(m, s1 - 0.1, m.width + 0.45), rectAt(m, s0 + 0.1, m.width + 0.45)], yTop, mobile)
    }
  }
  for (const pr of L.props) {
    const [x, z] = pr.at
    const p = k.at(x, groundHeight(x, z), z, pr.ry)
    if (pr.kind === 'barrel') drawBarrel(p, mobile)
    else if (pr.kind === 'poster') drawPoster(p, mobile)
    else drawWheel(p, mobile)
    own.push({ kind: 'circle', x, z, r: PROP_R[pr.kind], label: MOD_LABEL })
  }
  if (L.photo) {
    const [x, z] = L.photo.at
    const gy = groundHeight(x, z)
    drawPhoto(k, x, gy, z, L.photo.ry, mobile)
    for (const sz of [-1, 1]) {
      const w = toWorld([x, z], gy, L.photo.ry, 0, 2.0, sz * 0.78)
      lamps.push({ x: w[0], y: w[1], z: w[2] })
    }
    own.push({ kind: 'circle', x, z, r: 1.0, label: MOD_LABEL })
  }
  let nv0 = 0
  let nv1 = 0
  if (L.trough) {
    const [x, z] = L.trough.at
    const gy = groundHeight(x, z)
    const p = k.at(x, gy, z, L.trough.ry)
    drawTrough(p, mobile)
    const portal = toWorld([x, z], gy, L.trough.ry, -0.42, 1.3, 0)
    lamps.push({ x: portal[0], y: portal[1], z: portal[2] })
    if (!mobile) {
      const pole = toWorld([x, z], gy, L.trough.ry, 1.15, 1.58, -0.3)
      lamps.push({ x: pole[0], y: pole[1], z: pole[2] })
    }
    own.push({ kind: 'circle', x, z, r: TROUGH_R, label: MOD_LABEL })
    nv0 = vcount(sb)
    drawNugget(p, mobile)
    nv1 = vcount(sb)
  }

  const sg = sb.build()
  const staticMesh = sg ? new THREE.Mesh(sg, ctx.toon.slot('cutout', sg)) : null
  if (staticMesh && sg) {
    staticMesh.name = `${RIDE_ID}-exterior`
    staticMesh.matrixAutoUpdate = false
    // 金块压地下时顶点超出构建期包围球，放宽半径防误剔除
    if (sg.boundingSphere) sg.boundingSphere.radius += NUGGET_SINK + 0.5
  }
  const nuggetY = sg && nv1 > nv0 ? Float32Array.from((sg.attributes.position.array as Float32Array).subarray(nv0 * 3, nv1 * 3)) : null
  let nuggetOn = false
  const setNugget = (on: boolean) => {
    nuggetOn = on
    if (!sg || !nuggetY) return
    const pos = sg.attributes.position as THREE.BufferAttribute
    const arr = pos.array as Float32Array
    for (let i = nv0; i < nv1; i++) arr[i * 3 + 1] = nuggetY[(i - nv0) * 3 + 1] - (on ? 0 : NUGGET_SINK)
    pos.needsUpdate = true
  }
  setNugget(false)

  // fx：风灯呼吸晕 / 槽面流水金砂 / 淘金爆金星环 + 光柱 + 涟漪 / 金王常驻光晕星屑 / 橱窗暖光快门
  const f: FxArrays = { pos: [], col: [], corner: [], kind: [], phase: [], size: [], sub: [] }
  for (let i = 0; i < lamps.length; i++) {
    const lp = lamps[i]
    fxBill(f, lp.x, lp.y, lp.z, 0xffd9a0, 0, (i * 0.37) % 1, mobile ? 0.4 : 0.5)
  }
  let panWorld: [number, number, number] | null = null
  if (L.trough) {
    const [tx, tz] = L.trough.at
    const gy = groundHeight(tx, tz)
    const ry = L.trough.ry
    const waterQuad = (cx: number, cy: number, hx: number, hz: number) => {
      const pts = CORNERS.map(([sx, sz]) => toWorld([tx, tz], gy, ry, cx + sx * hx, cy + 0.02 - 0.09 * sx * hx, sz * hz)) as [number, number, number][]
      fxQuad(f, pts, 0x8fd0ff, 1, 0, 1, 0)
    }
    waterQuad(-0.42, 0.91, 0.51, 0.22)
    if (!mobile) waterQuad(0.5, 0.67, 0.44, 0.22)
    // 斜流槽水面常驻闪烁金砂
    const sands: readonly (readonly [number, number, number])[] = mobile
      ? [[-0.7, 0.95, 0.08], [-0.25, 0.92, -0.1]]
      : [[-0.7, 0.95, 0.08], [-0.25, 0.92, -0.1], [0.3, 0.71, 0.1], [0.75, 0.66, -0.08]]
    for (let i = 0; i < sands.length; i++) {
      const w = toWorld([tx, tz], gy, ry, sands[i][0], sands[i][1], sands[i][2])
      fxBill(f, w[0], w[1], w[2], 0xffe08a, 3, 0.2 + i * 0.23, 0.06)
    }
    panWorld = toWorld([tx, tz], gy, ry, -1.2, 0.3, 0.1)
    const stars = mobile ? 8 : 14
    for (let i = 0; i < stars; i++) fxBill(f, panWorld[0], panWorld[1], panWorld[2], 0xffe08a, 2, i / stars, 0.16, 0)
    fxBill(f, panWorld[0], panWorld[1], panWorld[2], 0xffd870, 2, 0, 0.3, 1)
    const rp = CORNERS.map(([sx, sz]) => toWorld([tx, tz], gy, ry, -1.2 + sx * 0.9, 0.1, 0.1 + sz * 0.9)) as [number, number, number][]
    fxQuad(f, rp, 0xa8dcff, 2, 0, 1, 2)
    // 狗头金王常驻柔和金晕 + 缓慢升腾金色星屑（uNugget 门控，不随 burst 消失）
    const hw = toWorld([tx, tz], gy, ry, -1.2, 0.42, 0.1)
    fxBill(f, hw[0], hw[1], hw[2], 0xffd870, 4, 0, mobile ? 0.4 : 0.55, 0)
    const sparks = mobile ? 4 : 6
    for (let i = 0; i < sparks; i++) fxBill(f, hw[0], hw[1] - 0.04, hw[2], 0xffe87a, 4, i / sparks, 0.07, 1)
  }
  if (L.photo) {
    const [px, pz] = L.photo.at
    const gy = groundHeight(px, pz)
    const w = toWorld([px, pz], gy, L.photo.ry, 0, 1.6, -0.5)
    fxBill(f, w[0], w[1], w[2], 0xffe2b0, 3, 0.15, mobile ? 0.6 : 0.75)
    const wb = toWorld([px, pz], gy, L.photo.ry, 0, 1.6, -0.72)
    fxBill(f, wb[0], wb[1], wb[2], 0xffe2b0, 3, 0.55, mobile ? 0.5 : 0.65)
  }

  let fxMesh: THREE.Mesh | null = null
  let fxMat: THREE.ShaderMaterial | null = null
  let fg: THREE.BufferGeometry | null = null
  if (f.pos.length) {
    fg = new THREE.BufferGeometry()
    fg.setAttribute('position', new THREE.Float32BufferAttribute(f.pos, 3))
    fg.setAttribute('aColor', new THREE.Float32BufferAttribute(f.col, 3))
    fg.setAttribute('aCorner', new THREE.Float32BufferAttribute(f.corner, 2))
    fg.setAttribute('aKind', new THREE.Float32BufferAttribute(f.kind, 1))
    fg.setAttribute('aPhase', new THREE.Float32BufferAttribute(f.phase, 1))
    fg.setAttribute('aSize', new THREE.Float32BufferAttribute(f.size, 1))
    fg.setAttribute('aSub', new THREE.Float32BufferAttribute(f.sub, 1))
    fg.computeBoundingSphere()
    fxMat = new THREE.ShaderMaterial({
      name: `${RIDE_ID}-exterior-fx`,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      premultipliedAlpha: true,
      fog: false,
      uniforms: { uTime: { value: 0 }, uNight: { value: 0 }, uBurst: { value: 0 }, uNugget: { value: 0 } },
      vertexShader: FX_VERT,
      fragmentShader: FX_FRAG,
    })
    fxMesh = new THREE.Mesh(fg, fxMat)
    fxMesh.name = `${RIDE_ID}-exterior-fx`
    fxMesh.frustumCulled = false
    fxMesh.renderOrder = 5
    fxMesh.visible = false
  }

  let burst = 0
  const nearMax = mobile ? FX_NEAR.mobile : FX_NEAR.desktop

  return {
    staticMesh,
    fxMesh,
    showNugget: setNugget,
    triggerPanBurst(intensity = 1) {
      burst = Math.max(burst, Math.min(1, Math.max(0.15, intensity)))
    },
    update(dt, t, night, visible, nearDist) {
      if (staticMesh) staticMesh.visible = visible
      burst = Math.max(0, burst - dt * 0.32)
      if (!fxMesh || !fxMat) return
      const on = visible && nearDist < nearMax
      fxMesh.visible = on
      if (!on) return
      fxMat.uniforms.uTime.value = t
      fxMat.uniforms.uNight.value = night
      fxMat.uniforms.uBurst.value = burst
      fxMat.uniforms.uNugget.value = nuggetOn ? 1 : 0
    },
    budget: {
      staticTri: sg ? sg.attributes.position.count / 3 : 0,
      fxTri: fg ? fg.attributes.position.count / 3 : 0,
    },
    dispose() {
      if (staticMesh) {
        staticMesh.visible = false
        staticMesh.removeFromParent()
        staticMesh.geometry.dispose()
      }
      if (fxMesh) {
        fxMesh.visible = false
        fxMesh.removeFromParent()
        fxMesh.geometry.dispose()
      }
      fxMat?.dispose()
    },
  }
}