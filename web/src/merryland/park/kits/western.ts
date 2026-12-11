/**
 * 西部立面语法（L1 kit，R4 · 照 kits/chinese.ts 结构）：参数化部件只画进调用方给的 Kit / Place，不 new 材质、不挂场景。
 *
 * - 木构：`boardWall` 竖向板条墙（aPat wood）、`boardGable` 双坡木瓦顶、`falseFront` 1849 假立面木屋
 *   （板墙 + 高出屋脊的假立面 + 粗檐口 + 托架 + 角壁柱 + 框窗 / 百叶 + 门楣气窗 + 门廊木栈道 + 单坡廊檐 + 二层阳台栏）。
 * - 岩体：`strataMass` 丹霞水平层理岩块（逐层错位、三色交替、上收）、`strataArch` 层理岩拱（隧洞口）。
 * - 钢构：`steelTruss` 黑钢桁架（上下弦 + 竖杆 + 斜腹杆，Pratt 式）。
 * - 立面件：`steppedGable` 阶梯山花（梦幻旅程假立面）、`totemPole` 雕刻图腾段、`octCanopy` 八角环形雨棚、`keroseneLamp` 煤油灯柱。
 *
 * 夸张系数（ARCHITECTURE C3 西部：假立面高 ×1.3 · 招牌板 ×1.3 · 木构件 ×1.2）由调用方乘进参数；本文件不读片区卡，保持纯几何语法。
 * 颜色由调用方传入（片区色板 / spec），本文件只在「木构深色缝」「灯芯」这类与色板无关的中性色上给缺省值。
 */
import * as THREE from 'three'
import { PATTERN_INDEX } from '../core/types.ts'
import { glow, type Kit, type Place } from './legacy.ts'
import { MLD_LAND_TONES } from '../style/palette.ts'
import { WINDOW_GLASS } from '../style/night.ts'

type P3 = readonly [number, number, number]

/** 本 kit 自带确定性随机（岩层错位用，不动共享 b.rng）。 */
function lcg(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

/** 在 k 上临时套程序纹样画一段，画完复原（Kit.at 会继承 pat，所以子画笔不受影响）。 */
function withPat(k: Kit, pat: number, draw: () => void): void {
  const prev = k.pat
  k.pat = pat
  draw()
  k.pat = prev
}

// ── 木构 ────────────────────────────────────────────────────────────────

/** 竖向板条墙体块（底面 y，木纹 aPat）。 */
export function boardWall(k: Kit, c: number, w: number, h: number, d: number, x: number, y: number, z: number, ry = 0): void {
  withPat(k, PATTERN_INDEX.wood, () => k.block(c, w, h, d, x, y, z, ry))
}

export interface BoardGable {
  /** 脊长（局部 x）× 进深（局部 z，两坡向 ±z）。 */
  readonly w: number
  readonly d: number
  /** 墙顶到脊高。 */
  readonly h: number
  /** 出檐（米，已乘夸张系数）。 */
  readonly over: number
  readonly roof: number
  /** 山墙三角板色（0 = 不画）。 */
  readonly end?: number
  /** 屋脊压条色（0 = 不画）。 */
  readonly ridge?: number
}

/**
 * 双坡木瓦顶：两块坡板（木纹 aPat）+ 屋脊压条 + 两端山墙三角板。墙顶 y。
 * 与 legacy.gable 同一几何约定（Rx(+tilt) 为 +z 坡自脊向檐下坡），只多一层木纹与檐口挡板。
 */
export function boardGable(k: Kit, o: BoardGable, x: number, y: number, z: number, ry = 0): void {
  const s = k.at(x, y, z, ry)
  const half = o.d / 2 + o.over
  const tilt = Math.atan2(o.h, o.d / 2)
  const len = half / Math.cos(tilt)
  const drop = half * Math.tan(tilt)
  withPat(s, PATTERN_INDEX.wood, () => {
    for (const side of [-1, 1]) s.box(o.roof, o.w + o.over * 2, 0.2, len, 0, o.h - drop / 2, (side * half) / 2, 0, side * tilt)
  })
  if (o.ridge) s.box(o.ridge, o.w + o.over * 2 + 0.1, 0.26, 0.3, 0, o.h + 0.05, 0)
  if (o.end) {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute([-o.d / 2, 0, 0, o.d / 2, 0, 0, 0, o.h, 0], 3))
    g.computeVertexNormals()
    for (const e of [-1, 1]) s.geo(o.end, g.clone(), (e * o.w) / 2, 0, 0, (e * Math.PI) / 2)
    g.dispose()
  }
}

export type FalseFrontTop = 'flat' | 'stepped' | 'pediment' | 'arched'

export interface FalseFrontOpts {
  /** 墙身半宽（局部 x）/ 半深（局部 z，正面 = +z）。 */
  readonly hw: number
  readonly hd: number
  /** 墙身高（檐口）。 */
  readonly bodyH: number
  /** 假立面高（已乘 ×1.3）。 */
  readonly frontH: number
  /** 屋顶脊高。 */
  readonly roofH: number
  readonly body: number
  readonly front: number
  /** 檐口 / 线脚 / 窗框（米黄）。 */
  readonly trim: number
  /** 门廊 / 立柱 / 屋面（深棕）。 */
  readonly timber: number
  readonly roof: number
  readonly top: FalseFrontTop
  /** 门廊进深（0 = 无门廊）。 */
  readonly porch: number
  /** 门廊顶上二层阳台栏（桌面档才画栏杆）。 */
  readonly balcony?: boolean
  /** 窗百叶色（0 = 无百叶）。 */
  readonly shutter?: number
  readonly mobile: boolean
}

/** 假立面木屋返回给调用方挂招牌 / 灯用的锚点（局部坐标）。 */
export interface FalseFrontAnchors {
  /** 招牌板中心高（二层窗之上、檐口之下）。 */
  readonly signY: number
  /** 招牌可用宽。 */
  readonly signW: number
  /** 正面板外皮 z。 */
  readonly faceZ: number
  /** 假立面顶（含檐口 / 山花）。 */
  readonly topY: number
}

/**
 * 带框窗（法线朝局部 +z，ry 旋）：外框 + 窗台（trim）+ 窗芯（neon，夜间暖亮）；mullion = 竖窗棂，shutter = 两侧百叶色（0 = 无）。
 * 移动档只画窗芯（与 R1b 版同代价），框 / 台 / 棂 / 百叶全省。
 */
export function framedWindow(p: Place, k: Kit, x: number, y: number, z: number, w: number, h: number, trim: number, mobile: boolean, mullion = false, shutter = 0, ry = 0): void {
  p.neon.at(x, y, z, ry).box(WINDOW_GLASS, w, h, 0.06, 0, 0, 0.05)
  if (mobile) return
  const f = k.at(x, y, z, ry)
  f.box(trim, w + 0.28, h + 0.28, 0.1, 0, 0, 0)
  f.box(trim, w + 0.5, 0.12, 0.26, 0, -h / 2 - 0.16, 0.08)
  if (mullion) f.box(trim, 0.07, h, 0.05, 0, 0, 0.1)
  if (shutter) for (const e of [-1, 1]) f.box(shutter, w * 0.45, h + 0.1, 0.06, e * (w / 2 + 0.14 + w * 0.22), 0, 0.06)
}

/**
 * 1849 假立面木屋（正面 = 局部 +z）：板条墙身 + 脊沿进深的双坡顶（藏在假立面后）+ 高出屋脊的假立面板
 * （顶部 flat / stepped / pediment / arched 四种轮廓，双层檐口 + 托架 + 角壁柱）+ 门 / 门楣气窗 / 一二层框窗 + 门廊（木栈道 + 立柱 + 单坡廊檐，可带二层阳台栏）。
 * 返回招牌锚点；招牌、灯由调用方挂（避免本 kit 依赖图集 key）。
 * 代价（静态计数，7 × 8 m 一栋）：桌面 ≈ 500 △（阳台 +72），移动 ≈ 190 △（= R1b 版：省托架 / 壁柱 / 窗框 / 气窗 / 阳台 / 山花压条）。
 */
export function falseFront(p: Place, o: FalseFrontOpts): FalseFrontAnchors {
  const k = p.k
  const W = o.hw * 2
  const fz = o.hd
  const mob = o.mobile
  // 墙身（板条木纹）+ 双坡顶
  boardWall(k, o.body, W, o.bodyH, o.hd * 2, 0, 0, 0)
  boardGable(k, { w: o.hd * 2, d: W - 0.4, h: o.roofH, over: 0.3, roof: o.roof, end: o.body, ridge: mob ? 0 : o.timber }, 0, o.bodyH, 0, Math.PI / 2)
  // 假立面板：板条 + 双层檐口 + 顶部轮廓
  const FT = 0.3
  boardWall(k, o.front, W + 0.2, o.frontH, FT, 0, 0, fz)
  k.box(o.trim, W + 0.5, 0.36, 0.6, 0, o.frontH, fz + 0.06)
  k.box(o.trim, W + 0.3, 0.14, 0.44, 0, o.frontH - 0.56, fz + 0.04)
  let topY = o.frontH + 0.2
  switch (o.top) {
    case 'flat':
      break
    case 'stepped': {
      const sw = W * 0.55
      boardWall(k, o.front, sw, 0.9, FT, 0, o.frontH + 0.18, fz)
      k.box(o.trim, sw + 0.36, 0.26, 0.5, 0, o.frontH + 1.12, fz + 0.06)
      topY = o.frontH + 1.25
      break
    }
    case 'pediment': {
      const g = new THREE.BufferGeometry()
      const pw = W * 0.42
      g.setAttribute('position', new THREE.Float32BufferAttribute([-pw, 0, 0, pw, 0, 0, 0, 1.2, 0], 3))
      g.computeVertexNormals()
      k.geo(o.front, g, 0, o.frontH + 0.18, fz + 0.16)
      if (!mob) for (const e of [-1, 1]) k.box(o.trim, Math.hypot(pw, 1.2) + 0.2, 0.18, 0.4, (e * pw) / 2, o.frontH + 0.78, fz + 0.1, 0, 0, -e * Math.atan2(1.2, pw))
      topY = o.frontH + 1.4
      break
    }
    case 'arched': {
      const r = W * 0.24
      k.geo(o.front, new THREE.CircleGeometry(r, mob ? 5 : 8, 0, Math.PI), 0, o.frontH + 0.18, fz + 0.16)
      if (!mob) k.geo(o.trim, new THREE.RingGeometry(r, r + 0.18, 8, 1, 0, Math.PI), 0, o.frontH + 0.18, fz + 0.18)
      topY = o.frontH + 0.18 + r + 0.18
      break
    }
  }
  // 门（移动档只留门扇）
  const doorH = 2.4
  k.block(0x3a2416, 1.3, doorH, 0.08, 0, 0.3, fz + 0.2)
  if (!mob) {
    // 檐下托架 3 只 + 角壁柱 + 门框 + 门楣气窗
    for (const t of [-1, 0, 1]) k.box(o.timber, 0.16, 0.42, 0.34, t * (W / 2 - 0.6), o.frontH - 0.34, fz + 0.3)
    for (const e of [-1, 1]) k.block(o.trim, 0.32, o.frontH - 0.2, 0.18, e * (o.hw + 0.02), 0, fz + 0.12)
    k.box(o.trim, 1.62, doorH + 0.22, 0.1, 0, 0.3 + doorH / 2, fz + 0.16)
    p.neon.box(WINDOW_GLASS, 1.2, 0.34, 0.06, 0, 0.3 + doorH + 0.3, fz + 0.2)
  }
  // 一层两扇店窗 + 二层（桌面两扇带棂 / 百叶，移动一扇宽窗）
  const wx = o.hw * 0.56
  const shutter = o.shutter ?? 0
  for (const e of [-1, 1]) framedWindow(p, k, e * wx, 1.75, fz + 0.18, 0.95, 1.2, o.trim, mob)
  const y2 = Math.min(o.frontH - 2.6, o.bodyH + 0.4)
  if (mob) framedWindow(p, k, 0, y2, fz + 0.18, 1.6, 1.0, o.trim, true)
  else for (const e of [-1, 1]) framedWindow(p, k, e * wx, y2, fz + 0.18, 0.85, 1.0, o.trim, false, true, shutter)
  // 门廊：木栈道 + 立柱 + 单坡廊檐（外低内高）
  if (o.porch > 0) {
    const pd = o.porch
    withPat(k, PATTERN_INDEX.wood, () => k.block(o.timber, W, 0.25, pd, 0, 0, fz + pd / 2 + 0.1))
    const roofY = 3.05
    const nPost = mob ? 2 : 3
    for (let i = 0; i < nPost; i++) {
      const x = -o.hw + 0.3 + (i * (W - 0.6)) / (nPost - 1)
      k.block(o.timber, 0.2, roofY - 0.25, 0.2, x, 0.25, fz + pd - 0.1)
    }
    if (!mob) k.box(o.timber, W + 0.1, 0.22, 0.22, 0, roofY - 0.05, fz + pd - 0.1)
    withPat(k, PATTERN_INDEX.wood, () => k.box(o.roof, W + 0.3, 0.14, pd + 0.4, 0, roofY + 0.12, fz + pd / 2 + 0.1, 0, 0.12))
    if (o.balcony && !mob) {
      // 二层阳台栏：4 根望柱 + 一块镂空感栏板（深色）+ 扶手
      const by = roofY + 0.3
      for (let i = 0; i < 4; i++) k.box(o.trim, 0.12, 0.9, 0.12, -o.hw + 0.1 + (i * (W - 0.2)) / 3, by + 0.45, fz + pd - 0.1)
      k.box(o.timber, W - 0.2, 0.55, 0.05, 0, by + 0.38, fz + pd - 0.1)
      k.box(o.trim, W + 0.1, 0.1, 0.14, 0, by + 0.9, fz + pd - 0.1)
    }
    glow(p, 0, roofY - 0.25, fz + pd * 0.6, 0xffb54a, 1.0)
  }
  const signY = Math.max(y2 + 1.6, o.frontH - 1.7)
  return { signY, signW: W - 0.3, faceZ: fz + FT / 2, topY }
}

// ── 丹霞层理岩 ──────────────────────────────────────────────────────────

export interface StrataOpts {
  /** 底宽（局部 x）× 底深（局部 z）× 总高。 */
  readonly w: number
  readonly d: number
  readonly h: number
  /** 层数（水平层理）。 */
  readonly bands: number
  /** 丹霞三色（逐层轮换）。 */
  readonly colors: readonly number[]
  /** 顶层宽深相对底层的收分（0.6 = 上收 40%）。 */
  readonly taper?: number
  /** 每层水平错位幅度（米）。 */
  readonly jitter?: number
  readonly seed: number
  /** 层间暗缝（桌面 true；移动档省掉，每层只剩 12 △）。 */
  readonly seams?: boolean
}

/**
 * 丹霞水平层理岩块：自下而上 bands 层扁体块，逐层收分 + 随机错位 + 三色轮换，层间压一道暗缝（凹进 0.12 m）。
 * 远看是一摞水平色带的方山；比球团岩省面（每层 12 △ + 缝 12 △）。底面 y。
 */
export function strataMass(k: Kit, o: StrataOpts, x: number, y: number, z: number, ry = 0): void {
  const r = lcg(o.seed)
  const s = k.at(x, y, z, ry)
  const taper = o.taper ?? 0.7
  const jit = o.jitter ?? 0.35
  const bh = o.h / o.bands
  const seam = MLD_LAND_TONES.west.strataSeam
  for (let i = 0; i < o.bands; i++) {
    const t = i / Math.max(1, o.bands - 1)
    const kx = 1 - (1 - taper) * t
    const w = o.w * kx * (0.94 + r() * 0.12)
    const d = o.d * kx * (0.94 + r() * 0.12)
    const ox = (r() - 0.5) * jit * 2
    const oz = (r() - 0.5) * jit * 2
    s.block(o.colors[i % o.colors.length], w, bh * 0.86, d, ox, i * bh, oz, (r() - 0.5) * 0.08)
    if (i > 0 && o.seams !== false) s.block(seam, w * 0.96, bh * 0.14, d * 0.96, ox, i * bh - bh * 0.14, oz)
  }
}

export interface StrataArchOpts {
  /** 拱内半径 / 拱圈厚 / 拱进深。 */
  readonly r: number
  readonly ring: number
  readonly depth: number
  /** 圈块数（半圆）。 */
  readonly blocks: number
  readonly colors: readonly number[]
  /** 洞内暗面色。 */
  readonly cave: number
  readonly seed: number
}

/** 层理岩拱（隧洞口）：半圆拱圈由 blocks 块层理岩块拼成（每块内再分 2 层色带），拱腹两面暗洞面。拱脚 y = 0，法线朝 ±z。 */
export function strataArch(k: Kit, o: StrataArchOpts, mobile: boolean): void {
  const r = lcg(o.seed)
  const n = mobile ? Math.max(5, Math.round(o.blocks * 0.6)) : o.blocks
  const mid = o.r + o.ring / 2
  for (let i = 0; i < n; i++) {
    const a = Math.PI * ((i + 0.5) / n)
    const cx = Math.cos(a) * mid
    const cy = Math.sin(a) * mid
    const arcLen = (Math.PI * mid) / n + 0.35
    const b = k.at(cx, cy, 0, 0, 0, a - Math.PI / 2)
    const c0 = o.colors[i % o.colors.length]
    const c1 = o.colors[(i + 1) % o.colors.length]
    const dj = 1 + (r() - 0.5) * 0.18
    // 径向两层：外层浅、内层深（拱腹压暗 = 烘焙 AO）
    b.box(c0, arcLen, o.ring * 0.55, o.depth * dj, 0, o.ring * 0.22, 0)
    b.box(c1, arcLen * 0.96, o.ring * 0.45, o.depth * dj * 0.92, 0, -o.ring * 0.28, 0)
  }
  const cave = new THREE.CircleGeometry(o.r + 0.1, mobile ? 8 : 12, 0, Math.PI)
  k.geo(o.cave, cave, 0, 0, -o.depth * 0.3)
  k.geo(o.cave, cave.clone(), 0, 0, -o.depth * 0.32, Math.PI)
}

// ── 钢构 ────────────────────────────────────────────────────────────────

export interface TrussOpts {
  /** 桁高 / 桁宽（两片桁架间距）/ 节间数。 */
  readonly h: number
  readonly w: number
  readonly panels: number
  readonly chord: number
  readonly web: number
  readonly color: number
  /** 桥面板色（0 = 不画桥面）。 */
  readonly deck?: number
}

/**
 * 黑钢 Pratt 桁架（a → c 水平跨）：两片桁架各上下弦 + 竖杆 + 斜腹杆，顶部横联；桌面全画，移动只画弦杆 + 端竖杆 + 两道横联。
 * 坐标为 k 局部；a、c 为下弦中线两端（桥面高）。
 */
export function steelTruss(k: Kit, a: P3, c: P3, o: TrussOpts, mobile: boolean): void {
  const dx = c[0] - a[0]
  const dz = c[2] - a[2]
  const L = Math.hypot(dx, dz) || 1
  const nx = -dz / L
  const nz = dx / L
  const at = (t: number, side: number, up: number): THREE.Vector3 =>
    new THREE.Vector3(a[0] + dx * t + nx * side * (o.w / 2), a[1] + (c[1] - a[1]) * t + up, a[2] + dz * t + nz * side * (o.w / 2))
  for (const s of [-1, 1]) {
    k.beam(o.color, at(0, s, 0), at(1, s, 0), o.chord)
    k.beam(o.color, at(0, s, o.h), at(1, s, o.h), o.chord)
    for (let i = 0; i <= o.panels; i++) {
      const t = i / o.panels
      if (mobile && i !== 0 && i !== o.panels) continue
      k.beam(o.color, at(t, s, 0), at(t, s, o.h), o.web)
      if (mobile || i === o.panels) continue
      // Pratt：斜杆向跨中下倾
      const t1 = (i + 1) / o.panels
      if (t1 <= 0.5) k.beam(o.color, at(t, s, o.h), at(t1, s, 0), o.web * 0.8)
      else k.beam(o.color, at(t, s, 0), at(t1, s, o.h), o.web * 0.8)
    }
  }
  const nTop = mobile ? 2 : o.panels + 1
  for (let i = 0; i < nTop; i++) {
    const t = nTop === 1 ? 0.5 : i / (nTop - 1)
    k.beam(o.color, at(t, -1, o.h), at(t, 1, o.h), o.web * 0.8)
  }
  if (o.deck) {
    const m = at(0.5, 0, 0)
    k.box(o.deck, L, 0.18, o.w - 0.1, m.x, m.y - 0.1, m.z, Math.atan2(dx, dz) - Math.PI / 2)
  }
}

// ── 立面件 ──────────────────────────────────────────────────────────────

/**
 * 阶梯山花（假立面顶）：n 级逐级收窄的墙段，每级压一道 trim 压顶。底宽 w、每级高 stepH、内收 inset（每侧）。
 * 底面 y，立在局部 z = zf 面上（厚 depth）。返回顶高。
 */
export function steppedGable(k: Kit, wall: number, trim: number, w: number, n: number, stepH: number, inset: number, depth: number, x: number, y: number, zf: number): number {
  for (let i = 0; i < n; i++) {
    const sw = w - i * inset * 2
    k.block(wall, sw, stepH, depth, x, y + i * stepH, zf)
    k.box(trim, sw + 0.24, 0.16, depth + 0.16, x, y + (i + 1) * stepH, zf)
  }
  return y + n * stepH + 0.08
}

export interface TotemSeg {
  readonly h: number
  readonly body: number
  readonly brow: number
  /** 灯眼色（neon，入夜发光）。 */
  readonly eye: number
  /** 五官点缀色：鼻 / 侧翼。 */
  readonly nose: number
  readonly wing: number
}

/**
 * 雕刻图腾柱：逐段体块 + 檐口（进 core，常驻远圈），正面雕刻五官（眼带 + 灯眼 + 眉梁 + 鼻 + 口 + 侧翼）进 face。
 * 背面只留眼带 + 灯眼（back = true 时）。返回顶高。w = 体块边长；底面 y0。
 */
export function totemPole(core: Kit, face: Kit, neon: Kit, segs: readonly TotemSeg[], w: number, y0: number, back: boolean, mobile: boolean): number {
  let y = y0
  for (const s of segs) {
    core.block(s.body, w, s.h - 0.45, w, 0, y, 0)
    core.block(s.brow, w + 0.3, 0.45, w + 0.3, 0, y + s.h - 0.45, 0)
    for (const e of mobile ? [1] : back ? [1, -1] : [1]) {
      const z = e * (w / 2 + 0.01)
      const f = face.at(0, y, z, e > 0 ? 0 : Math.PI)
      const n = neon.at(0, y, z, e > 0 ? 0 : Math.PI)
      f.box(0xf2efe6, 2.4, 0.7, 0.1, 0, s.h * 0.62, 0.02)
      for (const sx of [-0.62, 0.62]) n.box(s.eye, 0.5, 0.42, 0.08, sx, s.h * 0.62, 0.08)
      if (mobile || e < 0) continue
      f.box(0x1e1e22, 2.6, 0.18, 0.12, 0, s.h * 0.62 + 0.5, 0.04)
      f.box(s.nose, 0.6, 1.3, 0.3, 0, s.h * 0.4, 0.12, 0, -0.25)
      f.box(0xd83a2a, 1.6, 0.36, 0.14, 0, s.h * 0.2, 0.04)
      f.box(0xf2efe6, 1.2, 0.12, 0.16, 0, s.h * 0.2, 0.06)
      for (const sx of [-1, 1]) f.box(s.wing, 0.28, s.h * 0.7, 0.1, sx * (w * 0.43), s.h * 0.15, 0.02)
    }
    y += s.h
  }
  return y
}

export interface OctCanopyOpts {
  /** 柱圈半径（八角顶点）。 */
  readonly r: number
  readonly deckY: number
  readonly postH: number
  readonly post: number
  readonly cloth: number
  /** 檐下灯带色（neon）。 */
  readonly lamp: number
  /** 坡板中心离轴距、宽、深、倾角、高。 */
  readonly panelR: number
  readonly panelW: number
  readonly panelD: number
  readonly tilt: number
  readonly panelY: number
}

/** 八角环形雨棚：8 根柱 + 8 块外低内高的坡板（中间留洞给塔身）+ 檐口木枋 + 檐下灯带。o8 = 第一根柱方位偏角。 */
export function octCanopy(p: Place, k: Kit, o: OctCanopyOpts, o8: number, mobile: boolean): void {
  for (let i = 0; i < 8; i++) {
    const a = o8 + (i * Math.PI) / 4
    k.block(o.post, 0.24, o.postH, 0.24, Math.sin(a) * o.r, o.deckY, Math.cos(a) * o.r)
    const r = k.at(0, 0, 0, (i * Math.PI) / 4)
    r.box(o.cloth, o.panelW, 0.14, o.panelD, 0, o.panelY, o.panelR, 0, o.tilt)
    if (!mobile) r.box(o.post, o.panelW + 0.2, 0.16, 0.14, 0, o.panelY - 0.4, o.panelR + 0.92)
    p.neon.at(0, 0, 0, (i * Math.PI) / 4).box(o.lamp, o.panelW - 0.1, 0.07, 0.07, 0, o.panelY - 0.5, o.panelR + 0.86)
  }
}

/** 煤油灯柱：方木柱 + 横臂 + 吊灯（灯芯进 neon）+ 暖黄光晕（C3 夜：煤油灯暖黄 #FFB54A）。 */
export function keroseneLamp(p: Place, x: number, z: number, h: number, post: number, flame = 0xffb54a, s = 1): void {
  const k = p.k
  k.block(post, 0.16 * s, h, 0.16 * s, x, 0, z)
  k.box(post, 0.6 * s, 0.08 * s, 0.08 * s, x + 0.26 * s, h - 0.12 * s, z)
  k.box(0x2a2420, 0.26 * s, 0.06 * s, 0.26 * s, x + 0.5 * s, h - 0.26 * s, z)
  p.neon.box(flame, 0.2 * s, 0.32 * s, 0.2 * s, x + 0.5 * s, h - 0.48 * s, z)
  glow(p, x + 0.5 * s, h - 0.45 * s, z, flame, 1.1 * s)
}
