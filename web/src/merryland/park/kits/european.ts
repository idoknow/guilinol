/**
 * 欧式立面语法（L1 kit，R4 B3 · 结构照 kits/chinese.ts）：参数化部件只画进调用方给的 Kit / Place，不 new 材质、不挂场景。
 * 家族特征（ARCHITECTURE C3 / D6）：联排 / 圆塔 / 圆锥顶 / 连拱。供 europe 区（鹅黄圆塔、威尼斯商店、熊猫城堡、马可波罗广场、白石拱门）使用。
 * - 圆塔：`roundTower` 塔身（aPat ashlar 石块）+ 挑檐托 + 女墙箍 + 圆锥顶（aPat scales 鳞瓦；可选钟形外撇裙 bell、
 *   或「钟形下坡 + 灯笼亭 + 细高尖顶」三段 lantern）+ 金顶珠 / 尖针。熊猫城堡四塔与鹅黄圆塔共用这一个函数，城堡用 bell = 0 时几何与原 castle.ts 逐件一致。
 * - 楼身：`facadeBody` 墙身 + 勒脚 + 腰线 + 檐口；`pilasters` 开间壁柱；`slateHip` 直坡四坡顶（复用 chinese.roofGeo 曲面，
 *   起翘 0 = 欧式直坡，鳞瓦纹样）。
 * - 窗 / 门：`archWindowFlat` 贴墙拱窗（每扇 8 + 8 △）、`archWin` 凸窗套拱窗（窗套 / 窗台 / 拱眉 ×trim）、`archDoor` 拱券门。
 * - 屋面轮廓：`steppedGable` 阶梯山墙、`crenelParapet` 雉堞女儿墙（可留口）、`bartizan` 挑出角楼（倒锥托）。
 * - 广场：`tieredFountain` 双层承盘喷泉（池沿线脚 + 柱身 + 承盘 + 水柱 / 跌水帘进 neon）。
 * - 灯：`gasLamp` 铸铁煤气灯（灯笼进 neon，夜暖白），路边带「铸铁煤气灯」变体同源。
 * 夸张系数（C3：圆锥尖顶 ×1.35、窗套 / 线脚 ×1.25）由调用方乘进参数；本文件不读片区卡，色值全部由调用方传入（缺省值只作兜底）。
 * 细节分档：`near = false`（移动档）时由调用方跳过纯装饰件，本文件的每个函数都不自己读档位。
 */
import * as THREE from 'three'
import { PATTERN_INDEX } from '../core/types.ts'
import { roofGeo, hipShape } from './chinese.ts'
import { glow, sinkUnder, win, type Kit, type Place } from './legacy.ts'
import { WINDOW_GLASS } from '../style/night.ts'

const PI = Math.PI
/** 兜底色（调用方未传时）：金顶珠、尖针、铸铁、窗光。 */
const GOLD = 0xd9a53f
const NEEDLE = 0x2a2e36
const IRON = 0x1c1e22
const LAMP = 0xfff0c8
const WIN = WINDOW_GLASS

// ── 圆塔 + 圆锥顶 ───────────────────────────────────────────────────────

export interface TowerOpts {
  /** 塔身半径 / 墙高（米）。 */
  readonly r: number
  readonly h: number
  readonly seg: number
  readonly wall: number
  /** 挑檐托 / 顶箍色（奶油线脚）。 */
  readonly trim: number
  readonly roof: number
  /** 锥顶高（米，已乘 C3 尖顶 ×1.35）。 */
  readonly coneH: number
  /** 钟形外撇裙：锥脚再外扩（米）；0 = 直锥（熊猫城堡原样）。 */
  readonly bell?: number
  /** 尖针长（米）；0 = 只有金顶珠。 */
  readonly needle?: number
  readonly finial?: number
  /**
   * 灯笼亭（米，> 0 启用）：锥顶改为「钟形下坡 + 灯笼亭鼓座 + 细高尖顶」三段（威尼斯商店双尖塔，mld_europe_1_08），
   * 总高仍为 coneH；钟形下坡高 = coneH × 0.36。
   */
  readonly lantern?: number
  /** 灯笼亭鼓座色（缺省 = trim）。 */
  readonly drum?: number
}

/**
 * 圆塔：塔身（ashlar）+ 挑檐托 + 女墙箍 + 顶箍 + 锥顶（scales）+ 金顶珠（+ 尖针）。返回锥顶尖高（局部）。
 * 圆体都不封盖（上盖被锥顶、下盖被地面挡住）。bell > 0 时锥脚先出一圈外撇裙（高 = 锥高 16%），锥身从裙顶起。
 */
export function roundTower(k: Kit, o: TowerOpts, x: number, z: number, y = 0): number {
  const kw = k.at(0, y, 0)
  kw.pat = PATTERN_INDEX.ashlar
  const kr = k.at(0, y, 0)
  kr.pat = PATTERN_INDEX.scales
  const kk = k.at(0, y, 0)
  const { r, h, seg } = o
  kw.cyl(o.wall, r, r, h, seg, x, 0, z, 0, 0, 0, true)
  kk.cyl(o.trim, r, r + 0.28, 0.45, seg, x, h - 0.9, z, 0, 0, 0, true)
  kw.cyl(o.wall, r + 0.28, r + 0.28, 0.55, seg, x, h - 0.45, z, 0, 0, 0, true)
  kk.cyl(o.trim, r + 0.34, r + 0.34, 0.12, seg, x, h + 0.08, z, 0, 0, 0, true)
  const bell = o.bell ?? 0
  const lantern = o.lantern ?? 0
  let tip: number
  if (lantern > 0) {
    // 钟形下坡（外撇 bell）→ 灯笼亭鼓座 + 压檐 → 细高尖顶
    const hb = o.coneH * 0.36
    const y0 = h + 0.1
    const rN = r * 0.55
    kr.cyl(o.roof, r + 0.5 + bell, rN, hb, seg, x, y0, z, 0, 0, 0, true)
    kk.cyl(o.drum ?? o.trim, r * 0.42, r * 0.42, lantern, seg, x, y0 + hb, z, 0, 0, 0, true)
    kr.cyl(o.roof, rN + 0.06, rN + 0.06, 0.12, seg, x, y0 + hb + lantern, z, 0, 0, 0, true)
    kr.cone(o.roof, rN, o.coneH - hb - lantern - 0.12, seg, x, y0 + hb + lantern + 0.12, z)
    tip = y0 + o.coneH
  } else if (bell > 0) {
    const hb = o.coneH * 0.16
    // 外撇裙：下口 r + 0.5 + bell，上口收回锥身对应半径（锥身坡度连续）
    const rTop = (r + 0.5) * (1 - 0.16) + 0.06
    kr.cyl(o.roof, r + 0.5 + bell, rTop, hb, seg, x, h + 0.1, z, 0, 0, 0, true)
    kr.cone(o.roof, rTop, o.coneH - hb, seg, x, h + 0.1 + hb, z)
    tip = h + 0.1 + o.coneH
  } else {
    kr.cone(o.roof, r + 0.5, o.coneH, seg, x, h + 0.1, z)
    tip = h + 0.1 + o.coneH
  }
  const needle = o.needle ?? 0
  kk.ball(o.finial ?? GOLD, 0.14, x, tip, z, 5, 3)
  if (needle > 0) {
    kk.cyl(NEEDLE, 0.06, 0.02, needle, 4, x, tip, z)
    kk.ball(o.finial ?? GOLD, 0.09, x, tip + needle * 0.55, z, 5, 3)
  }
  return y + tip + needle
}

/** 圆塔 seg 边形第 i 个平面的朝向角与平面到圆心距离（窗 / 门贴平面用；与 cyl(seg) 的顶点相位一致）。 */
export function towerFacet(r: number, seg: number, i: number): { readonly a: number; readonly d: number } {
  return { a: PI / seg + (i * 2 * PI) / seg, d: r * Math.cos(PI / seg) + 0.03 }
}

// ── 窗 / 门 ─────────────────────────────────────────────────────────────

/** 贴墙拱窗（面片）：窗套 + 半圆拱头 + 窗光（neon）；k / neon 已转到墙面局部（+z 朝外）。每扇 8 + 8 △。 */
export function archWindowFlat(k: Kit, neon: Kit, w: number, h: number, y: number, trim: number, glass = WIN): void {
  k.plane(trim, w + 0.3, h + 0.2, 0, y, 0.012)
  k.geo(trim, new THREE.CircleGeometry(w / 2 + 0.15, 6, 0, PI), 0, y + h / 2 + 0.1, 0.012)
  neon.plane(glass, w, h, 0, y, 0.03)
  neon.geo(glass, new THREE.CircleGeometry(w / 2, 6, 0, PI), 0, y + h / 2, 0.03)
}

/** 凸窗套拱窗（C3 窗套 ×trim）：窗光（neon）+ 窗套板 + 窗台 + 半圆拱眉。ry = 窗面朝向。 */
export function archWin(p: Place, lx: number, ly: number, lz: number, w: number, h: number, trim: number, k = 1.25, ry = 0): void {
  const f = p.k.at(lx, ly, lz, ry)
  f.box(trim, w * k + 0.2, h * k + 0.2, 0.08, 0, 0, -0.02)
  f.box(trim, w * k + 0.4, 0.12, 0.22, 0, -h * 0.62 - 0.12, 0.06)
  f.geo(trim, new THREE.TorusGeometry(w * 0.62 + 0.08, 0.09, 3, 8, PI), 0, h * 0.5, 0.03)
  win(p, lx + Math.sin(ry) * 0.03, ly, lz + Math.cos(ry) * 0.03, w, h, ry)
}

/** 拱券门：两立柱 + 半圆环 + 拱心石（法线朝局部 +z），内填深色（实心占地，只作立面）。 */
export function archDoor(k: Kit, w: number, h: number, x: number, y: number, z: number, frame: number, fill = 0x2a3328): void {
  const r = w / 2
  k.box(fill, w, h - r, 0.06, x, y + (h - r) / 2, z)
  k.geo(fill, new THREE.CircleGeometry(r, 12, 0, PI), x, y + h - r, z + 0.005)
  for (const e of [-1, 1]) k.box(frame, 0.32, h - r, 0.22, x + e * (r + 0.1), y + (h - r) / 2, z + 0.05)
  k.geo(frame, new THREE.TorusGeometry(r + 0.1, 0.16, 4, 12, PI), x, y + h - r, z + 0.05)
  k.box(frame, 0.34, 0.42, 0.26, x, y + h + 0.05, z + 0.06)
}

// ── 楼身 ────────────────────────────────────────────────────────────────

export interface BodyOpts {
  readonly w: number
  readonly d: number
  readonly h: number
  readonly wall: number
  readonly trim: number
  /** 腰线高（米，可多道）。 */
  readonly courses?: readonly number[]
  /** 勒脚色（缺省不画）。 */
  readonly plinth?: number
}

/** 联排楼身：墙身 + 腰线 + 檐口（+ 勒脚）。檐口顶 = h + 0.2。 */
export function facadeBody(k: Kit, o: BodyOpts, x = 0, y = 0, z = 0): void {
  const b = k.at(x, y, z)
  b.block(o.wall, o.w, o.h, o.d, 0, 0, 0)
  for (const cy of o.courses ?? []) b.box(o.trim, o.w + 0.3, 0.35, o.d + 0.3, 0, cy, 0)
  b.box(o.trim, o.w + 0.4, 0.4, o.d + 0.4, 0, o.h, 0)
  if (o.plinth !== undefined) b.block(o.plinth, o.w + 0.16, 0.55, o.d + 0.16, 0, 0, 0)
}

/** 开间壁柱：正面（局部 +z = zf）沿 x 在 xs 处各一根，柱身 + 柱头（线脚 ×trim）。 */
export function pilasters(k: Kit, xs: readonly number[], y0: number, y1: number, zf: number, c: number, w = 0.34): void {
  for (const x of xs) {
    k.block(c, w, y1 - y0, 0.14, x, y0, zf + 0.07)
    k.block(c, w + 0.16, 0.16, 0.22, x, y1 - 0.16, zf + 0.1)
  }
}

/** 直坡四坡顶（chinese.roofGeo 曲面、起翘 0 → 欧式直坡）：坡面 scales 鳞瓦 + 檐底。y = 檐口高。 */
export function slateHip(k: Kit, roof: number, under: number, w: number, d: number, h: number, x: number, y: number, z: number, ry = 0): void {
  const g = roofGeo({ ...hipShape(w, d, Math.max(0, w - d)), h, curl: 0, flare: 0, thick: 0.16, rows: 1, cols: 1 })
  const t = k.at(x, y, z, ry)
  t.pat = PATTERN_INDEX.scales
  t.geo(roof, g.top)
  const u = k.at(x, y, z, ry)
  u.pat = 0
  u.geo(under, g.under)
}

export interface GableOpts {
  /** 首级宽、级数、每级高、进深。 */
  readonly w: number
  readonly steps: number
  readonly stepH: number
  readonly depth: number
  readonly wall: number
  readonly coping: number
  /** 每级收分比例（相对首级宽）。 */
  readonly shrink?: number
}

/** 阶梯山墙：逐级收窄的墙块 + 每级压顶（局部 +z 为正面，z = 山墙中面）。返回顶高。 */
export function steppedGable(k: Kit, o: GableOpts, x: number, y: number, z: number): number {
  const s = o.shrink ?? 0.24
  for (let i = 0; i < o.steps; i++) {
    const w = o.w * (1 - i * s)
    k.block(o.wall, w, o.stepH, o.depth, x, y + i * o.stepH, z)
    k.block(o.coping, w + 0.2, 0.22, o.depth + 0.1, x, y + (i + 1) * o.stepH - 0.1, z)
  }
  return y + o.steps * o.stepH + 0.12
}

/** 雉堞女儿墙：沿局部 x 从 -W/2 到 W/2、墙顶 y、z 处；|x| < gap 的齿留空（让山墙 / 塔）。 */
export function crenelParapet(k: Kit, c: number, W: number, y: number, z: number, gap = 0, pitch = 0.9, mw = 0.45, mh = 0.6, md = 0.4): void {
  const n = Math.round(W / pitch)
  for (let i = 0; i < n; i++) {
    const x = -W / 2 + pitch / 2 + i * pitch
    if (Math.abs(x) < gap) continue
    k.block(c, mw, mh, md, x, y, z)
  }
}

/** 挑出角楼（bartizan）：倒锥托 + 塔身 + 顶箍。y = 托底高；返回顶高。 */
export function bartizan(k: Kit, c: number, r: number, h: number, x: number, y: number, z: number, seg = 8): number {
  k.cyl(c, r, r, h, seg, x, y, z)
  k.cyl(c, r + 0.09, r + 0.09, 0.25, seg, x, y + h, z)
  k.at(x, y, z, 0, PI).cone(c, r - 0.05, 0.9, seg)
  return y + h + 0.25
}

// ── 广场喷泉 ─────────────────────────────────────────────────────────────

export interface FountainOpts {
  /** 水池半径（池沿外再 + 0.4）。 */
  readonly r: number
  readonly stone: number
  readonly water: number
  /** 水柱 / 跌水帘色（neon，夜里微亮）。 */
  readonly jet: number
  readonly finial?: number
  /** 近圈细节（桌面档）：池沿压顶线脚 + 承盘下四只卷草托。 */
  readonly near: boolean
}

/** 双层承盘喷泉（马可波罗广场同款）：池沿 + 水面 + 柱身 + 大承盘 + 小柱 + 小承盘 + 金顶珠，水柱 / 跌水帘进 neon。返回水柱顶高。 */
export function tieredFountain(p: Place, o: FountainOpts): number {
  const k = p.k
  const seg = 20
  // 池沿（外圈石沿，下探到池底占地最低地面再埋 5 cm：不悬空露缝）+ 水面（略高于池沿内口，看得见水）
  const sink = sinkUnder(p, o.r + 0.4, o.r + 0.4) + 0.05
  k.cyl(o.stone, o.r + 0.4, o.r + 0.4, 0.7 + sink, seg, 0, -sink, 0)
  k.cyl(o.water, o.r, o.r, 0.52, seg, 0, 0.2, 0)
  if (o.near) k.cyl(o.stone, o.r + 0.55, o.r + 0.55, 0.14, seg, 0, 0.62, 0, 0, 0, 0, true)
  k.cyl(o.stone, 0.5, 0.36, 2.4, 10, 0, 0.3, 0)
  k.cyl(o.stone, 1.5, 0.8, 0.34, 12, 0, 2.6, 0)
  k.cyl(o.water, 1.35, 1.35, 0.06, 12, 0, 2.9, 0)
  k.cyl(o.stone, 0.22, 0.16, 1.2, 8, 0, 2.9, 0)
  k.cyl(o.stone, 0.7, 0.4, 0.22, 10, 0, 4.0, 0)
  k.ball(o.finial ?? GOLD, 0.2, 0, 4.4, 0, 8, 6)
  if (o.near) for (let i = 0; i < 4; i++) {
    // 承盘下四只卷草托（立面上读得出「承盘」而不是「蘑菇」）
    const a = (i / 4) * PI * 2 + PI / 4
    k.box(o.stone, 0.14, 0.5, 0.5, Math.sin(a) * 0.62, 2.35, Math.cos(a) * 0.62, a, 0.5)
  }
  p.neon.cone(o.jet, 0.14, 1.3, 6, 0, 4.2, 0)
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * PI * 2
    p.neon.box(o.jet, 0.05, 1.9, 0.18, Math.sin(a) * 1.55, 1.15, Math.cos(a) * 1.55, a)
  }
  return 5.5
}

// ── 灯 ──────────────────────────────────────────────────────────────────

/** 铸铁煤气灯：八角底座 + 细柱 + 卷草横担 + 四面玻璃灯笼（neon，夜暖白）+ 尖帽。(ox, oy, oz) 为 Place 局部偏移。 */
export function gasLamp(p: Place, h = 3.2, ox = 0, oy = 0, oz = 0, iron = IRON, lamp = LAMP): void {
  const k = p.k.at(ox, oy, oz)
  const n = p.neon.at(ox, oy, oz)
  k.cyl(iron, 0.2, 0.16, 0.45, 8, 0, 0, 0)
  k.cyl(iron, 0.07, 0.055, h - 0.45, 6, 0, 0.45, 0)
  k.cyl(iron, 0.11, 0.11, 0.08, 6, 0, Math.min(1.2, h * 0.4), 0)
  k.box(iron, 0.5, 0.05, 0.05, 0, h - 0.25, 0)
  for (const e of [-1, 1]) k.ball(iron, 0.05, e * 0.25, h - 0.18, 0, 5, 3)
  k.cyl(iron, 0.06, 0.2, 0.14, 4, 0, h - 0.2, 0, PI / 4)
  n.cyl(lamp, 0.16, 0.12, 0.42, 4, 0, h - 0.06, 0, PI / 4)
  k.cone(iron, 0.24, 0.26, 4, 0, h + 0.36, 0, PI / 4)
  k.ball(iron, 0.05, 0, h + 0.64, 0, 5, 3)
  glow(p, ox, oy + h + 0.15, oz, lamp, 1.1)
}

/** 墙挂煤气灯（壁灯）：铸铁托臂 + 四面灯笼（neon）。局部 +z 为墙外；(x, y, z) 为墙面贴点。 */
export function wallLamp(p: Place, x: number, y: number, z: number, ry = 0, iron = IRON, lamp = LAMP): void {
  const k = p.k.at(x, y, z, ry)
  k.box(iron, 0.14, 0.4, 0.06, 0, 0, 0.03)
  k.box(iron, 0.05, 0.05, 0.42, 0, 0.12, 0.24)
  p.neon.at(x, y, z, ry).cyl(lamp, 0.13, 0.1, 0.34, 4, 0, -0.16, 0.42, PI / 4)
  k.cone(iron, 0.18, 0.18, 4, 0, 0.2, 0.42, PI / 4)
}
