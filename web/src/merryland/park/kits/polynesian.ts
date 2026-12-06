/**
 * 波利尼西亚立面语法（L1 kit，R4 · 照 kits/chinese.ts 结构）：参数化部件只画进调用方给的 Kit / Place，不 new 材质、不挂场景。
 *
 * 认得出（实拍 06_south_pacific/pacific_bungee_baidu_07 / _09、mld_europe_1_09、pacific_zone_baidu_05）：南洋礼堂——白墙 +
 * 薄荷绿四坡顶（aPat tile-rows）+ 正面山花门廊 + 老虎窗 + 屋脊八角小亭 + 檐下姜饼花边 + 白柱回廊；茅草亭——多叠茅草檐
 * （aPat thatch，C3 茅草檐 ×1.4）+ 鲨齿流苏；图腾柱（白黑橙红棕分节脸，×1.2）、tiki 火把、红燕尾叉旗（×1.3）、tapa 三角纹饰带。
 *
 * - 屋顶：`thatchHip` 多叠茅草四坡、`fringe` 鲨齿流苏（布料桶，双面 cutout）、`mintHip` 薄荷瓦四坡、`pediment` 山花门廊、
 *   `dormer` 老虎窗、`cupola` 屋脊八角小亭（窗进 neon）、`scallop` 姜饼花边（一条几何）。
 * - 立面：`louverWindow` 薄荷百叶长窗、`colonnade` 白柱回廊（柱础 + 柱头 + 额枋 + 柱间白栏）、`tapaBand` tapa 三角纹饰带。
 * - 图腾 / 灯 / 旗：`totemFace`、`totemPole`、`tikiTorch`、`swallowtail`。
 *
 * 夸张系数（ARCHITECTURE C3：茅草檐 ×1.4、图腾柱 ×1.2、叉旗 ×1.3）由调用方乘进尺寸；颜色全部由调用方传入。
 */
import * as THREE from 'three'
import { PATTERN_INDEX } from '../core/types.ts'
import { glow, hip, shade, triGeo, type Kit, type Place } from './legacy.ts'
import { WINDOW_GLASS } from '../style/night.ts'

const PI = Math.PI
const TAU = PI * 2

/** 图腾五色（白 / 黑 / 橙 / 红 / 棕，C3 南太平洋卡）。 */
export type TotemPal = readonly [number, number, number, number, number]

// ── 图腾 / 火把 / 叉旗 ──────────────────────────────────────────────────

/** 图腾脸一节：圆木 + 白眼黑瞳 + 红张口白齿 + 橙鼻 + 彩箍。 */
export function totemFace(k: Kit, pal: TotemPal, y: number, h: number, r: number, tone: number): void {
  k.cyl(pal[4], r, r * 0.92, h, 8, 0, y, 0)
  k.cyl(pal[(tone + 2) % 4], r + 0.04, r + 0.04, 0.12, 8, 0, y + h - 0.12, 0)
  for (const e of [-1, 1]) {
    k.ball(pal[0], r * 0.28, e * r * 0.38, y + h * 0.66, r * 0.86, 6, 4, 1, 1, 0.5)
    k.ball(pal[1], r * 0.12, e * r * 0.38, y + h * 0.66, r * 0.98, 5, 3)
  }
  k.box(pal[3], r * 1.1, h * 0.16, 0.12, 0, y + h * 0.3, r * 0.9)
  k.box(pal[0], r * 0.9, h * 0.05, 0.13, 0, y + h * 0.3, r * 0.92)
  k.box(pal[2], r * 0.24, h * 0.26, 0.16, 0, y + h * 0.48, r * 0.95)
}

/** 图腾柱（C3 ×1.2 已在尺寸里）：三节脸 + 头冠 + 两侧翼板。 */
export function totemPole(p: Place, pal: TotemPal, tone: number): void {
  const k = p.k
  totemFace(k, pal, 0, 1.25, 0.46, tone)
  totemFace(k, pal, 1.25, 1.15, 0.42, tone + 1)
  totemFace(k, pal, 2.4, 1.1, 0.4, tone + 2)
  k.cone(pal[2], 0.62, 0.7, 8, 0, 3.5, 0)
  for (const e of [-1, 1]) k.box(pal[3], 0.5, 0.9, 0.1, e * 0.62, 2.0, 0, 0, 0, e * 0.3)
  shade(p, 1.2, 1.2)
}

export interface TorchPaint {
  readonly pole: number
  readonly lash: number
  readonly cup: number
  readonly fire: number
  readonly core: number
}

/** tiki 火把：竹竿 + 缠绳 + 椰壳盏 + 火焰（neon）+ 夜间光晕。 */
export function tikiTorch(p: Place, c: TorchPaint): void {
  const k = p.k
  k.cyl(c.pole, 0.07, 0.06, 2.1, 6, 0, 0, 0)
  for (const y of [0.6, 1.2, 1.8]) k.cyl(c.lash, 0.085, 0.085, 0.08, 6, 0, y, 0)
  k.cyl(c.cup, 0.12, 0.2, 0.28, 8, 0, 2.08, 0)
  p.neon.cone(c.fire, 0.17, 0.52, 6, 0, 2.34, 0)
  p.neon.cone(c.core, 0.09, 0.32, 5, 0, 2.38, 0)
  glow(p, 0, 2.55, 0, c.fire, 1.4)
}

/** 红燕尾叉旗面（×1.3：1.95 × 1.09 m，旗杆端在原点，向 +x 飘、向 −y 垂）。 */
export function swallowtail(s = 1): THREE.BufferGeometry {
  const f = new THREE.Shape()
  f.moveTo(0, 0)
  f.lineTo(1.95 * s, 0)
  f.lineTo(1.37 * s, -0.55 * s)
  f.lineTo(1.95 * s, -1.09 * s)
  f.lineTo(0, -1.09 * s)
  f.closePath()
  return new THREE.ShapeGeometry(f)
}

// ── 茅草顶 ──────────────────────────────────────────────────────────────

export interface ThatchOpts {
  /** 最下一叠檐口外包（已乘 C3 茅草檐 ×1.4）。 */
  readonly w: number
  readonly d: number
  /** 每叠坡高。 */
  readonly h: number
  /** 叠数（≥ 1），每叠向内收 inset、抬高 rise。 */
  readonly tiers: number
  readonly inset: number
  readonly rise: number
  /** 两色交替（亮 / 暗）。 */
  readonly light: number
  readonly dark: number
}

/** 多叠茅草四坡顶（aPat thatch）：底叠亮、上叠暗交替，返回顶高（局部）。y = 最下一叠檐口高。 */
export function thatchHip(k: Kit, o: ThatchOpts, x: number, y: number, z: number, ry = 0): number {
  const t = k.at(x, y, z, ry)
  t.pat = PATTERN_INDEX.thatch
  let top = 0
  for (let i = 0; i < o.tiers; i++) {
    const w = o.w - i * o.inset * 2
    const d = o.d - i * o.inset * 2
    const yy = i * o.rise
    hip(t, i % 2 ? o.dark : o.light, w, d, o.h, 0, yy, 0, 0, Math.max(0, w - d))
    top = yy + o.h
  }
  t.pat = 0
  return top
}

/** 流苏单段几何最长（米）：斜放时包围盒也 < 1.2 m 量级，只留近圈，不被当成中 / 远圈大件（core/piece LOD_RULES）。 */
const FRINGE_CHUNK_M = 1.5

/**
 * 鲨齿流苏：沿 a → b（局部，y 为齿根高）一排下垂三角齿，两色交替，进 cloth 桶（双面 cutout）。
 * 一齿一个三角形；按 FRINGE_CHUNK_M 分段出几何（同色同段一个几何）。
 */
export function fringe(cloth: Kit, colors: readonly [number, number], a: readonly [number, number, number], b: readonly [number, number, number], teeth: number, len: number): void {
  const L = Math.hypot(b[0] - a[0], b[2] - a[2])
  if (L < 1e-4 || teeth < 1) return
  const w = L / teeth
  const per = Math.max(2, Math.floor(FRINGE_CHUNK_M / w))
  const ry = Math.atan2(b[0] - a[0], b[2] - a[2]) - PI / 2
  for (let c0 = 0; c0 < teeth; c0 += per) {
    for (let ci = 0; ci < 2; ci++) {
      const pos: number[] = []
      for (let i = c0; i < Math.min(teeth, c0 + per); i++) {
        if (i % 2 !== ci) continue
        const x0 = i * w
        pos.push(x0, 0, 0, x0 + w / 2, -len, 0, x0 + w, 0, 0)
      }
      if (!pos.length) continue
      const g = new THREE.BufferGeometry()
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
      g.computeVertexNormals()
      cloth.geo(colors[ci], g, a[0], a[1], a[2], ry)
    }
  }
}

// ── 南洋礼堂 ────────────────────────────────────────────────────────────

/** 薄荷瓦四坡（aPat tile-rows）+ 檐口封檐带。y = 檐口高。 */
export function mintHip(k: Kit, roof: number, fascia: number, w: number, d: number, h: number, x: number, y: number, z: number, ridge = Math.max(0, w - d)): void {
  const t = k.at(x, y, z)
  t.pat = PATTERN_INDEX['tile-rows']
  hip(t, roof, w, d, h, 0, 0, 0, 0, ridge)
  t.pat = 0
  t.box(fascia, w + 0.1, 0.22, d + 0.1, 0, -0.05, 0)
}

/**
 * 山花门廊：沿局部 z 伸出的双坡（脊沿 z）+ 正面白色山花三角 + 圆窗（neon）+ 薄荷封檐。
 * (x, y, z) = 前檐中点（y = 檐口高），深 len（向 −z 插进主屋顶），跨 span，脊高 h。
 */
export function pediment(p: Place, roof: number, wall: number, trim: number, span: number, len: number, h: number, x: number, y: number, z: number, glass = WINDOW_GLASS): void {
  const k = p.k
  const cz = z - len / 2
  const tilt = Math.atan2(h, span / 2)
  const half = span / 2 + 0.3
  const slab = half / Math.cos(tilt)
  const drop = half * Math.tan(tilt)
  const s = k.at(x, y, cz, PI / 2)
  s.pat = PATTERN_INDEX['tile-rows']
  for (const side of [-1, 1]) s.box(roof, len + 0.3, 0.16, slab, 0, h - drop / 2 + 0.08, (side * half) / 2, 0, side * tilt)
  s.pat = 0
  s.box(trim, len + 0.4, 0.2, 0.26, 0, h + 0.2, 0)
  // 山花三角（朝 +z）+ 白色山花线脚 + 圆窗
  k.geo(wall, triGeo(span, h), x, y, z, 0)
  k.box(wall, span + 0.5, 0.22, 0.3, x, y - 0.02, z + 0.08)
  k.geo(trim, new THREE.RingGeometry(0.42, 0.56, 12), x, y + h * 0.4, z + 0.03)
  p.neon.geo(glass, new THREE.CircleGeometry(0.42, 12), x, y + h * 0.4, z + 0.02)
}

/** 老虎窗：白窗身 + 窗（neon）+ 薄荷小双坡（脊沿 z）。(x, y, z) = 窗身底面中心，正面朝 +z。 */
export function dormer(p: Place, roof: number, wall: number, w: number, h: number, d: number, x: number, y: number, z: number, glass = WINDOW_GLASS): void {
  const k = p.k
  k.block(wall, w, h, d, x, y, z)
  p.neon.box(glass, w * 0.56, h * 0.62, 0.06, x, y + h * 0.5, z + d / 2 + 0.02)
  const tilt = Math.atan2(h * 0.55, w / 2)
  const half = w / 2 + 0.14
  const slab = half / Math.cos(tilt)
  const drop = half * Math.tan(tilt)
  const s = k.at(x, y + h, z, PI / 2)
  for (const side of [-1, 1]) s.box(roof, d + 0.2, 0.12, slab, 0, h * 0.55 - drop / 2 + 0.06, (side * half) / 2, 0, side * tilt)
  k.geo(wall, triGeo(w, h * 0.55), x, y + h, z + d / 2, 0)
}

/**
 * 屋脊八角小亭：白八角亭身 + 四面窗（neon）+ 薄荷攒尖 + 金宝顶。y = 屋脊高。返回顶高。
 * lite（移动档）：不出窗（neon 是全园常驻桶）。
 */
export function cupola(p: Place, wall: number, roof: number, finial: number, r: number, h: number, x: number, y: number, z: number, glass = WINDOW_GLASS, lite = false): number {
  const k = p.k
  k.cyl(wall, r * 1.1, r, 0.3, 8, x, y - 0.1, z, PI / 8)
  k.cyl(wall, r, r, h, 8, x, y + 0.2, z, PI / 8)
  for (let i = 0; i < (lite ? 0 : 4); i++) {
    const a = (i / 4) * TAU
    p.neon.box(glass, r * 0.62, h * 0.55, 0.05, x + Math.sin(a) * (r * 0.93 + 0.02), y + 0.2 + h * 0.5, z + Math.cos(a) * (r * 0.93 + 0.02), a)
  }
  const t = k.at(x, y + 0.2 + h, z)
  t.pat = PATTERN_INDEX['tile-rows']
  t.cone(roof, r * 1.35, r * 1.4, 8, 0, 0, 0, PI / 8)
  t.pat = 0
  t.ball(finial, 0.16, 0, r * 1.4 + 0.12, 0, 6, 4)
  return y + 0.2 + h + r * 1.4 + 0.3
}

/** 姜饼花边：沿局部 x 一排下垂半圆齿（整条一个几何，贴局部 +z 面），y = 齿根高。 */
export function scallop(k: Kit, c: number, w: number, r: number, x: number, y: number, z: number, ry = 0): void {
  const n = Math.max(2, Math.round(w / (r * 2)))
  const step = w / n
  const pos: number[] = []
  const seg = 4
  for (let i = 0; i < n; i++) {
    const cx = -w / 2 + step * (i + 0.5)
    for (let j = 0; j < seg; j++) {
      const a0 = PI + (j / seg) * PI
      const a1 = PI + ((j + 1) / seg) * PI
      pos.push(cx, 0, 0, cx + Math.cos(a0) * r, Math.sin(a0) * r, 0, cx + Math.cos(a1) * r, Math.sin(a1) * r, 0)
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.computeVertexNormals()
  k.geo(c, g, x, y, z, ry)
}

/** 薄荷百叶长窗：窗芯（neon，入夜暖亮）+ 白框 + 窗楣 + 两扇百叶（横条）。(x, y, z) = 窗心，贴局部 +z 面。 */
export function louverWindow(p: Place, x: number, y: number, z: number, w: number, h: number, frame: number, louver: number, glass = WINDOW_GLASS): void {
  const k = p.k
  p.neon.box(glass, w, h, 0.05, x, y, z + 0.03)
  k.box(frame, w + 0.2, h + 0.2, 0.05, x, y, z)
  k.box(frame, w + 0.5, 0.18, 0.2, x, y + h / 2 + 0.2, z + 0.08)
  for (const e of [-1, 1]) {
    const sx = x + e * (w * 0.75 + 0.14)
    k.box(louver, w / 2, h, 0.06, sx, y, z + 0.04)
    for (let i = 1; i < 5; i++) k.box(frame, w / 2 - 0.04, 0.04, 0.03, sx, y - h / 2 + (h * i) / 5, z + 0.08)
  }
}

/** 白柱回廊：n 根圆柱（柱础 + 柱头）沿局部 x 均布于 z、额枋、柱间白栏（跳过 gap 指定的开间）。y0 = 台面高。 */
export function colonnade(k: Kit, c: number, x0: number, x1: number, n: number, h: number, r: number, y0: number, z: number, gap: readonly number[] = []): void {
  const step = n > 1 ? (x1 - x0) / (n - 1) : 0
  for (let i = 0; i < n; i++) {
    const x = x0 + i * step
    k.block(c, r * 2.6, 0.22, r * 2.6, x, y0, z)
    k.cyl(c, r, r * 0.9, h, 8, x, y0, z)
    k.block(c, r * 2.6, 0.2, r * 2.6, x, y0 + h - 0.2, z)
  }
  // 额枋进深 r × 2（< 0.6 m）：长 > 12 m 的细长件只要次长边 < 0.6 m 就不进远圈代理（core/piece LOD_RULES.farSecond）
  k.box(c, x1 - x0 + r * 3, 0.36, r * 2, (x0 + x1) / 2, y0 + h + 0.16, z)
  for (let i = 0; i + 1 < n; i++) {
    if (gap.includes(i)) continue
    const a = x0 + i * step
    const b = a + step
    for (let j = 1; j < 5; j++) k.block(c, 0.08, 0.86, 0.08, a + (step * j) / 5, y0, z)
    k.box(c, step - r * 2, 0.1, 0.14, (a + b) / 2, y0 + 0.92, z)
  }
}

/** tapa 三角纹饰带：沿局部 x 一排上下交错三角（两色），贴局部 +z 面（整条两个几何）。y = 带中线。 */
export function tapaBand(k: Kit, colors: readonly [number, number], w: number, hgt: number, x: number, y: number, z: number, ry = 0): void {
  const n = Math.max(2, Math.round(w / hgt))
  const step = w / n
  for (let ci = 0; ci < 2; ci++) {
    const pos: number[] = []
    for (let i = 0; i < n; i++) {
      const a = -w / 2 + i * step
      // 0：正三角（底边在下）；1：两正三角之间的倒三角（顶边连相邻两尖）
      if (ci === 0) pos.push(a, -hgt / 2, 0, a + step, -hgt / 2, 0, a + step / 2, hgt / 2, 0)
      else if (i + 1 < n) pos.push(a + step / 2, hgt / 2, 0, a + step, -hgt / 2, 0, a + step * 1.5, hgt / 2, 0)
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    g.computeVertexNormals()
    k.geo(colors[ci], g, x, y, z + ci * 0.005, ry)
  }
}
