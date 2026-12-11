/**
 * 福满云天 · 电影级 3D 精装与动态演出场景引擎。
 *
 * 七层结构（桌面 ≤7 DC / ~8.2k△，移动 ≤4 DC / ~3.0k△）：
 *  DC1 fuman-arch      合批精装（朱漆护墙 / 朱漆鎏金柱套 / 柱础 / 梯裙 / 藻井 / 平座莲头 / 鹤炉 /
 *                      铜钟 / 宫灯盖托 / 照壁框 / 供案 / 签案 / 半窗亭 / 浑天云莲），cutout 槽；
 *                      浑天仪双环与铜钟、龙印用「顶点区间 CPU 动画」保持单 DC。
 *  DC1b fuman-lamps    桌面夜灯单独 night 槽网格（宫灯灯体 + 盛世华灯轮廓灯带全进此桶）；
 *                      移动并入 DC1（lightLamps 零额外 DC）。
 *  DC2 fuman-mural     背墙青绿金箔照壁（盖住原三颗黑球）。
 *  DC3 fuman-carpet    首层斜铺地毯，逐顶点贴 floorY 坡。
 *  DC4 fuman-lanterns  InstancedMesh 孔明天灯（环境湖流 + 放灯槽位）。
 *  DC5 fuman-volumetric 丁达尔光柱 + 檐口云海流雾（桌面）。
 *  DC6 fuman-particles THREE.Points 金尘 / 檀香火星 / 演出爆点（桌面）。
 *
 * 空间口径：hallRoot 位于 (site.x, floor, site.z)，rotation.y = HALL_YAW，scale = 1；
 * 所有竖向尺寸在构建时 ×K（rideHeightK），环 / 灯 / 莲保持正圆。
 * Node（无 DOM）可构造 / step / reset / dispose；不新增动画循环，帧由持有者给。
 */
import * as THREE from 'three'
import { MLD_SITES, type MldObstacle } from '../../../contract.ts'
import { Bucket, Kit, T, glowScale, triangleCount } from '../../../kit.ts'
import { lampKit, lightLamps } from '../../kits/night-lamp.ts'
import type { ModCtx } from '../../mods/host.ts'
import { linearRgb } from '../../style/toon.ts'
import { groundHeight } from '../../terrain.ts'
import { HALL_YAW, STAIR, floorY, fumanLocalToWorld } from './seat.ts'
import {
  createCarpetMaterial, createLanternMaterial, createMuralMaterial,
  createParticleMaterial, createVolumetricMaterial, disposeShaderMaterial, updateFumanShaders,
} from './shaders.ts'
import { FESTIVAL_DURATION_S, mulberry32, type LanternTierId, type SealRarity } from './rules.ts'

// ── 对外契约 ─────────────────────────────────────────────────────────────

export type FumanSpot = { readonly x: number; readonly z: number; readonly yaw: number }
export interface FumanSpots {
  readonly desk: FumanSpot | null
  readonly screen: FumanSpot | null
}
export interface FumanSceneState {
  readonly night: number
  readonly resonance: number
  readonly festival: number
  readonly windBias: number
  readonly sealGlow: number
  readonly visible: boolean
}
export interface FumanScene {
  readonly group: THREE.Group
  readonly budget: { readonly dc: number; readonly triangles: number }
  step(dt: number, t: number, state: FumanSceneState): void
  pulseBeat(combo: number): void
  strikeBell(tier: LanternTierId, windBias: number): void
  stampSeal(rarity: SealRarity): void
  triggerFestivalBurst(): void
  reset(): void
  dispose(): void
}

// ── 坐标与色板 ───────────────────────────────────────────────────────────

const site = MLD_SITES.fumanyuntian
const floor = groundHeight(site.x, site.z)
const K = fumanLocalToWorld(0, 1, 0).y - floor
const Y = (ly: number) => ly * K
const hallC = Math.cos(HALL_YAW), hallS = Math.sin(HALL_YAW)
const crossSlope = floorY(1, 0) - floorY(0, 0)

const GOLD = 0xd8a441, GOLD_HI = 0xf7d683, CINNABAR = 0x9e2a22, VERMILION = 0xc83e2b
const LACQUER = 0x6e2018, WALNUT = 0x4a3222, MARBLE = 0xf1ebdd, PAPER = 0xdacba8
const BRONZE = 0x6d5a35, JADE = 0x4f9e85, INK = 0x1d242b, EMBER = 0xffb347
const STAMP_INK: readonly [number, number, number, number] = [0xad3526, 0xc23a2b, 0xd98e2b, 0xf2c14e]

const rng = mulberry32(0xf0_9a21)

/** 世界点 → 阁局部（ly 口径的 y 用渲染米 / K）。 */
function toLocal(p: FumanSpot) {
  const dx = p.x - site.x, dz = p.z - site.z
  return {
    x: dx * hallC - dz * hallS,
    z: dx * hallS + dz * hallC,
    y: groundHeight(p.x, p.z) - floor,
    yaw: p.yaw - HALL_YAW,
  }
}

// ── 顶点区间动画（单 DC 内的钟摆 / 印落 / 环转） ─────────────────────────

interface VertRange { readonly start: number; count: number }
interface SpinPart extends VertRange {
  readonly base: Float32Array
  readonly baseNor: Float32Array
  px: number; py: number; pz: number
  ax: number; ay: number; az: number
  angle: number
}
function vertStart(b: Bucket): number {
  let n = 0
  for (const p of b.parts) n += p.geo.index ? p.geo.index.count : p.geo.attributes.position.count
  return n
}
function captureRange(geo: THREE.BufferGeometry, start: number, end: number): SpinPart {
  const attr = geo.getAttribute('position') as THREE.BufferAttribute
  const nor = geo.getAttribute('normal') as THREE.BufferAttribute
  const safeEnd = Math.min(attr.count, Math.max(start, end))
  const count = safeEnd - start
  const base = new Float32Array(count * 3)
  base.set((attr.array as Float32Array).subarray(start * 3, safeEnd * 3))
  const baseNor = new Float32Array(count * 3)
  baseNor.set((nor.array as Float32Array).subarray(start * 3, safeEnd * 3))
  return { start, count, base, baseNor, px: 0, py: 0, pz: 0, ax: 0, ay: 1, az: 0, angle: 0 }
}
const _rot = new THREE.Matrix4(), _m = new THREE.Matrix4(), _m2 = new THREE.Matrix4(), _v = new THREE.Vector3()
const _axis = new THREE.Vector3()
/** 绕 (px,py,pz) 的轴旋转 base 顶点与法线，增量写回 position / normal 区间。 */
function applySpin(attr: THREE.BufferAttribute, norAttr: THREE.BufferAttribute, part: SpinPart, angle: number) {
  _axis.set(part.ax, part.ay, part.az).normalize()
  _rot.makeRotationAxis(_axis, angle)
  _m.makeTranslation(part.px, part.py, part.pz).multiply(_rot)
  _m2.makeTranslation(-part.px, -part.py, -part.pz)
  _m.multiply(_m2)
  const arr = attr.array as Float32Array
  const narr = norAttr.array as Float32Array
  for (let i = 0; i < part.count; i++) {
    const o = (part.start + i) * 3, b = i * 3
    _v.set(part.base[b], part.base[b + 1], part.base[b + 2]).applyMatrix4(_m)
    arr[o] = _v.x; arr[o + 1] = _v.y; arr[o + 2] = _v.z
    _v.set(part.baseNor[b], part.baseNor[b + 1], part.baseNor[b + 2]).applyMatrix4(_rot)
    narr[o] = _v.x; narr[o + 1] = _v.y; narr[o + 2] = _v.z
  }
  attr.addUpdateRange(part.start * 3, part.count * 3)
  norAttr.addUpdateRange(part.start * 3, part.count * 3)
  attr.needsUpdate = true
  norAttr.needsUpdate = true
}
/** 平移 base 顶点（龙印起落）。 */
function applyShift(attr: THREE.BufferAttribute, part: VertRange & { base: Float32Array }, dx: number, dy: number, dz: number) {
  const arr = attr.array as Float32Array
  for (let i = 0; i < part.count; i++) {
    const o = (part.start + i) * 3, b = i * 3
    arr[o] = part.base[b] + dx; arr[o + 1] = part.base[b + 1] + dy; arr[o + 2] = part.base[b + 2] + dz
  }
  attr.addUpdateRange(part.start * 3, part.count * 3)
  attr.needsUpdate = true
}
const smooth = (x: number) => { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t) }

// ── DC1 精装构件（阁局部渲染坐标，竖向已 ×K） ────────────────────────────

/** ly 口径画笔助手：y 与高度自动 ×K。 */
function bx(k: Kit, c: number, w: number, h: number, d: number, x: number, ly: number, z: number, ry = 0, rx = 0, rz = 0) {
  k.box(c, w, h * K, d, x, Y(ly), z, ry, rx, rz)
}
function bl(k: Kit, c: number, w: number, h: number, d: number, x: number, ly: number, z: number, ry = 0) {
  k.block(c, w, h * K, d, x, Y(ly), z, ry)
}
function cy(k: Kit, c: number, rb: number, rt: number, h: number, seg: number, x: number, ly: number, z: number) {
  k.cyl(c, rb, rt, h * K, seg, x, Y(ly), z)
}
function ba(k: Kit, c: number, r: number, x: number, ly: number, z: number, w = 6, h = 4, sy = 1) {
  k.ball(c, r, x, Y(ly), z, w, h, sy * K)
}

/** 墙裙 + 鎏金踢脚：侧墙朱漆护墙加高 1.15 随 0.28 坡旋转（上下双金线 + 胡桃棂柱回廊 + 金檐线 + 宫廷壁灯），背墙随 crossSlope，前墙留两门洞。 */
function buildWainscot(k: Kit, lamp: Kit, mobile: boolean) {
  const sideAngle = -Math.atan(0.28 * K)
  const backAngle = Math.atan(crossSlope * K)
  for (const s of [-1, 1]) {
    const x = s * 4.14, zc = -0.1
    const yc = floorY(x, zc) + 0.575
    // 整面实心暖玉灰宫殿内衬墙（覆盖 x=±4.20、y 从地板下至 6.65 顶板，彻底封死左右楼梯外侧灰蓝/夜空虚空！）
    bx(k, 0xd8cbb2, 0.06, 6.9, 8.45, s * 4.20, 3.2, zc)
    k.box(LACQUER, 0.07, 1.15 * K, 8.3, x, Y(yc), zc, 0, sideAngle)
    if (!mobile) {
      k.box(GOLD, 0.085, 0.05 * K, 8.3, x, Y(yc + 0.59), zc, 0, sideAngle)
      k.box(GOLD, 0.085, 0.04 * K, 8.3, x, Y(yc - 0.40), zc, 0, sideAngle)
      // 纵向胡桃木棂柱：护墙顶直连金檐线，冷灰墙装成宫殿木作回廊
      for (const z of [-2.9, -0.1, 2.7]) {
        const yBot = floorY(x, z) + 1.15, yTop = 4.65
        bx(k, WALNUT, 0.09, yTop - yBot, 0.12, s * 4.10, (yTop + yBot) / 2, z)
      }
      bx(k, GOLD, 0.1, 0.07, 8.3, s * 4.10, 4.65, zc)
      // 两侧高窗暗朱漆顶枋（封死 y=5.0..6.5 梯井上空漏天缝隙）
      bx(k, WALNUT, 0.14, 1.65, 8.5, s * 4.18, 5.75, 0)
      for (const z of [-1.8, 1.8]) {
        const ys = floorY(x, z) + 2.3
        bx(k, CINNABAR, 0.1, 0.08, 0.12, s * 4.06, ys, z)
        lamp.ball(0xffa048, 0.10, s * 4.0, Y(ys + 0.10), z, 4, 3)
      }
    }
  }
  const zb = -4.14, yb = floorY(0, zb) + 0.27
  k.box(LACQUER, 8.3, 0.54 * K, 0.07, 0, Y(yb), zb, 0, 0, backAngle)
  if (!mobile) k.box(GOLD, 8.3, 0.05 * K, 0.085, 0, Y(yb + 0.29), zb, 0, 0, backAngle)
  // 前墙：主门 x∈[-1.25,1.25]、左出口 x∈[-3.78,-1.95] 留空
  const zf = 4.14
  for (const [xc, w] of [[2.75, 2.9], [-1.6, 0.68], [-3.99, 0.42]] as const) {
    const yf = floorY(xc, zf) + 0.24
    bx(k, LACQUER, w, 0.48, 0.07, xc, yf, zf)
    if (!mobile) bx(k, GOLD, w, 0.05, 0.085, xc, yf + 0.26, zf)
  }
}

/** 大理石柱础 + 朱漆鎏金柱套（包住原炭黑柱）+ 三道金箍 + 角柱雀替；二层前廊中央双柱同套。 */
function buildColumns(k: Kit, mobile: boolean) {
  const cols: ReadonlyArray<readonly [number, number, boolean]> = mobile
    ? [[-4.5, -4.5, true], [4.5, -4.5, true], [-4.5, 4.5, true], [4.5, 4.5, true]]
    : [[-4.5, -4.5, true], [4.5, -4.5, true], [-4.5, 4.5, true], [4.5, 4.5, true], [-1.5, 4.5, false], [1.5, 4.5, false]]
  const seg = mobile ? 6 : 8
  for (const [x, z, corner] of cols) {
    const y0 = floorY(x, z)
    bl(k, MARBLE, 0.52, 0.18, 0.52, x, y0, z)
    if (!mobile) bl(k, GOLD, 0.56, 0.045, 0.56, x, y0 + 0.18, z)
    cy(k, LACQUER, 0.208, 0.208, 5.05 - y0 - 0.18, seg, x, y0 + 0.18, z)
    const hoops = mobile ? [y0 + 0.6, 4.7] : [y0 + 0.6, (y0 + 5.05) / 2, 4.7]
    for (const hy of hoops) k.cyl(GOLD, 0.216, 0.216, 0.05 * K, seg, x, Y(hy), z, 0, 0, 0, true)
    if (corner && !mobile) {
      bx(k, VERMILION, 0.5, 0.15, 0.13, x - Math.sign(x) * 0.28, 5.0, z)
      bx(k, GOLD_HI, 0.14, 0.06, 0.15, x - Math.sign(x) * 0.5, 4.96, z)
    }
  }
  for (const s of [-1, 1]) {
    const x = s * 1.167, z = 3.93
    cy(k, LACQUER, 0.208, 0.208, 9.7 - 6.45, seg, x, 6.45, z)
    for (const hy of mobile ? [6.8, 9.4] : [6.8, 8.1, 9.4]) {
      k.cyl(GOLD, 0.216, 0.216, 0.05 * K, seg, x, Y(hy), z, 0, 0, 0, true)
    }
  }
}

/** 双梯裙板 + 金压条 + 云纹钉 + 4 盏梯级引灯（灯进夜灯桶）。 */
function buildStairs(k: Kit, lamp: Kit, mobile: boolean) {
  const s = STAIR
  const run = s.front - s.back
  for (const side of [-1, 1]) {
    const x = side * s.x
    const foot = floorY(x, s.back)
    const rise = s.high - foot
    const riseY = rise * K
    const ang = -Math.atan2(riseY, run)
    const len = Math.hypot(run, riseY)
    const zc = s.back + run / 2
    for (const face of mobile ? [-1] : [-1, 1]) {
      const xs = x + face * 0.59
      k.box(WALNUT, 0.05, 0.6 * K, len, xs, Y(foot + rise / 2) - 0.12 * K, zc, 0, ang)
      k.box(GOLD, 0.065, 0.05 * K, len, xs, Y(foot + rise / 2) + 0.17 * K, zc, 0, ang)
    }
    const studs = mobile ? 0 : 4
    for (let i = 0; i < studs; i++) {
      const u = (i + 1) / (studs + 1)
      const xs = x - side * 0.62
      bx(k, GOLD_HI, 0.05, 0.1, 0.1, xs, foot + rise * u, s.back + run * u)
    }
    for (const u of [0.3, 0.7]) {
      const xs = x - side * 0.62
      lamp.box(EMBER, 0.09, 0.06 * K, 0.09, xs, Y(foot + rise * u + 0.16), s.back + run * u)
    }
  }
}

/** 八角鎏金藻井（两层环下展半级吊檐 + 莲心 + 8 盏暖金灯珠），居中于 z=-1.55 与浑天云莲仪同轴相连。 */
function buildCaisson(k: Kit, lamp: Kit, mobile: boolean) {
  const cz = -1.85
  const rings: ReadonlyArray<readonly [number, number]> = mobile ? [[2.0, 5.85]] : [[2.05, 5.48], [1.42, 5.78]]
  for (const [r, ly] of rings) {
    const w = 2 * r * Math.tan(Math.PI / 8)
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 4
      bx(k, i % 2 ? CINNABAR : GOLD, w, 0.12, 0.14, Math.sin(a) * r, ly, cz + Math.cos(a) * r, a)
    }
  }
  if (!mobile) {
    k.cone(GOLD_HI, 0.5, 0.18 * K, 6, 0, Y(5.84), cz)
    ba(k, GOLD, 0.12, 0, 6.0, cz, 6, 3)
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 4 + Math.PI / 8
      lamp.ball(EMBER, 0.06, Math.sin(a) * 2.05, Y(5.42), cz + Math.cos(a) * 2.05, 4, 3)
    }
  }
}

/** 平座望柱莲头 + 双鹤香炉。 */
function buildTerrace(k: Kit, lamp: Kit, mobile: boolean) {
  for (const x of [-3.4, 0, 3.4]) {
    if (!mobile) ba(k, MARBLE, 0.11, x, 7.17, 3.94, 6, 3, 0.85)
    k.cone(GOLD_HI, 0.05, 0.1 * K, 4, x, Y(7.24), 3.94)
  }
  for (const s of [-1, 1]) {
    const x = s * 2.35, z = 3.74
    bl(k, MARBLE, 0.3, 0.1, 0.3, x, 6.45, z)
    cy(k, BRONZE, 0.1, 0.17, 0.16, 6, x, 6.55, z)
    if (!mobile) {
      ba(k, BRONZE, 0.09, x, 6.86, z, 6, 3, 0.85)
      bx(k, BRONZE, 0.035, 0.22, 0.035, x, 6.98, z - 0.02)
      ba(k, MARBLE, 0.05, x, 7.12, z - 0.03, 4, 3)
      k.cone(GOLD, 0.02, 0.08 * K, 4, x, Y(7.1), z - 0.06, 0, 1, 1)
    }
    lamp.ball(EMBER, 0.065, x, Y(6.66), z, 4, 3)
  }
}

/** 铜钟（顶点区间钟摆）：平座东侧偏内，摆锤底高 ly=7.75 高过人头，不挡中轴湖景，沿走线 X 向缓摆。返回摆动件。 */
function buildBell(b: Bucket, k: Kit, mobile: boolean): { start: number; end: number; pivot: [number, number, number] } {
  const x = 2.18, z = 3.66
  for (const s of [-1, 1]) bl(k, LACQUER, 0.09, 1.97, 0.09, x + s * 0.32, 6.45, z)
  bx(k, WALNUT, 0.95, 0.12, 0.14, x, 8.42, z)
  for (const s of [-1, 1]) {
    bx(k, GOLD, 0.1, 0.14, 0.16, x + s * 0.42, 8.42, z)
    if (!mobile) bx(k, VERMILION, 0.28, 0.07, 0.1, x + s * 0.24, 8.29, z)
  }
  // 撞木（静置）
  bx(k, WALNUT, 0.02, 0.5, 0.02, x + 0.42, 8.07, z + 0.1)
  bx(k, CINNABAR, 0.08, 0.16, 0.08, x + 0.42, 7.83, z + 0.1)
  const start = vertStart(b)
  bx(k, GOLD, 0.05, 0.12, 0.05, x, 8.3, z)
  cy(k, BRONZE, 0.21, 0.14, 0.5, 6, x, 7.75, z)
  cy(k, GOLD, 0.215, 0.215, 0.05, 6, x, 7.87, z)
  bx(k, GOLD, 0.43, 0.045, 0.43, x, 8.11, z)
  cy(k, GOLD_HI, 0.22, 0.22, 0.04, 6, x, 7.75, z)
  ba(k, INK, 0.05, x, 7.81, z, 4, 3)
  return { start, end: vertStart(b), pivot: [x, Y(8.36), z] }
}

/** 檐角宫灯 + 大门双巨灯 + 垂檐灯：灯体本身直进夜灯桶（夜里真发光），胡桃金盖 / 金托 / 金穗进精装桶。 */
function buildPalaceLanterns(k: Kit, lamp: Kit, mobile: boolean) {
  // 前 6 角 = 一、二层前四角 + 一层后两角：移动档优先保证正面双层对称满灯。
  const corners: ReadonlyArray<readonly [number, number, number]> = [
    [-6.05, 5.42, 6.05], [6.05, 5.42, 6.05], [-5.05, 9.96, 5.05], [5.05, 9.96, 5.05],
    [-6.05, 5.42, -6.05], [6.05, 5.42, -6.05],
    [-5.05, 9.96, -5.05], [5.05, 9.96, -5.05],
    [-4.2, 14.12, -3.6], [4.2, 14.12, -3.6], [-4.2, 14.12, 3.6], [4.2, 14.12, 3.6],
  ]
  const list = mobile ? corners.slice(0, 6) : corners
  for (const [x, top, z] of list) {
    bx(k, INK, 0.025, 0.3, 0.025, x, top - 0.15, z)
    if (!mobile) bx(k, WALNUT, 0.18, 0.05, 0.18, x, top - 0.31, z)
    lamp.ball(0xff8638, 0.28, x, Y(top - 0.62), z, 6, 4)
    bx(k, GOLD, 0.15, 0.05, 0.15, x, top - 0.92, z)
    if (!mobile) bx(k, GOLD_HI, 0.04, 0.16, 0.04, x, top - 1.05, z)
  }
  for (const s of [-1, 1]) {
    const x = s * 2.42, top = 5.2, z = 4.95
    bx(k, INK, 0.03, 0.34, 0.03, x, top - 0.17, z)
    if (!mobile) k.cone(GOLD, 0.24, 0.12 * K, 6, x, Y(top - 0.46), z)
    lamp.ball(0xff742c, 0.38, x, Y(top - 0.72), z, 6, 4)
    bx(k, GOLD, 0.19, 0.06, 0.19, x, top - 1.14, z)
    if (!mobile) bx(k, GOLD_HI, 0.05, 0.22, 0.05, x, top - 1.30, z)
  }
  // 桌面档 6 盏垂檐灯：一、二层正面与两侧飞檐中段，整阁错落暖红金灯海
  if (!mobile) {
    const drops: ReadonlyArray<readonly [number, number, number]> = [
      [-3.4, 5.42, 5.8], [3.4, 5.42, 5.8], [-5.8, 5.42, 0], [5.8, 5.42, 0],
      [-2.6, 9.96, 4.8], [2.6, 9.96, 4.8],
    ]
    for (const [x, top, z] of drops) {
      bx(k, INK, 0.02, 0.22, 0.02, x, top - 0.11, z)
      lamp.ball(0xff8638, 0.20, x, Y(top - 0.44), z, 6, 4)
      bx(k, GOLD, 0.1, 0.04, 0.1, x, top - 0.68, z)
    }
  }
}

/** 盛世千灯外立面：三层连续暖金飞檐洗墙灯带 + 平座栏杆灯带 + 照匾光框 + 暖黄花格窗片 + 台基石灯头（全进夜灯桶，0 额外 DC）。 */
function buildFacadeLights(k: Kit, lamp: Kit, mobile: boolean) {
  const strip = 0xffc864
  // 三层飞檐底缘完整连贯灯带（截面 0.14 × 0.12）：移动档保一、二层前后两面
  const tiers: ReadonlyArray<readonly [number, number, number]> = [
    [5.12, 5.86, 5.86], [9.76, 4.88, 4.88], [13.95, 4.2, 3.6],
  ]
  for (const [ly, hx, hz] of mobile ? tiers.slice(0, 2) : tiers) {
    for (const s of [-1, 1]) {
      lamp.box(strip, hx * 2, 0.12 * K, 0.14, 0, Y(ly), s * hz)
      if (!mobile) lamp.box(strip, 0.14, 0.12 * K, hz * 2, s * hx, Y(ly), 0)
    }
  }
  // 二层平座栏杆下缘暖金灯带
  lamp.box(strip, 6.9, 0.045 * K, 0.045, 0, Y(6.42), 3.98)
  if (!mobile) {
    // 一、二、三层正立面与侧立面温润透光暖黄花格窗片（贴真实窗位；正门「福满云天」牌匾已升为 DC2 自发光金字御匾！）
    const win = 0xffca72
    lamp.plane(win, 1.5, 1.5 * K, 2.83, Y(3.02), 4.5)
    for (const s of [-1, 1]) for (const z of [-1.8, 1.8]) {
      lamp.plane(win, 1.3, 1.5 * K, s * 4.42, Y(2.9), z, s * Math.PI / 2)
    }
    for (const x of [-1.65, 0, 1.65]) lamp.plane(win, 1.0, 1.3 * K, x, Y(8.0), 1.76)
    for (const x of [-1.2, 0, 1.2]) lamp.plane(win, 0.85, 1.35 * K, x, Y(12.4), 2.5)
  }
  // 入口汉白玉台阶与前庭参道 6 盏暖金石灯头：点亮夜景前景参道，告别草坡死黑
  const stonePos: ReadonlyArray<readonly [number, number]> = mobile
    ? [[2.5, 5.4], [4.4, 7.2]]
    : [[2.5, 5.4], [4.4, 7.2], [3.2, 10.6]]
  for (const [sx, z] of stonePos) for (const s of [-1, 1]) {
    const x = s * sx
    const y0 = floorY(x, z)
    bl(k, MARBLE, 0.26, 0.5, 0.26, x, y0, z)
    lamp.ball(0xffa850, 0.15, x, Y(y0 + 0.64), z, 4, 3)
    k.cone(WALNUT, 0.17, 0.1 * K, 6, x, Y(y0 + 0.78), z)
  }
}

/** 照壁胡桃双金线框 + 实心背殿朱漆翼墙封顶（全宽封至 x=±4.42 彻底堵住楼梯后漏天）+ 紧凑中轴供案。 */
function buildMuralFrame(k: Kit, lamp: Kit, mobile: boolean) {
  const z = -3.90, hw = 2.5
  const botLow = Math.min(floorY(-hw, -3.92), floorY(hw, -3.92)) - 0.16
  const botHigh = Math.max(floorY(-hw, -3.92), floorY(hw, -3.92)) + 0.04
  const topLy = 5.05
  const midLy = (botHigh + topLy) / 2, hh = (topLy - botHigh) / 2
  // 实心背殿翼墙与顶部额枋（延展至 x=±4.42、y=6.65，彻底封死左右楼梯后与高窗外景天空）
  for (const s of [-1, 1]) {
    const wyBot = floorY(s * 3.4, -4.08) - 0.22
    bx(k, LACQUER, 2.15, 6.65 - wyBot, 0.16, s * 3.48, (6.65 + wyBot) / 2, -4.08)
    if (!mobile) {
      bx(k, GOLD, 1.5, 0.05, 0.18, s * 3.38, 4.72, -4.04)
      bx(k, GOLD, 1.5, 0.05, 0.18, s * 3.38, 2.35, -4.04)
      // 背殿两侧对称宫廷壁灯（抬高至 ly=3.95 不与游客头顶重合）
      bx(k, WALNUT, 0.12, 0.16, 0.14, s * 3.18, 3.85, -3.96)
      lamp.ball(0xffa44c, 0.11, s * 3.18, Y(4.02), -3.92, 4, 3)
    }
  }
  bx(k, WALNUT, 8.85, 1.65, 0.18, 0, 5.84, -4.04)
  if (!mobile) bx(k, GOLD, 8.6, 0.06, 0.20, 0, 5.14, -3.98)
  bx(k, WALNUT, hw * 2 + 0.3, 0.14, 0.1, 0, topLy + 0.07, z)
  // 水平稳底裙座：顶面高于斜坡高端（botHigh）绝不被白砖斜切出三角碎片，底面深插 botLow 0 缝隙
  bx(k, WALNUT, hw * 2 + 0.34, botHigh - botLow + 0.08, 0.13, 0, (botHigh + botLow) / 2, z)
  for (const s of [-1, 1]) bx(k, WALNUT, 0.14, hh * 2 + 0.28, 0.1, s * (hw + 0.08), midLy, z)
  if (!mobile) {
    bx(k, GOLD, hw * 2 + 0.06, 0.045, 0.11, 0, topLy + 0.005, z)
    bx(k, GOLD, hw * 2 + 0.06, 0.045, 0.14, 0, botHigh + 0.04, z)
  }
  // 供案紧收 1.65 m 贴背墙中轴（正面止 -3.79），与最深动线留足 >1.45 m 净空，彻底杜绝 NPC 穿桌
  const az = -3.88, ay = floorY(0, az)
  bl(k, WALNUT, 1.65, 0.1, 0.18, 0, ay + 0.58, az)
  for (const s of [-1, 1]) bl(k, WALNUT, 0.13, 0.85, 0.18, s * 0.72, ay - 0.25, az)
  bx(k, CINNABAR, 1.4, 0.11, 0.17, 0, ay + 0.49, az)
  cy(k, BRONZE, 0.085, 0.11, 0.13, 6, 0, ay + 0.68, az)
  lamp.ball(EMBER, 0.055, 0, Y(ay + 0.84), az, 4, 3)
  if (!mobile) for (const s of [-1, 1]) {
    cy(k, GOLD, 0.028, 0.028, 0.17, 4, s * 0.52, ay + 0.68, az)
    lamp.ball(EMBER, 0.038, s * 0.52, Y(ay + 0.90), az, 4, 3)
  }
}

/** 签案（大理石腿 / 木案 / 纸卷 / 朱砂盒 / 签筒 / 龙印）。返回印与三笔檐痕区间。 */
function buildDesk(b: Bucket, k: Kit, mobile: boolean): { sealStart: number; markStart: number; markEnd: number } {
  for (const s of [-1, 1]) {
    k.box(MARBLE, 0.14, 0.74, 0.5, s * 0.45, 0.37, 0)
    if (!mobile) k.box(MARBLE, 0.2, 0.08, 0.56, s * 0.45, 0.04, 0)
  }
  k.box(WALNUT, 1.24, 0.1, 0.76, 0, 0.79, 0)
  k.box(PAPER, 0.92, 0.04, 0.61, -0.06, 0.865, 0.02)
  k.box(CINNABAR, 0.17, 0.13, 0.17, 0.45, 0.905, 0.22)
  if (!mobile) k.box(GOLD, 0.18, 0.02, 0.18, 0.45, 0.98, 0.22)
  k.cyl(LACQUER, 0.065, 0.075, 0.26, 6, -0.45, 0.84, -0.2)
  if (!mobile) k.cyl(GOLD, 0.078, 0.078, 0.03, 6, -0.45, 0.94, -0.2)
  const sealStart = vertStart(b)
  k.box(JADE, 0.11, 0.12, 0.11, 0.32, 0.955, -0.16)
  k.ball(GOLD_HI, 0.055, 0.32, 1.045, -0.16, 6, 3)
  k.box(GOLD, 0.12, 0.02, 0.12, 0.32, 0.9, -0.16)
  const markStart = vertStart(b)
  for (let i = 0; i < 3; i++) {
    k.box(PAPER, 0.59 - i * 0.12, 0.012, 0.045, -0.06, 0.887, 0.14 - i * 0.14)
    k.box(PAPER, 0.38 - i * 0.08, 0.012, 0.09, -0.06, 0.887, 0.2 - i * 0.14)
  }
  return { sealStart, markStart, markEnd: vertStart(b) }
}

/** 排队口半窗小亭（升级）+ 香鼎。 */
function buildScreen(k: Kit, lamp: Kit, mobile: boolean) {
  k.box(MARBLE, 2.0, 0.14, 0.7, 0.2, 0.07, 0)
  for (const s of [-1, 1]) k.box(LACQUER, 0.13, 2.1, 0.13, s * 0.62, 1.19, 0)
  k.box(WALNUT, 1.5, 0.12, 0.16, 0, 2.26, 0)
  for (const s of [-1, 1]) k.box(GOLD, 1.7, 0.06, 0.42, 0, 2.4, s * 0.16, 0, s * 0.42)
  k.box(GOLD_HI, 1.75, 0.08, 0.1, 0, 2.52, 0)
  if (!mobile) for (const s of [-1, 1]) k.ball(GOLD_HI, 0.05, s * 0.85, 2.44, 0, 4, 3)
  for (const y of [1.0, 2.0]) k.box(WALNUT, 1.24, 0.08, 0.09, 0, y, 0)
  for (const s of [-1, 1]) k.box(WALNUT, 0.07, 1.0, 0.09, s * 0.58, 1.5, 0)
  if (!mobile) {
    for (const s of [-1, 1]) for (const dy of [-1, 1]) {
      k.box(WALNUT, 0.05, 0.56, 0.07, s * 0.2, 1.5 + dy * 0.18, 0, 0, 0, s * dy * Math.PI / 4)
    }
    k.ball(JADE, 0.06, 0, 2.06, 0.08, 6, 4)
    k.box(GOLD_HI, 0.03, 0.14, 0.03, 0, 1.92, 0.08)
  }
  k.cyl(BRONZE, 0.11, 0.15, 0.2, 6, 0.82, 0.24, 0)
  if (!mobile) {
    for (let i = 0; i < 3; i++) {
      const a = i * Math.PI * 2 / 3
      k.box(BRONZE, 0.04, 0.12, 0.04, 0.82 + Math.sin(a) * 0.09, 0.18, Math.cos(a) * 0.09)
    }
    for (const s of [-1, 1]) k.box(BRONZE, 0.03, 0.08, 0.05, 0.82 + s * 0.13, 0.46, 0)
  }
  lamp.ball(EMBER, 0.06, 0.82, 0.42, 0, 4, 3)
}

/** 浑天云莲：发光金莲蕊核 + 八瓣莲 + 双正交鎏金大环（顶点区间自转）。居中 z=-1.85、ly=3.40，御道入殿与一幕采福直收屏幕正中上方黄金焦点！ */
function buildArmillary(b: Bucket, k: Kit, mobile: boolean): { ringAStart: number; ringAEnd: number; ringBStart: number; ringBEnd: number; center: [number, number, number] } {
  const cz = -1.85
  const ly = 3.40, cyy = Y(ly)
  const gold = lampKit(b)
  gold.ball(0xffd978, 0.25, 0, cyy, cz, mobile ? 6 : 8, mobile ? 3 : 4)
  if (!mobile) k.ball(JADE, 0.14, 0, cyy, cz, 6, 3)
  const petals = 8
  for (let i = 0; i < petals; i++) {
    const a = i * Math.PI * 2 / petals
    const px = Math.sin(a) * 0.34, pz = cz + Math.cos(a) * 0.34
    k.cone(i % 2 ? GOLD : VERMILION, 0.11, 0.16 * K, 4, px, cyy - 0.1 * K, pz, a, 1, 0.55)
  }
  // 细鎏金吊杆：中心顶部 ly=3.65 直连 z=-1.85 八角藻井顶 ly=6.00，消除悬空感
  cy(gold, GOLD_HI, 0.028, 0.028, 2.36, 6, 0, 3.65, cz)
  const seg = mobile ? 12 : 16, tube = mobile ? 3 : 4
  const ringAStart = vertStart(b)
  const torusA = new THREE.TorusGeometry(0.82, 0.052, tube, seg)
  gold.geo(0xffe082, torusA, 0, cyy, cz, 0, Math.PI / 2.6, 0, 1, true)
  const ringAEnd = vertStart(b)
  const ringBStart = ringAEnd
  const torusB = new THREE.TorusGeometry(0.66, 0.046, tube, seg)
  gold.geo(0xfff0b0, torusB, 0, cyy, cz, Math.PI / 2, 0, Math.PI / 3, 1, true)
  const ringBEnd = vertStart(b)
  return { ringAStart, ringAEnd, ringBStart, ringBEnd, center: [0, cyy, cz] }
}

// ── DC4 孔明天灯（InstancedMesh） ────────────────────────────────────────

interface LanternSim {
  ambient: boolean
  phase: number
  ox: number; oy: number; oz: number
  period: number
  active: boolean
  t: number; delay: number; life: number
  dir: number; turns: number; a0: number
  scale: number
  tone: [number, number, number]
  tier: number
}
// 环境天灯低/中/高三层错落升空梯度：阁周低中层（外立面两翼）+ 灵湖中远层（二楼平座朝湖天灯长河），
// 全部从前侧临湖两翼起飞（z ≥ 6.5），绝不从阁后横穿建筑；初始相位均匀分布，任何时刻疏密有致。
const AMBIENT_ORIGINS: ReadonlyArray<readonly [number, number, number]> = [
  [-9.2, 3.2, 6.5], [9.2, 3.2, 6.5], [-7.5, 6.4, 8.2], [7.5, 6.4, 8.2],
  [-5.2, 10.5, 9.8], [5.2, 10.5, 9.8],
  [-6.8, 5.8, 14.0], [6.8, 5.8, 14.0], [-3.6, 7.2, 18.0], [3.6, 7.2, 18.0],
  [-1.4, 8.6, 22.5], [1.4, 8.6, 22.5], [-5.5, 10.2, 27.0], [5.5, 10.2, 27.0],
]
const TIER_TONE: Record<LanternTierId, number> = { plain: 0xe8543f, gilded: 0xf7d683, dragon: 0xf2c14e }
const TIER_COUNT: Record<LanternTierId, number> = { plain: 3, gilded: 8, dragon: 20 }

function makeLanternGeo(mobile: boolean): THREE.LatheGeometry {
  const pts = mobile
    ? [new THREE.Vector2(0.20, 0), new THREE.Vector2(0.34, 0.36), new THREE.Vector2(0.08, 0.86)]
    : [new THREE.Vector2(0.20, 0), new THREE.Vector2(0.34, 0.34), new THREE.Vector2(0.24, 0.62), new THREE.Vector2(0.08, 0.86)]
  return new THREE.LatheGeometry(pts, mobile ? 6 : 8)
}

// ── DC5 体积光 / 流雾几何 ────────────────────────────────────────────────

function buildVolumetricGeo(mobile: boolean): THREE.BufferGeometry {
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], col: number[] = [], kind: number[] = [], phase: number[] = []
  const warm = linearRgb(0xffd9a0, 0.1), mist = linearRgb(0xf5ecd8)
  const n = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3()
  function quad(p0: number[], p1: number[], p2: number[], p3: number[], c: [number, number, number], kd: number, ph: number, u0 = 0, u1 = 1) {
    e1.set(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2])
    e2.set(p3[0] - p0[0], p3[1] - p0[1], p3[2] - p0[2])
    n.crossVectors(e1, e2).normalize()
    const pts = [p0, p1, p2, p0, p2, p3]
    const uvs = [[u0, 0], [u1, 0], [u1, 1], [u0, 0], [u1, 1], [u0, 1]]
    for (let i = 0; i < 6; i++) {
      pos.push(pts[i][0], pts[i][1], pts[i][2])
      nor.push(n.x, n.y, n.z)
      uv.push(uvs[i][0], uvs[i][1])
      col.push(c[0], c[1], c[2])
      kind.push(kd); phase.push(ph)
    }
  }
  // 丁达尔光柱：仅前厅大门左右 2 道极柔暖金微尘光雾（z 4.0 → 1.4），停在厅前部，不碰照壁不穿木梯
  const shafts: ReadonlyArray<readonly [number, number, number, number, number, number]> = [
    [-1.15, 3.3, 4.0, -1.0, 0.9, 1.4], [1.15, 3.3, 4.0, 1.0, 0.9, 1.4],
  ]
  shafts.forEach(([tx, ty, tz, bx0, by, bz], i) => {
    const w0 = 0.22, w1 = 0.7, ph = i * 0.27
    const top = Y(ty), bot = Y(by)
    quad([tx - w0, top, tz], [tx + w0, top, tz], [bx0 + w1, bot, bz], [bx0 - w1, bot, bz], warm, 0, ph)
    quad([tx, top, tz - w0], [tx, top, tz + w0], [bx0, bot, bz + w1], [bx0, bot, bz - w1], warm, 0, ph + 0.4)
  })
  // 二、三层飞檐柔薄云海流纱环（连续 u0→u1 无缝周期，避开一层「福满云天」牌匾绝不洗白）
  const rings: ReadonlyArray<readonly [number, number, number]> = mobile
    ? [[6.0, 9.5, 1.6]]
    : [[6.2, 9.5, 1.65], [5.2, 13.5, 1.45]]
  rings.forEach(([r, ly, h], ri) => {
    const seg = mobile ? 16 : 20, y0 = Y(ly) - h * K / 2, y1 = Y(ly) + h * K / 2
    for (let i = 0; i < seg; i++) {
      const u0 = i / seg, u1 = (i + 1) / seg
      const a0 = u0 * Math.PI * 2, a1 = u1 * Math.PI * 2
      quad(
        [Math.sin(a0) * r, y0, Math.cos(a0) * r], [Math.sin(a1) * r, y0, Math.cos(a1) * r],
        [Math.sin(a1) * r, y1, Math.cos(a1) * r], [Math.sin(a0) * r, y1, Math.cos(a0) * r],
        mist, 1, ri * 0.5 + 0.13, u0, u1,
      )
    }
  })
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
  g.setAttribute('aKind', new THREE.Float32BufferAttribute(kind, 1))
  g.setAttribute('aPhase', new THREE.Float32BufferAttribute(phase, 1))
  g.computeBoundingSphere()
  return g
}

// ── 主工厂 ───────────────────────────────────────────────────────────────

export function createFumanScene(ctx: ModCtx, spots: FumanSpots): FumanScene {
  const mobile = ctx.tier === 'mobile'
  const group = new THREE.Group()
  group.name = 'fuman-scene'
  const hallRoot = new THREE.Group()
  hallRoot.position.set(site.x, floor, site.z)
  hallRoot.rotation.y = HALL_YAW
  group.add(hallRoot)

  // ── DC1 合批精装 ──
  const archBucket = new Bucket({ bulbSeg: mobile ? [4, 3] as const : undefined })
  const lampBucket = new Bucket({ bulbSeg: [4, 2] })
  const root = new Kit(archBucket, T(0, 0, 0, 0))
  const lampRoot = lampKit(lampBucket)
  buildWainscot(root, lampRoot, mobile)
  buildColumns(root, mobile)
  buildStairs(root, lampRoot, mobile)
  buildCaisson(root, lampRoot, mobile)
  buildTerrace(root, lampRoot, mobile)
  const bell = buildBell(archBucket, root, mobile)
  buildPalaceLanterns(root, lampRoot, mobile)
  buildFacadeLights(root, lampRoot, mobile)
  buildMuralFrame(root, lampRoot, mobile)
  const armillary = buildArmillary(archBucket, root, mobile)

  const deskL = spots.desk ? toLocal(spots.desk) : null
  const screenL = spots.screen ? toLocal(spots.screen) : null
  let deskRanges: { sealStart: number; markStart: number; markEnd: number } | null = null
  if (deskL) deskRanges = buildDesk(archBucket, root.at(deskL.x, deskL.y, deskL.z, deskL.yaw), mobile)
  if (screenL) buildScreen(root.at(screenL.x, screenL.y, screenL.z, screenL.yaw), lampRoot.at(screenL.x, screenL.y, screenL.z, screenL.yaw), mobile)
  if (mobile) archBucket.parts.push(...lampBucket.parts)

  const archGeo = archBucket.build()!
  const archMesh = new THREE.Mesh(archGeo, ctx.toon.slot('cutout', archGeo))
  archMesh.name = 'fuman-arch'
  lightLamps(ctx.toon, archMesh, 'cutout')
  hallRoot.add(archMesh)

  const archPos = archGeo.getAttribute('position') as THREE.BufferAttribute
  const archNor = archGeo.getAttribute('normal') as THREE.BufferAttribute
  const archCol = archGeo.getAttribute('color') as THREE.BufferAttribute
  archPos.setUsage(THREE.DynamicDrawUsage)
  archNor.setUsage(THREE.DynamicDrawUsage)
  archCol.setUsage(THREE.DynamicDrawUsage)
  const bellPart = captureRange(archGeo, bell.start, bell.end)
  bellPart.px = bell.pivot[0]; bellPart.py = bell.pivot[1]; bellPart.pz = bell.pivot[2]
  bellPart.ax = 0; bellPart.ay = 0; bellPart.az = 1
  const ringA = captureRange(archGeo, armillary.ringAStart, armillary.ringAEnd)
  ringA.px = armillary.center[0]; ringA.py = armillary.center[1]; ringA.pz = armillary.center[2]
  ringA.ax = 0; ringA.ay = 1; ringA.az = 0.35
  const ringB = captureRange(archGeo, armillary.ringBStart, armillary.ringBEnd)
  ringB.px = armillary.center[0]; ringB.py = armillary.center[1]; ringB.pz = armillary.center[2]
  ringB.ax = 1; ringB.ay = 0.3; ringB.az = 0
  const sealPart = deskRanges ? captureRange(archGeo, deskRanges.sealStart, deskRanges.markStart) : null
  const markBase = deskRanges ? (() => {
    const o = deskRanges.markStart * 3
    return [archCol.array[o], archCol.array[o + 1], archCol.array[o + 2]] as const
  })() : null
  let markTarget = linearRgb(STAMP_INK[0])
  let markK = -1

  // ── DC1b 夜灯（桌面单独 night 槽；移动已并入） ──
  let lampGeo: THREE.BufferGeometry | null = null
  if (!mobile) {
    lampGeo = lampBucket.build()
    if (lampGeo) {
      const lamps = new THREE.Mesh(lampGeo, ctx.toon.slot('night', lampGeo))
      lamps.name = 'fuman-lamps'
      hallRoot.add(lamps)
    }
  }

  // ── DC2 照壁 + 正门自发光「福满云天」鎏金御匾（合批 4△ 1 DC，日夜与双端皆清晰发光！）──
  const muralMat = createMuralMaterial()
  const muralBot = Math.max(floorY(-2.5, -3.92), floorY(2.5, -3.92)) + 0.02, muralTop = 5.05
  const mbY = Y(muralBot), mtY = Y(muralTop)
  const py0 = Y(4.65 - 0.50), py1 = Y(4.65 + 0.50), pz = 4.865, phw = 1.88
  const mPos = new Float32Array([
    // 照壁 quad (z=-3.92, uv.y ∈ [0.205, 0.995])
    -2.5, mbY, -3.92, 2.5, mbY, -3.92, 2.5, mtY, -3.92,
    -2.5, mbY, -3.92, 2.5, mtY, -3.92, -2.5, mtY, -3.92,
    // 正门「福满云天」自发光金字御匾 quad (z=4.865, uv.y ∈ [0.005, 0.195])
    -phw, py0, pz, phw, py0, pz, phw, py1, pz,
    -phw, py0, pz, phw, py1, pz, -phw, py1, pz,
  ])
  const mNor = new Float32Array([
    0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1,
    0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1,
  ])
  const mUv = new Float32Array([
    0, 0.205, 1, 0.205, 1, 0.995, 0, 0.205, 1, 0.995, 0, 0.995,
    0, 0.005, 1, 0.005, 1, 0.195, 0, 0.005, 1, 0.195, 0, 0.195,
  ])
  const muralGeo = new THREE.BufferGeometry()
  muralGeo.setAttribute('position', new THREE.BufferAttribute(mPos, 3))
  muralGeo.setAttribute('normal', new THREE.BufferAttribute(mNor, 3))
  muralGeo.setAttribute('uv', new THREE.BufferAttribute(mUv, 2))
  muralGeo.computeBoundingSphere()
  const mural = new THREE.Mesh(muralGeo, muralMat)
  mural.name = 'fuman-mural'
  hallRoot.add(mural)

  // ── DC3 地毯 ──
  const carpetMat = createCarpetMaterial()
  const seg = mobile ? 6 : 8
  const carpetGeo = new THREE.PlaneGeometry(8.4, 8.65, seg, seg)
  carpetGeo.rotateX(-Math.PI / 2)
  carpetGeo.translate(0, 0, 0.12)
  const cp = carpetGeo.getAttribute('position') as THREE.BufferAttribute
  for (let i = 0; i < cp.count; i++) {
    cp.setY(i, floorY(cp.getX(i), cp.getZ(i)) * K + 0.032)
  }
  carpetGeo.computeVertexNormals()
  const carpet = new THREE.Mesh(carpetGeo, carpetMat)
  carpet.name = 'fuman-carpet'
  carpet.receiveShadow = false
  hallRoot.add(carpet)

  // ── DC4 天灯 ──
  const lanternMat = createLanternMaterial()
  lanternMat.side = THREE.DoubleSide
  const ambientN = mobile ? 8 : 14
  const slotN = mobile ? 16 : 38
  const lanternN = ambientN + slotN
  const lanternGeo = makeLanternGeo(mobile)
  const lanterns = new THREE.InstancedMesh(lanternGeo, lanternMat, lanternN)
  lanterns.name = 'fuman-lanterns'
  lanterns.frustumCulled = false
  lanterns.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  const aTone = new THREE.InstancedBufferAttribute(new Float32Array(lanternN * 3), 3)
  const aGlow = new THREE.InstancedBufferAttribute(new Float32Array(lanternN * 3), 3)
  lanternGeo.setAttribute('aTone', aTone)
  lanternGeo.setAttribute('aGlow', aGlow)
  const sims: LanternSim[] = []
  for (let i = 0; i < lanternN; i++) {
    const ambient = i < ambientN
    const o = AMBIENT_ORIGINS[i % AMBIENT_ORIGINS.length]
    const tone = linearRgb(ambient ? 0xf2b04e : TIER_TONE.plain)
    sims.push({
      ambient, phase: ambient ? (i + 0.35) / ambientN : rng(), ox: o[0], oy: Y(o[1]), oz: o[2],
      period: 24 + (i % 5) * 4, active: false, t: 0, delay: 0, life: 13,
      dir: 1, turns: 1.2, a0: rng() * Math.PI * 2, scale: 1.25 + rng() * 0.7,
      tone, tier: 0,
    })
    aTone.setXYZ(i, tone[0], tone[1], tone[2])
    aGlow.setXYZ(i, sims[i].phase, 0, 0)
  }
  hallRoot.add(lanterns)
  const _lm = new THREE.Matrix4(), _lq = new THREE.Quaternion(), _le = new THREE.Euler(), _ls = new THREE.Vector3(), _lp = new THREE.Vector3()

  // ── DC5 / DC6 体积光与粒子（桌面） ──
  let volGeo: THREE.BufferGeometry | null = null
  let volMat: THREE.ShaderMaterial | null = null
  let partGeo: THREE.BufferGeometry | null = null
  let partMat: THREE.ShaderMaterial | null = null
  const PN = 240, DUST = 90, SPARK = 30
  let pPos: THREE.BufferAttribute | null = null
  let pSize: THREE.BufferAttribute | null = null
  let pKind: THREE.BufferAttribute | null = null
  const pVel = new Float32Array(PN * 3)
  const pLife = new Float32Array(PN)
  const pMax = new Float32Array(PN)
  const sparkOrigin = screenL
    ? [screenL.x + Math.cos(screenL.yaw) * 0.82, screenL.y + 0.5, screenL.z - Math.sin(screenL.yaw) * 0.82]
    : [2.35, Y(6.7), 3.74]
  if (!mobile) {
    volMat = createVolumetricMaterial()
    volGeo = buildVolumetricGeo(false)
    const vol = new THREE.Mesh(volGeo, volMat)
    vol.name = 'fuman-volumetric'
    vol.frustumCulled = false
    vol.renderOrder = 5
    hallRoot.add(vol)

    partMat = createParticleMaterial()
    partGeo = new THREE.BufferGeometry()
    const pp = new Float32Array(PN * 3), pc = new Float32Array(PN * 3)
    const ps = new Float32Array(PN), ph = new Float32Array(PN), pk = new Float32Array(PN)
    const gold = linearRgb(0xffd688), ember = linearRgb(0xff9a4d)
    for (let i = 0; i < PN; i++) {
      ph[i] = rng()
      if (i < DUST) {
        pp[i * 3] = (rng() * 2 - 1) * 3.6
        pp[i * 3 + 1] = Y(0.8 + rng() * 4.6)
        pp[i * 3 + 2] = (rng() * 2 - 1) * 3.6
        pc.set(gold, i * 3); ps[i] = 0.3 + rng() * 0.3; pk[i] = 0
      } else if (i < DUST + SPARK) {
        pp[i * 3] = sparkOrigin[0] + (rng() - 0.5) * 0.16
        pp[i * 3 + 1] = sparkOrigin[1] + rng() * 1.8
        pp[i * 3 + 2] = sparkOrigin[2] + (rng() - 0.5) * 0.16
        pc.set(ember, i * 3); ps[i] = 0.22 + rng() * 0.2; pk[i] = 0
        pVel[i * 3 + 1] = 0.3 + rng() * 0.25
      } else {
        pp[i * 3 + 1] = -50
        pc.set(gold, i * 3); ps[i] = 0; pk[i] = 2
      }
    }
    pPos = new THREE.BufferAttribute(pp, 3); pPos.setUsage(THREE.DynamicDrawUsage)
    pSize = new THREE.BufferAttribute(ps, 1); pSize.setUsage(THREE.DynamicDrawUsage)
    pKind = new THREE.BufferAttribute(pk, 1); pKind.setUsage(THREE.DynamicDrawUsage)
    partGeo.setAttribute('position', pPos)
    partGeo.setAttribute('color', new THREE.BufferAttribute(pc, 3))
    partGeo.setAttribute('aSize', pSize)
    partGeo.setAttribute('aPhase', new THREE.BufferAttribute(ph, 1))
    partGeo.setAttribute('aKind', pKind)
    partGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, Y(4), 0), 60)
    const points = new THREE.Points(partGeo, partMat)
    points.name = 'fuman-particles'
    points.frustumCulled = false
    points.renderOrder = 7
    points.onBeforeRender = (renderer, _scene, camera) => {
      const cam = camera as THREE.PerspectiveCamera
      if (cam.isPerspectiveCamera && partMat) {
        partMat.uniforms.uScale.value = glowScale(renderer as THREE.WebGLRenderer, cam)
      }
    }
    hallRoot.add(points)
  }

  // ── 碰撞占地（签案 / 半窗亭） ──
  const own: MldObstacle[] = []
  if (spots.desk) own.push({ kind: 'box', x: spots.desk.x, z: spots.desk.z, rot: spots.desk.yaw, hw: 0.69, hd: 0.38, label: 'mantuoluo.fuman-scene-desk' })
  if (spots.screen) own.push({ kind: 'box', x: spots.screen.x, z: spots.screen.z, rot: spots.screen.yaw, hw: 1.05, hd: 0.42, label: 'mantuoluo.fuman-scene-screen' })
  ctx.extra.push(...own)

  // ── 演出状态 ──
  let bellTau = 99, bellAmp = 0
  let stampTau = 99
  let markHold = 0
  let festivalT = 0, festivalWave = 0
  let boost = 0
  let slotCursor = 0
  let burstCursor = 0
  const shaderMats: THREE.Material[] = [muralMat, carpetMat, lanternMat]
  if (volMat) shaderMats.push(volMat)
  if (partMat) shaderMats.push(partMat)

  function setTone(i: number, hex: number, tier: number) {
    const c = linearRgb(hex)
    sims[i].tone = c
    sims[i].tier = tier
    aTone.setXYZ(i, c[0], c[1], c[2])
    aTone.needsUpdate = true
  }
  function launch(tier: LanternTierId, instant = false) {
    const dragon = tier === 'dragon'
    const want = Math.min(TIER_COUNT[tier], slotN)
    const base = slotCursor
    let placed = 0
    // 只取空闲槽位：绝不抢占还在空中的灯；空闲不足则少发本波。
    for (let k = 0; k < slotN && placed < want; k++) {
      const i = ambientN + ((base + k) % slotN)
      const s = sims[i]
      if (s.active) continue
      const j = placed++
      s.active = true; s.t = 0
      s.delay = j * (dragon ? 0.16 : 0.22)
      // 盛典即刻绽放：前几盏压缩延迟并预推进，触发后 1 秒内满湖金灯成片
      if (instant && j < 6) { s.delay = j * 0.016; s.t = 0.5 }
      s.life = 12 + rng() * 3
      s.dir = dragon ? (j % 2 ? 1 : -1) : 1
      s.turns = dragon ? 2.2 : tier === 'gilded' ? 1.5 : 0.7
      s.a0 = j * Math.PI * 2 / want + rng() * 0.4
      s.scale = 0.86 + rng() * 0.42
      // 从阁楼左右两翼及远湖纵深错落腾起：让出正中宝顶与牌匾，绝不扎堆糊白成一团
      const side = j % 2 ? 1 : -1
      const wing = dragon ? side * (4.2 + (j % 5) * 1.85) : side * (3.2 + (j % 3) * 1.8)
      s.ox = wing + (rng() - 0.5) * 1.4
      s.oy = Y(4.6 + (j % 5) * 1.45 + rng() * 0.8)
      s.oz = 9.8 + (j % 4) * 3.8 + rng() * 1.8
      // 传说双螺旋：金龙 + 玉鹤相间
      const jade = dragon && j % 4 === 3
      setTone(i, jade ? 0x7fd4b8 : TIER_TONE[tier], jade ? 1 : dragon ? 3 : tier === 'gilded' ? 2 : 0)
      slotCursor = (base + k + 1) % slotN
    }
  }
  function spawnBurst(cx: number, cy: number, cz: number, n: number, kind: 1 | 2, hex: number, speed: number) {
    if (!pPos || !pSize || !pKind || !partGeo) return
    const c = linearRgb(hex)
    const colAttr = partGeo.getAttribute('color') as THREE.BufferAttribute
    for (let j = 0; j < n; j++) {
      const i = DUST + SPARK + (burstCursor++ % (PN - DUST - SPARK))
      const a = rng() * Math.PI * 2, r = rng()
      pPos.setXYZ(i, cx, cy, cz)
      pVel[i * 3] = Math.cos(a) * r * speed
      pVel[i * 3 + 1] = (0.4 + rng() * 0.8) * speed
      pVel[i * 3 + 2] = Math.sin(a) * r * speed
      pLife[i] = pMax[i] = 1.1 + rng() * 1.2
      pKind.setX(i, kind)
      pSize.setX(i, kind === 1 ? 0.6 + rng() * 0.4 : 0.8 + rng() * 0.6)
      colAttr.setXYZ(i, c[0], c[1], c[2])
    }
    pPos.needsUpdate = true; pSize.needsUpdate = true; pKind.needsUpdate = true
    colAttr.needsUpdate = true
  }

  function stepLanterns(dt: number, t: number, wind: number) {
    for (let i = 0; i < lanternN; i++) {
      const s = sims[i]
      let x = s.ox, y = s.oy, z = s.oz, glow = 0, sc = s.scale
      if (s.ambient) {
        const u = ((t + s.phase * s.period) % s.period) / s.period
        // 缓慢飘升 + 温柔飘向灵湖深处：整段周期都落在相机黄金视野中
        y = s.oy + u * 11.5
        z = s.oz + u * 18
        x = s.ox + Math.sin(u * 4.5 + s.phase * 6.28) * 1.1 + wind * u * 5
        glow = smooth(u / 0.07) * (1 - smooth((u - 0.82) / 0.18))
        sc = s.scale * (0.9 + 0.25 * u)
      } else if (s.active) {
        s.t += dt
        const u = (s.t - s.delay) / s.life
        if (u >= 1) { s.active = false }
        else if (u > 0) {
          // 先水平优雅飘向灵湖中心并缓升：起步柔和，铺开 24 米纵深金色双螺旋天灯长河
          y = s.oy + (u * 0.65 + u * u * 0.35) * 12.5
          const ang = s.a0 + s.dir * u * s.turns * Math.PI * 2
          const rad = 0.6 + smooth(u / 0.35) * 3.8
          x = s.ox + Math.cos(ang) * rad + wind * u * 6
          z = s.oz + Math.sin(ang) * rad + u * 24
          glow = smooth(u / 0.06) * (1 - smooth((u - 0.86) / 0.14))
        }
      }
      aGlow.setXYZ(i, s.phase, glow, s.tier)
      _le.set(0, 0, Math.sin(t * 0.5 + s.phase * 9) * 0.06)
      _lq.setFromEuler(_le)
      _lp.set(x, y, z)
      _ls.setScalar(glow > 0.001 ? sc : 0.0001)
      _lm.compose(_lp, _lq, _ls)
      lanterns.setMatrixAt(i, _lm)
    }
    aGlow.needsUpdate = true
    lanterns.instanceMatrix.needsUpdate = true
  }

  function stepParticles(dt: number) {
    if (!pPos || !pSize) return
    for (let i = DUST; i < DUST + SPARK; i++) {
      let y = pPos.getY(i) + pVel[i * 3 + 1] * dt
      if (y > sparkOrigin[1] + 1.9) {
        y = sparkOrigin[1]
        pPos.setX(i, sparkOrigin[0] + (rng() - 0.5) * 0.16)
        pPos.setZ(i, sparkOrigin[2] + (rng() - 0.5) * 0.16)
      }
      pPos.setY(i, y)
    }
    for (let i = DUST + SPARK; i < PN; i++) {
      if (pLife[i] <= 0) continue
      pLife[i] -= dt
      if (pLife[i] <= 0) { pSize.setX(i, 0); pPos.setY(i, -50); continue }
      const drag = 1 - 1.6 * dt
      pVel[i * 3] *= drag; pVel[i * 3 + 2] *= drag
      pVel[i * 3 + 1] -= (pKind!.getX(i) < 1.5 ? 0.9 : 0.35) * dt
      pPos.setXYZ(i,
        pPos.getX(i) + pVel[i * 3] * dt,
        pPos.getY(i) + pVel[i * 3 + 1] * dt,
        pPos.getZ(i) + pVel[i * 3 + 2] * dt)
      pSize.setX(i, (pKind!.getX(i) < 1.5 ? 0.8 : 1.1) * smooth(pLife[i] / pMax[i]))
    }
    pPos.needsUpdate = true; pSize.needsUpdate = true
  }

  function paintMarks(k: number) {
    if (!deskRanges || !markBase) return
    if (Math.abs(k - markK) < 0.01) return
    markK = k
    for (let i = deskRanges.markStart; i < deskRanges.markEnd; i++) {
      archCol.setXYZ(i,
        markBase[0] + (markTarget[0] - markBase[0]) * k,
        markBase[1] + (markTarget[1] - markBase[1]) * k,
        markBase[2] + (markTarget[2] - markBase[2]) * k)
    }
    archCol.addUpdateRange(deskRanges.markStart * 3, (deskRanges.markEnd - deskRanges.markStart) * 3)
    archCol.needsUpdate = true
  }

  const scene: FumanScene = {
    group,
    budget: { dc: 0, triangles: 0 },
    step(dt, t, state) {
      group.visible = state.visible
      if (!state.visible) return
      const d = Math.max(0, Math.min(0.1, dt))
      boost = Math.max(0, boost - d * 0.5)
      if (festivalT > 0) {
        festivalT -= d
        festivalWave -= d
        if (festivalWave <= 0 && festivalT > 2) {
          festivalWave = 2.2
          launch(slotCursor % 2 ? 'gilded' : 'dragon')
          spawnBurst(0, Y(7.2), 6.0, 14, 2, 0xf7d683, 1.6)
        }
      }
      const fest = Math.max(state.festival, festivalT > 0 ? smooth(festivalT / 2) * smooth((FESTIVAL_DURATION_S - festivalT) / 1.5) : 0)
      updateFumanShaders(shaderMats, {
        time: t, night: state.night,
        resonance: Math.min(1, state.resonance + boost * 0.4), festival: fest,
      })
      // 浑天双环：共鸣 / 节拍加速
      ringA.angle += d * 0.5 * (1 + 1.6 * state.resonance + 2.2 * boost)
      ringB.angle -= d * 0.36 * (1 + 1.3 * state.resonance + 1.8 * boost)
      applySpin(archPos, archNor, ringA, ringA.angle)
      applySpin(archPos, archNor, ringB, ringB.angle)
      // 铜钟阻尼摆
      if (bellTau < 4) {
        bellTau += d
        applySpin(archPos, archNor, bellPart, bellAmp * Math.exp(-1.6 * bellTau) * Math.sin(7.5 * bellTau))
      }
      // 龙印起落 + 檐痕显色
      if (stampTau < 0.8 && sealPart && deskL) {
        stampTau += d
        const u = stampTau
        let dx = 0, dy = 0, dz = 0
        const lx = -0.06 - 0.32, lz = 0.05 + 0.16
        const dc = Math.cos(deskL.yaw), ds = Math.sin(deskL.yaw)
        const hx = lx * dc + lz * ds, hz = -lx * ds + lz * dc
        if (u < 0.18) { const w = smooth(u / 0.18); dx = hx * w; dz = hz * w; dy = 0.12 * w }
        else if (u < 0.3) { const w = smooth((u - 0.18) / 0.12); dx = hx; dz = hz; dy = 0.12 - 0.128 * w }
        else if (u < 0.42) { dx = hx; dz = hz; dy = -0.008 }
        else { const w = smooth((u - 0.42) / 0.36); dx = hx * (1 - w); dz = hz * (1 - w); dy = -0.008 + 0.008 * w }
        applyShift(archPos, sealPart, dx, dy, dz)
      }
      paintMarks(state.sealGlow)
      stepLanterns(d, t, state.windBias)
      stepParticles(d)
    },
    pulseBeat(combo) {
      boost = Math.min(1, boost + 0.35 + Math.min(8, combo) * 0.05)
      spawnBurst(0, Y(3.72), -1.55, 8 + Math.min(12, combo * 2), 2, 0xf7d683, 1.2)
    },
    strikeBell(tier, _windBias) {
      bellTau = 0
      bellAmp = tier === 'dragon' ? 0.16 : tier === 'gilded' ? 0.12 : 0.09
      launch(tier)
      spawnBurst(2.18, Y(8.0), 3.66, tier === 'dragon' ? 26 : tier === 'gilded' ? 16 : 10, 2, TIER_TONE[tier], 1.8)
    },
    stampSeal(rarity) {
      stampTau = 0
      markTarget = linearRgb(STAMP_INK[rarity])
      markHold = 6
      paintMarks(1)
      if (deskL) spawnBurst(deskL.x, deskL.y + 1.0, deskL.z, 6 + rarity * 5, 1, STAMP_INK[rarity], 0.8)
    },
    triggerFestivalBurst() {
      festivalT = FESTIVAL_DURATION_S
      festivalWave = 2.2
      launch('dragon', true)
      spawnBurst(0, Y(7.2), 6.0, 30, 2, 0xf2c14e, 2.2)
      spawnBurst(0, Y(3.72), -1.55, 20, 1, 0xf7d683, 1.4)
    },
    reset() {
      bellTau = 99; stampTau = 99; markHold = 0; festivalT = 0; boost = 0; markK = -1
      markTarget = linearRgb(STAMP_INK[0])
      applySpin(archPos, archNor, bellPart, 0)
      ringA.angle = 0; ringB.angle = 0
      applySpin(archPos, archNor, ringA, 0); applySpin(archPos, archNor, ringB, 0)
      if (sealPart) applyShift(archPos, sealPart, 0, 0, 0)
      paintMarks(0)
      for (let i = ambientN; i < lanternN; i++) sims[i].active = false
      if (pPos && pSize) {
        for (let i = DUST + SPARK; i < PN; i++) { pLife[i] = 0; pSize.setX(i, 0); pPos.setY(i, -50) }
        pPos.needsUpdate = true; pSize.needsUpdate = true
      }
    },
    dispose() {
      for (const o of own) {
        const i = ctx.extra.indexOf(o)
        if (i >= 0) ctx.extra.splice(i, 1)
      }
      for (const m of shaderMats) disposeShaderMaterial(m)
      archGeo.dispose()
      lampGeo?.dispose()
      muralGeo.dispose()
      carpetGeo.dispose()
      lanternGeo.dispose()
      lanterns.dispose()
      volGeo?.dispose()
      partGeo?.dispose()
      group.clear()
      group.removeFromParent()
    },
  }
  const budget = scene.budget as { dc: number; triangles: number }
  let dc = 0
  group.traverse(o => { if ((o as THREE.Mesh).isMesh || (o as THREE.Points).isPoints) dc++ })
  budget.dc = dc
  budget.triangles = triangleCount(group)
  return scene
}