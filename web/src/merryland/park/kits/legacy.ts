/**
 * R2b 过渡画笔（自原 prototype-zones.ts / entrance.ts 原样搬出，函数体零改动）：落位 / 朝向 / 招牌 / 窗 / 屋顶 / 岩块 / 城墙。
 * 各片区 lands/<区>/legacy.ts 共用；R3 起逐步由 kits/<family>.ts 立面语法取代。
 */
import * as THREE from 'three'
import { localToWorld, type MldSite, type MldXZ } from '../../contract.ts'
import { isWater } from '../../collision.ts'
import type { Kit } from '../../kit.ts'
import { ATLAS_RECT, atlasGeo, type AtlasKey } from '../atlas.ts'
import { contactShadow, type ParkBuild, type SolidGroup } from '../build.ts'
import { roadDistance } from '../landscape.ts'
import { groundHeight, groundMinUnder } from '../terrain.ts'
import { WINDOW_GLASS } from '../style/night.ts'

// 片区只允许引 core/types · style/* · kits/* · L0 数据（ARCHITECTURE D1）：旧 ParkBuild 管线的入口统一从这里转出。
export { ATLAS_RECT, atlasGeo, atlasRemap, type AtlasKey } from '../atlas.ts'
export { contactShadow, type ParkBuild, type SolidGroup } from '../build.ts'
export { roadDistance } from '../landscape.ts'
export { isWater } from '../../collision.ts'
export type { Kit } from '../../kit.ts'
export { createBus, type BusModel } from '../../bus.ts'

export const WARM = 0xffd08a
export const WIN = 0xffe2a8
export const WHITE = 0xf4f1ea
export const MARBLE = 0xeeeae2
export const DARK = 0x1c1c1c
export const VERMILION = 0xb3231e
export const JADE = 0x2f8a56
export const GOLD = 0xd9a53f

export type XZ = readonly [number, number]

// ── 通用：落位 / 朝向 / 招牌 / 窗 ───────────────────────────────────────

export interface Place {
  readonly b: ParkBuild
  readonly k: Kit
  readonly neon: Kit
  readonly sign: Kit
  readonly cloth: Kit
  readonly chase: Kit
  readonly x: number
  readonly y: number
  readonly z: number
  readonly ry: number
  /**
   * R1b-6 L2 地标竖向夸张系数（SCALE-PLAN §2 k，缺省 1）：实体 / 霓虹 / 布料 / 跑马灯整体竖向 × ky（平面不变 → 碰撞体不变）；
   * 招牌字与光晕只按 ky 抬高位置、本身不拉伸（原文招牌不变形）。
   */
  readonly ky?: number
}

export function place(b: ParkBuild, g: SolidGroup, x: number, z: number, ry = 0, y = groundHeight(x, z), ky = 1): Place {
  const t: [number, number, number, number] = [x, y, z, ry]
  const p = { b, k: b.solid[g].at(...t), neon: b.neon.at(...t), sign: b.sign.at(...t), cloth: b.cloth.at(...t), chase: b.chase.at(...t), x, y, z, ry, ky }
  if (ky !== 1) {
    const s = new THREE.Matrix4().makeScale(1, ky, 1)
    for (const kit of [p.k, p.neon, p.cloth, p.chase]) kit.m.multiply(s)
  }
  return p
}

/**
 * 顺坡落点（栏杆 / 长椅 / 篱笆这类细长件）：取占地 (±hw, ±hd) 四向地面拟合局部坡面，
 * 用剪切（y += a·x + c·z）让整件贴坡——竖杆仍竖直，只随坡面上下错位，端头不悬空、不戳地；
 * 坡度限 ±maxSlope（maxSlope = 0 只下探不剪切），剪切面之上的残差靠锚点下探埋住。
 */
export function placeOnSlope(b: ParkBuild, g: SolidGroup, x: number, z: number, ry: number, hw: number, hd: number, maxSlope = 0.3, maxSink = 0.35): Place {
  const c = Math.cos(ry)
  const s = Math.sin(ry)
  const at = (u: number, v: number) => groundHeight(x + u * c + v * s, z - u * s + v * c)
  const y0 = groundHeight(x, z)
  const lim = (v: number) => Math.max(-maxSlope, Math.min(maxSlope, v))
  const a = hw > 0 ? lim((at(hw, 0) - at(-hw, 0)) / (2 * hw)) : 0
  const cz = hd > 0 ? lim((at(0, hd) - at(0, -hd)) / (2 * hd)) : 0
  let sink = 0
  for (const u of [-hw, 0, hw]) for (const v of [-hd, 0, hd]) sink = Math.max(sink, y0 + a * u + cz * v - at(u, v))
  // 下探封顶：占地跨墙沿（中心在墙顶、角落在墙脚）时不整体压进墙顶
  const p = place(b, g, x, z, ry, y0 - Math.min(sink, maxSink))
  if (a !== 0 || cz !== 0) {
    const m = new THREE.Matrix4().set(1, 0, 0, 0, a, 1, cz, 0, 0, 0, 1, 0, 0, 0, 0, 1)
    for (const kit of [p.k, p.neon, p.sign, p.cloth, p.chase]) kit.m.multiply(m)
  }
  return p
}

export function world(p: Place, lx: number, lz: number): MldXZ {
  return localToWorld(p.x, p.z, p.ry, lx, lz)
}

/** 占地局部矩形（place 局部系，中心 (cx, cz)、半宽 hw / 半深 hd）里渲染地面比锚点低多少（≥ 0，m）：台基 / 底座落在台边放坡上时按这个下探。 */
export function sinkUnder(p: Place, hw: number, hd: number, cx = 0, cz = 0, step = 1): number {
  return Math.max(0, p.y - groundMinUnder(p.x, p.z, p.ry, hw, hd, cx, cz, step))
}

export function glow(p: Place, lx: number, ly: number, lz: number, color = WARM, size = 1.2): void {
  const w = world(p, lx, lz)
  p.b.glows.add(w.x, p.y + ly * (p.ky ?? 1), w.z, color, size, Math.abs(lx * 0.37 + lz * 0.11) % 1)
}

/** 接地阴影贴片：落在本占地地面高（contactShadow 的 y 是绝对高度）。 */
export function shade(p: Place, w: number, d: number): void {
  contactShadow(p.b.shadows, p.x, p.z, w, d, p.ry, p.y + 0.05)
}

export function signH(key: AtlasKey, w: number): number {
  const r = ATLAS_RECT[key]
  return (w * (r[3] - r[1])) / (r[2] - r[0])
}

/** 局部坐标处贴一块图集招牌（法线朝局部 +z 旋 ry）。 */
export function sign(p: Place, key: AtlasKey, w: number, lx: number, ly: number, lz: number, ry = 0): void {
  p.sign.geo(0xffffff, atlasGeo(key, w), lx, ly * (p.ky ?? 1), lz, ry)
}

export const SIGN_WOOD = 0x5e3f28
export const SIGN_BATTEN = 0x4a3020

/** 落地双柱立牌（牌心离地 y，正面朝局部 ry 方向）；默认深棕木牌（背面横木条 + 顶檐木 = 木纹分缝）。 */
export function signBoard(p: Place, key: AtlasKey, w: number, lx: number, lz: number, y: number, ry = 0, c = SIGN_WOOD): void {
  const h = signH(key, w)
  const k = p.k.at(lx, 0, lz, ry)
  for (const e of [-1, 1]) k.block(c, 0.14, y + h / 2 + 0.15, 0.14, e * (w / 2 + 0.12), 0, 0)
  k.block(c, w + 0.24, h + 0.2, 0.1, 0, y - h / 2 - 0.1, 0)
  if (c === SIGN_WOOD) {
    const n = Math.max(3, Math.round(h / 0.28))
    for (let i = 0; i < n; i++) k.box(SIGN_BATTEN, w + 0.2, 0.05, 0.03, 0, y - h / 2 + ((i + 0.5) * h) / n, -0.065)
    k.block(SIGN_BATTEN, w + 0.44, 0.07, 0.18, 0, y + h / 2 + 0.1, 0)
    k.block(SIGN_BATTEN, w + 0.3, 0.06, 0.16, 0, y - h / 2 - 0.12, 0)
  }
  const ky = p.ky ?? 1
  p.sign.at(lx, 0, lz, ry).geo(0xffffff, atlasGeo(key, w), 0, y * ky, 0.06)
  const wp = world(p, lx, lz)
  p.b.glows.add(wp.x, p.y + (y + h / 2 + 0.3) * ky, wp.z, 0xfff0d0, 0.9, Math.abs(lx * 0.21) % 1)
}

export function win(p: Place, lx: number, ly: number, lz: number, w: number, h: number, ry = 0, c = WINDOW_GLASS): void {
  p.neon.box(c, w, h, 0.08, lx, ly, lz, ry)
}

/** 正面（局部 +z = lz 处）一排 n 扇窗，跨 span。 */
export function winRow(p: Place, n: number, span: number, ly: number, lz: number, w: number, h: number): void {
  for (let i = 0; i < n; i++) win(p, n === 1 ? 0 : -span / 2 + (span * i) / (n - 1), ly, lz, w, h)
}

/** 圆形 / 无朝向占地：朝最近园路（16 向采样 reach 米外离园路最近的方向）。 */
// 纯数据实现在 dress/park-roads.ts（迷宫规划预占的魔术城堡盒同用这一朝向）。
export { faceRoad } from '../dress/park-roads.ts'

/** 盒形占地：rot 与 rot + π 是同一碰撞盒，取正面离园路更近的那个。 */
export function frontToRoad(x: number, z: number, rot: number, hd: number): number {
  const f = (r: number) => roadDistance(x + Math.sin(r) * (hd + 5), z + Math.cos(r) * (hd + 5), 60)
  return f(rot) <= f(rot + Math.PI) ? rot : rot + Math.PI
}

/** 朝最近水面（16 向 × 3 环采样水点最多的方向）。 */
export function faceWater(x: number, z: number): number {
  let best = 0
  let bestN = -1
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2
    let n = 0
    for (const r of [15, 30, 45, 60]) if (isWater(x + Math.sin(a) * r, z + Math.cos(a) * r)) n += 1
    if (n > bestN) {
      bestN = n
      best = a
    }
  }
  return best
}

export function siteR(s: MldSite): number {
  return s.r ?? Math.hypot(s.hw ?? 1, s.hd ?? 1)
}

// ── 通用几何 ────────────────────────────────────────────────────────────

/** 四坡顶：底 w×d、高 h、正脊长 ridge（沿局部 x），底面在 y=0，平面法线。 */
export function hipGeo(w: number, d: number, h: number, ridge: number): THREE.BufferGeometry {
  const x = w / 2
  const z = d / 2
  const r = Math.min(ridge, w) / 2
  const A = [-x, 0, -z]
  const B = [x, 0, -z]
  const C = [x, 0, z]
  const D = [-x, 0, z]
  const R1 = [-r, h, 0]
  const R2 = [r, h, 0]
  const tris = [D, C, R2, D, R2, R1, B, A, R1, B, R1, R2, C, B, R2, A, D, R1, A, B, C, A, C, D]
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(tris.flat(), 3))
  g.computeVertexNormals()
  return g
}

export function hip(k: Kit, c: number, w: number, d: number, h: number, x: number, y: number, z: number, ry = 0, ridge = Math.max(0, w - d)): void {
  k.geo(c, hipGeo(w, d, h, ridge), x, y, z, ry)
}

/** 檐（方台锥）：底 w×d、顶缩比 t、高 h，底面在 y。 */
export function eave(k: Kit, c: number, w: number, d: number, h: number, t: number, x: number, y: number, z: number, ry = 0): void {
  const g = new THREE.CylinderGeometry(Math.SQRT1_2 * t, Math.SQRT1_2, 1, 4, 1)
    .rotateY(Math.PI / 4)
    .scale(w, h, d)
    .translate(0, h / 2, 0)
    .toNonIndexed()
  g.computeVertexNormals()
  k.geo(c, g, x, y, z, ry)
}

export function triGeo(base: number, h: number): THREE.BufferGeometry {
  const s = new THREE.Shape()
  s.moveTo(-base / 2, 0)
  s.lineTo(base / 2, 0)
  s.lineTo(0, h)
  s.closePath()
  return new THREE.ShapeGeometry(s)
}

/**
 * 双坡顶：脊沿局部 x，两坡向 ±z；墙顶在 y，脊高 h，出檐 over。
 * Rx(θ)·ẑ = (0, −sinθ, cosθ)：+z 坡 rx = +tilt 才是自脊向檐下坡。
 */
export function gable(k: Kit, c: number, w: number, d: number, h: number, x: number, y: number, z: number, ry = 0, over = 0.4, endC = 0, ridgeC = 0): void {
  const s = k.at(x, y, z, ry)
  const half = d / 2 + over
  const tilt = Math.atan2(h, d / 2)
  const len = half / Math.cos(tilt)
  const drop = half * Math.tan(tilt)
  for (const side of [-1, 1]) s.box(c, w + over * 2, 0.18, len, 0, h - drop / 2, (side * half) / 2, 0, side * tilt)
  if (ridgeC) s.box(ridgeC, w + over * 2 + 0.1, 0.28, 0.32, 0, h + 0.05, 0)
  if (endC) for (const e of [-1, 1]) s.geo(endC, triGeo(d, h), (e * w) / 2, 0, 0, (e * Math.PI) / 2)
}

export function bm(k: Kit, c: number, ax: number, ay: number, az: number, bx: number, by: number, bz: number, t: number): void {
  k.beam(c, new THREE.Vector3(ax, ay, az), new THREE.Vector3(bx, by, bz), t)
}

/** 圆塔 + 尖顶。 */
export function roundTower(k: Kit, wall: number, roof: number, r: number, h: number, roofH: number, x: number, y: number, z: number, seg = 10): void {
  k.cyl(wall, r, r, h, seg, x, y, z)
  k.cyl(0xe8e2d4, r + 0.12, r + 0.12, 0.3, seg, x, y + h - 0.3, z)
  k.cone(roof, r + 0.45, roofH, seg, x, y + h, z)
  k.ball(GOLD, 0.16, x, y + h + roofH + 0.1, z, 6, 4)
}

/** 圆池：白石池沿 + 水面（陆上取地面高，水中取水位）。 */
export function pool(k: Kit, water: number, r: number, x: number, z: number, y: number): void {
  k.cyl(0xe6e2d8, r + 0.4, r + 0.4, 0.5, 20, x, y - 0.1, z)
  k.cyl(water, r, r, 0.52, 20, x, y - 0.1, z)
}


// ── 木构 / 锈铁色（原狂野西部段，南太平洋冲浪 / 过山车共用） ───────────

export const WOOD = 0x8a5a3a
export const WOOD_D = 0x5a3a24
export const RUST = 0x8a4a2a

// ── 风化棱面岩块（原海盗村段，南太平洋冲浪礁共用） ─────────────────────

const _rc = new THREE.Color()
export interface RockOpts {
  /** 顶点径向扰动幅度（相对半径）。 */
  readonly jit?: number
  /** 给出则按面心高度分层上色（层岩），部件色请传 0xffffff。 */
  readonly pal?: readonly number[]
  readonly band?: number
  /** 落位高度：让相邻岩块的分层线在世界里对齐。 */
  readonly y0?: number
}

/**
 * 风化棱面岩块：二十面体细分 + 按坐标哈希的顶点扰动（重复顶点同扰动，不开缝）+ 非索引面法线（硬棱）。
 * 尺寸直接烘进几何（Kit.geo 只支持等比缩放）。
 */
export function rockGeo(detail: number, seed: number, sx: number, sy: number, sz: number, o: RockOpts = {}): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, detail)
  const P = g.attributes.position
  const jit = o.jit ?? 0.16
  for (let i = 0; i < P.count; i++) {
    const x = P.getX(i)
    const y = P.getY(i)
    const z = P.getZ(i)
    const h = Math.sin(Math.round(x * 1e4) * 0.0129898 + Math.round(y * 1e4) * 0.0078233 + Math.round(z * 1e4) * 0.0037719 + seed * 4.13) * 43758.5453
    const f = 1 + (h - Math.floor(h) - 0.5) * 2 * jit
    P.setXYZ(i, x * f * sx, y * f * sy, z * f * sz)
  }
  g.deleteAttribute('normal')
  g.deleteAttribute('uv')
  g.computeVertexNormals()
  if (o.pal) {
    const pal = o.pal
    const band = o.band ?? 0.8
    const col = new Float32Array(P.count * 3)
    for (let i = 0; i + 2 < P.count; i += 3) {
      const cy = (P.getY(i) + P.getY(i + 1) + P.getY(i + 2)) / 3 + (o.y0 ?? 0)
      const cx = (P.getX(i) + P.getX(i + 1) + P.getX(i + 2)) / 3
      const cz = (P.getZ(i) + P.getZ(i + 1) + P.getZ(i + 2)) / 3
      const wob = Math.sin(cx * 0.7 + cz * 0.45 + seed) * band * 0.3
      _rc.setHex(pal[Math.floor((cy + wob) / band + 1000) % pal.length])
      for (let j = 0; j < 3; j++) col.set([_rc.r, _rc.g, _rc.b], (i + j) * 3)
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3))
  }
  return g
}

// ── 仿古城墙（原 entrance.ts，正门 / 中国城共用） ───────────────────────

export const WALL_GREY = 0x6f7774
export const WALL_GREY2 = 0x7f8784
/**
 * 仿古青灰城墙一段（a → c，厚 thick，墙身高 h）：条石勒脚 + 墙身 + 压顶，外侧（左法向 (−dz, dx)）方齿垛口、
 * 内侧矮女儿墙。merlon = 垛口颜色（中国城门楼两侧用米白条石）。
 */
/** 城墙石色（勒脚 / 墙身 / 压顶）：缺省青灰；中国城传 WALL_ASHLAR 白灰毛石。 */
export interface WallTone {
  readonly plinth: number
  readonly body: number
  readonly cap: number
}
export const WALL_TONE_GREY: WallTone = { plinth: WALL_GREY2, body: WALL_GREY, cap: 0x8f9592 }
/** R1b-5b 照实拍：中国城城墙 = 白灰毛石（墙身偏白、勒脚 / 压顶略深），不是米黄。 */
export const WALL_ASHLAR: WallTone = { plinth: 0xa9aaa5, body: 0xc9cac4, cap: 0xb4b5af }

export function crenelWall(k: Kit, a: XZ, c: XZ, h = 5.5, thick = 1.6, merlon = WALL_GREY2, y = 0, tone: WallTone = WALL_TONE_GREY): void {
  const dx = c[0] - a[0]
  const dz = c[1] - a[1]
  const len = Math.hypot(dx, dz)
  if (len < 0.05) return
  const nx = -dz / len
  const nz = dx / len
  const ry = Math.atan2(dx, dz)
  const mx = (a[0] + c[0]) / 2
  const mz = (a[1] + c[1]) / 2
  const e = thick / 2 - 0.15
  k.block(tone.plinth, thick + 0.4, 0.6, len + 0.4, mx, y, mz, ry)
  k.block(tone.body, thick, h, len + 0.4, mx, y + 0.6, mz, ry)
  k.block(tone.cap, thick + 0.2, 0.2, len + 0.5, mx, y + 0.6 + h, mz, ry)
  k.block(tone.body, 0.3, 0.55, len, mx - nx * e, y + 0.8 + h, mz - nz * e, ry)
  const m = Math.max(1, Math.floor(len / 2.2))
  for (let j = 0; j < m; j++) {
    const t = (j + 0.5) / m
    k.block(merlon, 0.45, 0.95, 1.1, a[0] + dx * t + nx * e, y + 0.8 + h, a[1] + dz * t + nz * e, ry)
  }
}
