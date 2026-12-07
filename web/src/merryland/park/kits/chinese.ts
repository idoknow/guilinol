/**
 * 中式立面语法（L1 kit，R3 定稿 · R4 各区照抄结构）：参数化部件只画进调用方给的 Kit / Place，不 new 材质、不挂场景。
 *
 * - 屋顶：`roofGeo` 通用凹曲面坡顶（四坡 / 歇山 / 八角攒尖共用一个参数化曲面：檐口凹曲 t^1.4、翼角起翘 curl、翼角外伸 flare），
 *   上表面琉璃瓦（aPat tile-rows）+ 檐底（橘红 / 深红）+ 檐口封檐板，三件合批零材质切换。
 * - `xieshan` 歇山（正脊 + 鸱吻 + 山花）、`chongyan` 重檐（下檐裙 + 上层歇山）、`octPavilion` 八角亭、`louge` 多层楼阁、
 *   `jingshe` 精舍（白墙 + 灰石台基 + 深红木框大橱窗 + 橘褐瓦歇山）。
 * - 城防：`archRing` 白石券拱圈、`crenels` 方齿垛口、`balustrade` 汉白玉栏杆。
 * - 灯：`palaceLantern` 宫灯（灯体进 neon，白天红灯罩、入夜通透）、`lanternString` 跨街灯笼串（进 chase，aPhase 逐盏递增 = 夜间跑灯）。
 *
 * 夸张系数（ARCHITECTURE C3）由调用方乘进 overhang / curl / 匾额宽度；本文件不读片区卡，保持纯几何语法。
 */
import * as THREE from 'three'
import { PATTERN_INDEX } from '../core/types.ts'
import { glow, type Kit, type Place } from './legacy.ts'
import { WINDOW_GLASS } from '../style/night.ts'

type P2 = readonly [number, number]

// ── 凹曲坡顶曲面 ────────────────────────────────────────────────────────

export interface RoofShape {
  /** 檐口角点（局部 xz，闭合多边形，逆 / 顺时针皆可）。 */
  readonly eaves: readonly P2[]
  /** 与角点一一对应的脊点（四坡 = 正脊两端；攒尖 = 全部 (0,0)）。 */
  readonly ridges: readonly P2[]
  /** 檐口到脊高（米）。 */
  readonly h: number
  /** 翼角起翘（米，檐角处抬升量）。 */
  readonly curl: number
  /** 翼角沿对角外伸（米）。 */
  readonly flare: number
  /** 檐底厚度（米）。 */
  readonly thick: number
  /** 只做到 t ∈ [0, tMax]（重檐下檐裙 < 1）。 */
  readonly tMax?: number
  readonly rows?: number
  readonly cols?: number
}

const _a = new THREE.Vector3()
const _b = new THREE.Vector3()
const _n = new THREE.Vector3()

function pushTri(out: number[], a: readonly number[], b: readonly number[], c: readonly number[], want: readonly number[]): void {
  _a.set(b[0] - a[0], b[1] - a[1], b[2] - a[2])
  _b.set(c[0] - a[0], c[1] - a[1], c[2] - a[2])
  _n.crossVectors(_a, _b)
  if (_n.lengthSq() < 1e-10) return
  if (_n.x * want[0] + _n.y * want[1] + _n.z * want[2] >= 0) out.push(...a, ...b, ...c)
  else out.push(...a, ...c, ...b)
}

function geoOf(pos: number[]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.computeVertexNormals()
  return g
}

/** 坡顶三件：top（瓦面 + 封檐板）、under（檐底）。底面 y = 0 为檐口线。 */
export function roofGeo(s: RoofShape): { top: THREE.BufferGeometry; under: THREE.BufferGeometry } {
  const rows = s.rows ?? 3
  const cols = s.cols ?? 6
  const tMax = s.tMax ?? 1
  const n = s.eaves.length
  const top: number[] = []
  const under: number[] = []
  const vert = (i: number, u: number, t: number, drop: number): number[] => {
    const e0 = s.eaves[i]
    const e1 = s.eaves[(i + 1) % n]
    const r0 = s.ridges[i]
    const r1 = s.ridges[(i + 1) % n]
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
    x += (c[0] / cl) * s.flare * cn * fl
    z += (c[1] / cl) * s.flare * cn * fl
    const y = s.h * t ** 1.4 + s.curl * cn * fl - drop
    return [x, y, z]
  }
  for (let i = 0; i < n; i++) {
    const e0 = s.eaves[i]
    const e1 = s.eaves[(i + 1) % n]
    // 外法向（水平）：边中点离原点方向
    const ox = (e0[0] + e1[0]) / 2
    const oz = (e0[1] + e1[1]) / 2
    const out = [ox, 0, oz]
    for (let a = 0; a < cols; a++) {
      const u0 = a / cols
      const u1 = (a + 1) / cols
      for (let r = 0; r < rows; r++) {
        const t0 = (r / rows) * tMax
        const t1 = ((r + 1) / rows) * tMax
        const A = vert(i, u0, t0, 0), B = vert(i, u1, t0, 0), C = vert(i, u1, t1, 0), D = vert(i, u0, t1, 0)
        pushTri(top, A, B, C, [out[0] * 0.2, 1, out[2] * 0.2])
        pushTri(top, A, C, D, [out[0] * 0.2, 1, out[2] * 0.2])
        const a2 = vert(i, u0, t0, s.thick), b2 = vert(i, u1, t0, s.thick), c2 = vert(i, u1, t1, s.thick), d2 = vert(i, u0, t1, s.thick)
        pushTri(under, a2, b2, c2, [0, -1, 0])
        pushTri(under, a2, c2, d2, [0, -1, 0])
      }
      // 封檐板（檐口竖边）
      const A = vert(i, u0, 0, 0), B = vert(i, u1, 0, 0), C = vert(i, u1, 0, s.thick), D = vert(i, u0, 0, s.thick)
      pushTri(top, A, B, C, out)
      pushTri(top, A, C, D, out)
      if (tMax < 1) {
        // 下檐裙内沿收口（朝内，被上层墙体挡住大半，仍封住缝）
        const A2 = vert(i, u0, tMax, 0), B2 = vert(i, u1, tMax, 0), C2 = vert(i, u1, tMax, s.thick), D2 = vert(i, u0, tMax, s.thick)
        pushTri(top, A2, B2, C2, [-out[0], 0, -out[2]])
        pushTri(top, A2, C2, D2, [-out[0], 0, -out[2]])
      }
    }
  }
  return { top: geoOf(top), under: geoOf(under) }
}

/** 矩形四坡角点 / 脊点（w ≥ d 时正脊沿 x；ridge = 正脊长）。 */
export function hipShape(w: number, d: number, ridge: number): { eaves: P2[]; ridges: P2[] } {
  const x = w / 2
  const z = d / 2
  const r = Math.min(ridge, Math.max(0, w - d * 0.2)) / 2
  return {
    eaves: [[-x, z], [x, z], [x, -z], [-x, -z]],
    ridges: [[-r, 0], [r, 0], [r, 0], [-r, 0]],
  }
}

/** 正多边形攒尖角点（第一角在 +z 偏半格，与 cyl(seg, ry = π/seg) 对齐）。 */
export function polyShape(r: number, sides: number): { eaves: P2[]; ridges: P2[] } {
  const eaves: P2[] = []
  const ridges: P2[] = []
  for (let i = 0; i < sides; i++) {
    const a = ((i + 0.5) / sides) * Math.PI * 2
    eaves.push([Math.sin(a) * r, Math.cos(a) * r])
    ridges.push([0, 0])
  }
  return { eaves, ridges }
}

export interface RoofPaint {
  readonly tile: number
  readonly under: number
  /** 正脊 / 垂脊色。 */
  readonly ridge: number
}

/** 把坡顶画进 k（瓦面带 tile-rows 程序纹样）。y = 檐口高。 */
export function paintRoof(k: Kit, s: RoofShape, paint: RoofPaint, x: number, y: number, z: number, ry = 0): void {
  const { top, under } = roofGeo(s)
  const t = k.at(x, y, z, ry)
  t.pat = PATTERN_INDEX['tile-rows']
  t.geo(paint.tile, top)
  const u = k.at(x, y, z, ry)
  u.pat = 0
  u.geo(paint.under, under)
}

export interface HallRoof {
  readonly w: number
  readonly d: number
  readonly h: number
  /** 出檐（米，已乘夸张系数）。 */
  readonly overhang: number
  /** 翼角起翘（米，已乘夸张系数）。 */
  readonly curl: number
  readonly paint: RoofPaint
  /** 山花色（歇山两端三角板）。 */
  readonly gable?: number
  /** 鸱吻 / 宝顶色。 */
  readonly finial?: number
}

/** 歇山顶：凹曲四坡 + 正脊 + 鸱吻 + 两端山花（w × d 为墙身外包，出檐自动外扩）。y = 檐口高。 */
export function xieshan(k: Kit, o: HallRoof, x: number, y: number, z: number, ry = 0): void {
  const W = o.w + o.overhang * 2
  const D = o.d + o.overhang * 2
  const ridge = Math.max(0.6, W - D * 0.95)
  const hs = hipShape(W, D, ridge)
  paintRoof(k, { ...hs, h: o.h, curl: o.curl, flare: o.curl * 0.6, thick: Math.min(0.35, o.h * 0.12), rows: 3, cols: 6 }, o.paint, x, y, z, ry)
  const r = k.at(x, y, z, ry)
  const rl = ridge + 0.3
  r.box(o.paint.ridge, rl, 0.36, 0.34, 0, o.h + 0.1, 0)
  // 鸱吻：两端上翘卷尾
  const fin = o.finial ?? o.paint.ridge
  for (const e of [-1, 1]) {
    r.box(fin, 0.34, 0.75, 0.3, e * (rl / 2), o.h + 0.42, 0)
    r.box(fin, 0.42, 0.22, 0.3, e * (rl / 2 - 0.2), o.h + 0.86, 0, 0, 0, e * 0.6)
  }
  // 山花：两端竖三角（歇山上部的"厦两头"），落在两侧坡面约 0.45 高处
  if (o.gable !== undefined) {
    const gh = o.h * 0.5
    const gw = D * 0.42
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute([-gw / 2, 0, 0, gw / 2, 0, 0, 0, gh, 0], 3))
    g.computeVertexNormals()
    for (const e of [-1, 1]) {
      r.geo(o.gable, g.clone(), e * (ridge / 2 + 0.02), o.h - gh + 0.08, 0, e * Math.PI / 2)
    }
    g.dispose()
  }
}

export interface Storey {
  /** 墙身外包宽 × 深、墙高。 */
  readonly w: number
  readonly d: number
  readonly wallH: number
  readonly wall: number
}

/**
 * 重檐：下层墙身 + 下檐裙（tMax 0.5）+ 上层墙身（缩进）+ 上层歇山。返回总高。
 * 立面柱 / 窗由调用方按返回的层高补画。
 */
export function chongyan(k: Kit, lower: Storey, upper: Storey, o: Omit<HallRoof, 'w' | 'd'>, x: number, y: number, z: number, ry = 0): number {
  const b = k.at(x, y, z, ry)
  b.block(lower.wall, lower.w, lower.wallH, lower.d, 0, 0, 0)
  const W = lower.w + o.overhang * 2
  const D = lower.d + o.overhang * 2
  const hs = hipShape(W, D, Math.max(0.6, W - D))
  const skirtH = o.h * 0.9
  paintRoof(b, { ...hs, h: skirtH, curl: o.curl * 0.85, flare: o.curl * 0.5, thick: 0.28, tMax: 0.55, rows: 2, cols: 6 }, o.paint, 0, lower.wallH, 0)
  const y2 = lower.wallH + skirtH * 0.55 ** 1.4 - 0.15
  b.block(upper.wall, upper.w, upper.wallH, upper.d, 0, y2, 0)
  xieshan(b, { ...o, w: upper.w, d: upper.d }, 0, y2 + upper.wallH, 0)
  return y2 + upper.wallH + o.h + 0.5
}

/** 多层楼阁（三层墨绿琉璃瓦橘红檐底）：每层墙身 + 腰檐裙，顶层歇山。返回各层底高。 */
export function louge(k: Kit, storeys: readonly Storey[], o: Omit<HallRoof, 'w' | 'd'>, x: number, y: number, z: number, ry = 0): number[] {
  const b = k.at(x, y, z, ry)
  const ys: number[] = []
  let yy = 0
  storeys.forEach((s, i) => {
    ys.push(yy)
    b.block(s.wall, s.w, s.wallH, s.d, 0, yy, 0)
    const top = yy + s.wallH
    if (i === storeys.length - 1) {
      xieshan(b, { ...o, w: s.w, d: s.d }, 0, top, 0)
      return
    }
    const W = s.w + o.overhang * 2
    const D = s.d + o.overhang * 2
    const hs = hipShape(W, D, Math.max(0.6, W - D))
    const sh = o.h * 0.8
    paintRoof(b, { ...hs, h: sh, curl: o.curl * 0.8, flare: o.curl * 0.5, thick: 0.26, tMax: 0.5, rows: 2, cols: 6 }, o.paint, 0, top, 0)
    // 平座栏杆（上一层外沿）
    yy = top + sh * 0.5 ** 1.4 - 0.12
  })
  return ys
}

/** 八角亭顶（攒尖 / 双檐）：r = 檐口外接半径；返回顶高。 */
export function octRoof(k: Kit, r: number, h: number, curl: number, paint: RoofPaint, x: number, y: number, z: number, sides = 8, finial = 0xd9a53f): number {
  const ps = polyShape(r, sides)
  paintRoof(k, { ...ps, h, curl, flare: curl * 0.55, thick: 0.24, rows: 3, cols: 4 }, paint, x, y, z)
  const f = k.at(x, y + h, z)
  f.cyl(finial, 0.18, 0.08, 0.9, 6, 0, -0.1, 0)
  f.ball(finial, 0.26, 0, 1.0, 0, 8, 5)
  return y + h + 1.3
}

/** 八角亭（柱 + 坐凳栏 + 单 / 双檐攒尖）；返回局部顶高。 */
export function octPavilion(k: Kit, r: number, colH: number, column: number, paint: RoofPaint, curl: number, x: number, y: number, z: number, double = false): number {
  const b = k.at(x, y, z)
  b.cyl(0xd8d2c4, r + 0.3, r + 0.35, 0.4, 8, 0, 0, 0, Math.PI / 8)
  for (let i = 0; i < 8; i++) {
    const a = ((i + 0.5) / 8) * Math.PI * 2
    b.cyl(column, 0.16, 0.16, colH, 8, Math.sin(a) * r * 0.92, 0.4, Math.cos(a) * r * 0.92)
  }
  b.cyl(column, r * 0.95, r * 0.95, 0.3, 8, 0, colH + 0.25, 0, Math.PI / 8)
  if (!double) return octRoof(b, r * 1.35, r * 0.75, curl, paint, 0, colH + 0.55, 0)
  octRoof(b, r * 1.35, r * 0.4, curl * 0.8, paint, 0, colH + 0.55, 0)
  b.cyl(column, r * 0.6, r * 0.6, 0.9, 8, 0, colH + 0.55 + r * 0.32, 0, Math.PI / 8)
  return octRoof(b, r * 1.0, r * 0.62, curl, paint, 0, colH + 1.45 + r * 0.32, 0)
}

// ── 城防构件 ────────────────────────────────────────────────────────────

/** 白石券拱圈（半圆环，法线朝 ±z 两面）+ 两侧立枋；baseY 可向下延伸落地防斜坡悬空。 */
export function archRing(k: Kit, c: number, cx: number, r: number, spring: number, zFront: number, ring = 0.5, baseY = 0): void {
  const legH = spring - baseY
  const legY = (spring + baseY) / 2
  for (const f of [-1, 1]) {
    k.geo(c, new THREE.RingGeometry(r, r + ring, 12, 1, 0, Math.PI), cx, spring, f * zFront, f > 0 ? 0 : Math.PI)
    for (const e of [-1, 1]) k.box(c, ring, legH, 0.06, cx + e * (r + ring / 2), legY, f * zFront)
    // 拱心石（金）
    k.box(0xd9a53f, 0.42, 0.55, 0.08, cx, spring + r + ring * 0.5, f * (zFront + 0.02))
  }
}

/** 方齿垛口：沿局部 x 从 x0 到 x1，墙顶 y，齿宽 mw、齿高 mh、齿距 pitch。 */
export function crenels(k: Kit, c: number, x0: number, x1: number, y: number, z: number, depth = 0.5, mw = 0.8, mh = 0.9, pitch = 1.5): void {
  const n = Math.max(1, Math.floor((x1 - x0) / pitch))
  const span = n * pitch
  const s = (x0 + x1) / 2 - span / 2 + pitch / 2
  for (let i = 0; i < n; i++) k.block(c, mw, mh, depth, s + i * pitch, y, z)
}

/** 汉白玉栏杆：沿局部 x，柱距 pitch，柱头莲苞、寻杖 + 华板。 */
export function balustrade(k: Kit, c: number, x0: number, x1: number, y: number, z: number, h = 0.95, pitch = 1.6): void {
  const n = Math.max(1, Math.round((x1 - x0) / pitch))
  for (let i = 0; i <= n; i++) {
    const x = x0 + ((x1 - x0) * i) / n
    k.block(c, 0.2, h, 0.2, x, y, z)
    k.ball(c, 0.13, x, y + h + 0.06, z, 6, 4)
  }
  const len = x1 - x0
  const mx = (x0 + x1) / 2
  k.box(c, len, 0.1, 0.15, mx, y + h * 0.86, z)
  k.box(c, len, h * 0.45, 0.07, mx, y + h * 0.36, z)
  k.box(c, len + 0.2, 0.14, 0.3, mx, y + 0.07, z)
}

// ── 精舍 ────────────────────────────────────────────────────────────────

export interface JingsheOpts {
  readonly hw: number
  readonly hd: number
  readonly wallH: number
  readonly wall: number
  readonly tile: number
  readonly ridge: number
  readonly trim: number
  readonly under: number
  readonly overhang: number
  readonly curl: number
}

/** 精舍：灰石台基 + 白墙 + 深红木框大橱窗（夜间暖亮）+ 橘褐瓦歇山（翼角起翘）。正面 = 局部 +z。 */
export function jingshe(p: Place, o: JingsheOpts): void {
  const k = p.k
  const W = o.hw * 2
  const D = o.hd * 2
  const base = k.at()
  base.pat = PATTERN_INDEX.ashlar
  base.block(0x8e8a82, W + 0.5, 0.55, D + 0.5, 0, -0.15, 0)
  k.block(o.wall, W, o.wallH, D, 0, 0.4, 0)
  // 墙裙（青灰）+ 檐下额枋（深红）+ 角柱
  k.block(0x8a8f8c, W + 0.06, 0.7, D + 0.06, 0, 0.4, 0)
  k.box(o.trim, W + 0.1, 0.32, D + 0.1, 0, o.wallH + 0.24, 0)
  for (const ex of [-1, 1]) for (const ez of [-1, 1]) k.block(o.trim, 0.3, o.wallH, 0.3, ex * (o.hw - 0.05), 0.4, ez * (o.hd - 0.05))
  // 正面：中门 + 两侧大橱窗（深红框、暖色窗芯）
  const fz = o.hd + 0.04
  const winW = Math.max(1.2, (W - 2.6) / 2 - 0.5)
  for (const ex of [-1, 1]) {
    const cx = ex * (o.hw / 2 + 0.55)
    k.box(o.trim, winW + 0.28, 1.95, 0.12, cx, 0.4 + 0.75 + 0.98, fz)
    p.neon.box(WINDOW_GLASS, winW, 1.65, 0.06, cx, 0.4 + 0.75 + 0.98, fz + 0.05)
    // 窗棂（竖分）
    for (const m of [-1, 0, 1]) k.box(o.trim, 0.06, 1.65, 0.05, cx + (m * winW) / 3, 0.4 + 0.75 + 0.98, fz + 0.09)
  }
  k.box(o.trim, 1.7, 2.5, 0.12, 0, 0.4 + 1.25, fz)
  k.box(0x3a1c14, 1.4, 2.3, 0.06, 0, 0.4 + 1.15, fz + 0.06)
  // 侧窗（后侧一排小窗）
  for (const ez of [-1, 1]) p.neon.box(WINDOW_GLASS, 0.9, 0.9, 0.06, ez * (o.hw + 0.04), 0.4 + 1.9, 0, Math.PI / 2)
  xieshan(k, {
    w: W, d: D, h: Math.min(2.4, D * 0.38), overhang: o.overhang, curl: o.curl,
    paint: { tile: o.tile, under: o.under, ridge: o.ridge }, gable: o.trim, finial: o.ridge,
  }, 0, 0.4 + o.wallH + 0.4, 0)
  glow(p, 0, 0.4 + o.wallH + 0.1, o.hd + 0.8, 0xffd08a, 1.1)
}

// ── 灯 ──────────────────────────────────────────────────────────────────

/** 宫灯（六角，灯体进 neon：白天红绢灯罩，入夜透亮）。s = 尺寸系数（片区卡 灯笼 ×1.2）。 */
export function palaceLantern(p: Place, x: number, y: number, z: number, s = 1, color = 0xe8442e): void {
  const k = p.k
  k.cyl(0xd9a53f, 0.24 * s, 0.3 * s, 0.1 * s, 6, x, y + 0.36 * s, z)
  k.cyl(0xd9a53f, 0.3 * s, 0.22 * s, 0.1 * s, 6, x, y - 0.46 * s, z)
  p.neon.cyl(color, 0.34 * s, 0.34 * s, 0.72 * s, 6, x, y - 0.36 * s, z)
  k.box(0xc0302a, 0.05 * s, 0.4 * s, 0.05 * s, x, y - 0.7 * s, z)
  glow(p, x, y, z, 0xff8a50, 1.0 * s)
}

/**
 * 跨街灯笼串：a → c 悬链（下垂 sag），n 盏圆灯笼进 chase（aPhase 逐盏递增 → 夜间跑灯），线进实体桶。
 * 坐标为 Place 局部 (x, y, z)。
 */
export function lanternString(p: Place, a: readonly [number, number, number], c: readonly [number, number, number], n: number, sag: number, s = 1, colors: readonly number[] = [0xe8442e, 0xf2b23a]): void {
  const at = (t: number): THREE.Vector3 => new THREE.Vector3(
    a[0] + (c[0] - a[0]) * t,
    a[1] + (c[1] - a[1]) * t - sag * 4 * t * (1 - t),
    a[2] + (c[2] - a[2]) * t,
  )
  const seg = Math.max(4, n)
  let prev = at(0)
  for (let i = 1; i <= seg; i++) {
    const cur = at(i / seg)
    p.k.beam(0x3a2a20, prev, cur, 0.03)
    prev = cur
  }
  const ch = p.chase
  const ph = ch.phase
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n
    const v = at(t)
    ch.phase = i / n
    ch.ball(colors[i % colors.length], 0.2 * s, v.x, v.y - 0.24 * s, v.z, 6, 4, 1.25)
    p.k.box(0xd9a53f, 0.16 * s, 0.05 * s, 0.16 * s, v.x, v.y - 0.02 * s, v.z)
  }
  ch.phase = ph
}
