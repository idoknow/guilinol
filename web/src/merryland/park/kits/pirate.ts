/**
 * 海盗港立面语法（L1 kit，R4 · 照 kits/chinese.ts 结构）：参数化部件只画进调用方给的 Kit / Place，不 new 材质、不挂场景。
 *
 * 认得出（实拍 05_pirate_village/official_pirate_02、baidu_verified_pirate_01）：卡通白石堡——粗壮白抹灰毛石墙（aPat ashlar 砖缝）、
 * 方齿垛口高低不齐、圆塔外挑托檐 + 绿松石尖顶（aPat scales 鱼鳞）、券门木门铁箍；港口餐厅——米白抹灰墙 + 深棕露明木构 +
 * 深棕陡坡顶（aPat wood）+ 百叶窗 + 船灯；黑褐层岩张口骷髅崖。
 *
 * - 城防：`keepBlock` 毛石墙体（台基 + 墙身 + 压顶 + 四边垛口）、`merlonLine` / `merlonRing` 直线 / 环形垛口、
 *   `fortTower` 圆塔（收分台基 + 托檐 + 女儿墙 + 环形垛口 + 箭窗 + 可选尖顶）、`archGate` 券门（门洞 + 木门 + 铁箍 + 券石 + 拱心石）、
 *   `archWindow` 券窗（窗芯进 neon，入夜暖亮）。
 * - 港屋：`steepGable` 陡坡双坡顶（瓦面木纹 + 山墙三角 + 搏风板 + 脊檩）、`halfTimber` 露明木构（柱 + 地栿 + 腰枋 + 檐枋 + 上段斜撑）、
 *   `shutterWindow` 百叶窗、`shipLantern` 船灯（灯罩进 neon）、`ropeSwag` 垂绳、`shipWheel` 舵轮。
 * - 岩：`skullCrag` 张口骷髅崖（分层棱面颅骨 + 骨白眉弓 / 颧骨 / 牙 + 眼窝 / 口腔琥珀微光）。
 *
 * 夸张系数（ARCHITECTURE C3：骷髅 ×1.2、船体 ×1.15、绳索 / 木桶 ×1.2）由调用方乘进尺寸；本文件不读片区卡，颜色全部由调用方传入。
 */
import * as THREE from 'three'
import { PATTERN_INDEX } from '../core/types.ts'
import { glow, rockGeo, triGeo, type Kit, type Place } from './legacy.ts'
import { WINDOW_GLASS } from '../style/night.ts'

const PI = Math.PI
const TAU = PI * 2

// ── 城防 ────────────────────────────────────────────────────────────────

/** 直线垛口：沿 (ax, az) → (bx, bz)，齿底 y；齿高按序号轻微起伏（卡通手作感，确定性）。 */
export function merlonLine(k: Kit, c: number, ax: number, az: number, bx: number, bz: number, y: number, mw = 0.8, mh = 0.85, depth = 0.5, pitch = 1.45): void {
  const L = Math.hypot(bx - ax, bz - az)
  const n = Math.max(1, Math.floor(L / pitch))
  const ry = Math.atan2(bx - ax, bz - az) - PI / 2
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n
    const h = mh * (1 + 0.12 * Math.sin(i * 2.3 + ax * 0.7))
    k.block(c, mw, h, depth, ax + (bx - ax) * t, y, az + (bz - az) * t, ry)
  }
}

/** 环形垛口：半径 r，齿底 y。 */
export function merlonRing(k: Kit, c: number, r: number, y: number, mw = 0.55, mh = 0.6, depth = 0.32): void {
  const n = Math.max(6, Math.round((TAU * r) / (mw * 2)))
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU
    k.block(c, mw, mh * (1 + 0.1 * Math.sin(i * 1.7)), depth, Math.sin(a) * r, y, Math.cos(a) * r, a)
  }
}

export interface KeepOpts {
  /** 墙身外包宽（x）× 深（z）× 高。 */
  readonly w: number
  readonly d: number
  readonly h: number
  readonly wall: number
  /** 压顶 / 垛口色（比墙亮一档）。 */
  readonly cap: number
  /** 台基色（比墙暗一档）。 */
  readonly plinth: number
  /** 要垛口的边：+z 前 / −z 后 / −x 左 / +x 右。 */
  readonly merlons?: readonly ('front' | 'back' | 'left' | 'right')[]
  /**
   * 移动档精简：不出台基与压顶（两者都是 ≥ 4 m 的体量件，会进远圈代理），只留墙身 + 垛口，
   * 远圈三角形与 legacy 单块墙体持平。
   */
  readonly lite?: boolean
}

/** 毛石墙体：台基 + 墙身（ashlar 砖缝）+ 压顶外挑 + 指定边的方齿垛口。返回垛口顶高。 */
export function keepBlock(k: Kit, o: KeepOpts, x: number, y: number, z: number, ry = 0): number {
  const t = k.at(x, y, z, ry)
  t.pat = PATTERN_INDEX.ashlar
  if (!o.lite) t.block(o.plinth, o.w + 0.4, 0.8, o.d + 0.4, 0, -0.1, 0)
  t.block(o.wall, o.w, o.h, o.d, 0, 0, 0)
  t.pat = 0
  if (!o.lite) t.box(o.cap, o.w + 0.26, 0.26, o.d + 0.26, 0, o.h + 0.05, 0)
  const sides = o.merlons ?? ['front', 'back', 'left', 'right']
  const X = o.w / 2 - 0.25
  const Z = o.d / 2 - 0.25
  const y0 = o.h + 0.18
  for (const s of sides) {
    if (s === 'front') merlonLine(t, o.cap, -X, Z, X, Z, y0)
    if (s === 'back') merlonLine(t, o.cap, -X, -Z, X, -Z, y0)
    if (s === 'left') merlonLine(t, o.cap, -X, -Z, -X, Z, y0)
    if (s === 'right') merlonLine(t, o.cap, X, -Z, X, Z, y0)
  }
  return o.h + 1.05
}

export interface FortTowerOpts {
  readonly r: number
  readonly h: number
  readonly wall: number
  readonly cap: number
  /** 箭窗 / 门洞深色。 */
  readonly dark: number
  /** 尖顶色（缺省 = 平顶垛口）。 */
  readonly spire?: number
  readonly spireH?: number
  readonly finial?: number
  readonly seg?: number
  /**
   * 移动档精简：不出收分台基 / 托檐 / 女儿墙三圈（直径都 ≥ 4 m，会进远圈代理），垛口直接落在塔身顶；
   * 远圈只剩塔身 + 尖顶，与 legacy roundTower 持平。
   */
  readonly lite?: boolean
}

/** 圆塔：收分台基 + 塔身（ashlar）+ 外挑托檐 + 女儿墙 + 环形垛口 + 两层错位箭窗 + 可选鱼鳞尖顶。返回局部顶高。 */
export function fortTower(k: Kit, o: FortTowerOpts, x: number, y: number, z: number): number {
  const seg = o.seg ?? 10
  const t = k.at(x, y, z)
  t.pat = PATTERN_INDEX.ashlar
  if (!o.lite) t.cyl(o.wall, o.r * 1.16, o.r, 1.3, seg, 0, -0.1, 0)
  t.cyl(o.wall, o.r, o.r, o.lite ? o.h + 1.0 : o.h, seg, 0, 0, 0)
  t.pat = 0
  // 托檐（外挑）+ 女儿墙 + 垛口
  if (!o.lite) {
    t.cyl(o.cap, o.r, o.r + 0.3, 0.45, seg, 0, o.h, 0)
    t.cyl(o.wall, o.r + 0.24, o.r + 0.24, 0.55, seg, 0, o.h + 0.45, 0)
  }
  merlonRing(t, o.cap, o.lite ? o.r - 0.12 : o.r + 0.1, o.h + 1.0)
  // 箭窗：两层错位
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * TAU + PI / 4
    const yy = i % 2 ? o.h * 0.72 : o.h * 0.42
    t.box(o.dark, 0.18, 0.9, 0.08, Math.sin(a) * (o.r + 0.01), yy, Math.cos(a) * (o.r + 0.01), a)
  }
  if (o.spire === undefined) return o.h + 1.6
  const sh = o.spireH ?? o.r * 2.4
  const s = k.at(x, y, z)
  s.pat = PATTERN_INDEX.scales
  s.cone(o.spire, o.r + 0.42, sh, seg, 0, o.h + 0.95, 0)
  s.pat = 0
  s.ball(o.finial ?? o.cap, 0.18, 0, o.h + 0.95 + sh + 0.12, 0, 6, 4)
  return o.h + 0.95 + sh + 0.3
}

export interface ArchGateOpts {
  /** 门洞净宽（半圆券直径）。 */
  readonly w: number
  /** 起拱高（券脚离地）。 */
  readonly spring: number
  readonly frame: number
  readonly door: number
  readonly dark: number
  /** 铁箍 / 门钉色。 */
  readonly iron: number
  /** 拱心石色。 */
  readonly key?: number
}

/** 券门：深色门洞 + 半圆券顶 + 竖板木门（铁箍两道）+ 券石环 + 门边立枋 + 拱心石。贴在局部 +z 面，(x, y, z) = 门洞底中点。 */
export function archGate(k: Kit, o: ArchGateOpts, x: number, y: number, z: number, ry = 0): void {
  const t = k.at(x, y, z, ry)
  const r = o.w / 2
  t.box(o.dark, o.w, o.spring, 0.06, 0, o.spring / 2, 0.02)
  t.geo(o.dark, new THREE.CircleGeometry(r, 10, 0, PI), 0, o.spring, 0.02)
  // 木门（竖板 + 两道铁箍）
  t.box(o.door, o.w - 0.16, o.spring - 0.06, 0.06, 0, (o.spring - 0.06) / 2, 0.06)
  const planks = Math.max(3, Math.round(o.w / 0.32))
  for (let i = 1; i < planks; i++) t.box(o.dark, 0.03, o.spring - 0.1, 0.04, -r + 0.08 + ((o.w - 0.16) * i) / planks, o.spring / 2, 0.1)
  for (const yy of [o.spring * 0.28, o.spring * 0.78]) t.box(o.iron, o.w - 0.1, 0.1, 0.05, 0, yy, 0.11)
  // 券石环 + 立枋 + 拱心石
  const ring = Math.max(0.28, o.w * 0.14)
  t.geo(o.frame, new THREE.RingGeometry(r, r + ring, 10, 1, 0, PI), 0, o.spring, 0.08)
  for (const e of [-1, 1]) t.box(o.frame, ring, o.spring, 0.12, e * (r + ring / 2), o.spring / 2, 0.06)
  t.box(o.key ?? o.frame, ring * 1.2, ring * 1.5, 0.16, 0, o.spring + r + ring * 0.5, 0.1)
}

/** 券窗（窗芯进 neon：白天暖玻璃，入夜透亮）+ 券框 + 窗台。(x, y, z) = 窗芯底中点，贴局部 +z 面。 */
export function archWindow(p: Place, x: number, y: number, z: number, w: number, h: number, frame: number, glass = WINDOW_GLASS, ry = 0): void {
  const n = p.neon.at(x, y, z, ry)
  n.box(glass, w, h, 0.06, 0, h / 2, 0.03)
  n.geo(glass, new THREE.CircleGeometry(w / 2, 8, 0, PI), 0, h, 0.03)
  const k = p.k.at(x, y, z, ry)
  k.geo(frame, new THREE.RingGeometry(w / 2, w / 2 + 0.12, 8, 1, 0, PI), 0, h, 0.07)
  for (const e of [-1, 1]) k.box(frame, 0.12, h, 0.1, e * (w / 2 + 0.06), h / 2, 0.05)
  k.box(frame, w + 0.36, 0.12, 0.22, 0, -0.04, 0.1)
}

// ── 港屋 ────────────────────────────────────────────────────────────────

export interface GableRoofOpts {
  /** 墙身外包：脊向长 w（局部 x）× 进深 d（局部 z）。 */
  readonly w: number
  readonly d: number
  /** 檐口到脊高（陡坡：h ≥ d / 2）。 */
  readonly h: number
  /** 出檐。 */
  readonly over: number
  readonly thick: number
  readonly roof: number
  readonly ridge: number
  readonly barge: number
  /** 山墙三角色（缺省不封）。 */
  readonly end?: number
  /** 移动档精简：不出搏风板（斜梁包围盒 ≈ 5 × 5 m，会被当成体量件进远圈代理）。 */
  readonly lite?: boolean
}

/** 陡坡双坡顶：两坡瓦面（aPat wood 木瓦）+ 两端山墙三角 + 四条搏风板 + 脊檩外伸。y = 檐口（墙顶）高。 */
export function steepGable(k: Kit, o: GableRoofOpts, x: number, y: number, z: number, ry = 0): void {
  const s = k.at(x, y, z, ry)
  const half = o.d / 2 + o.over
  const tilt = Math.atan2(o.h, o.d / 2)
  const len = half / Math.cos(tilt)
  const drop = half * Math.tan(tilt)
  const W = o.w + o.over * 2
  s.pat = PATTERN_INDEX.wood
  for (const side of [-1, 1]) s.box(o.roof, W, o.thick, len, 0, o.h - drop / 2 + o.thick / 2, (side * half) / 2, 0, side * tilt)
  s.pat = 0
  s.box(o.ridge, W + 0.4, 0.3, 0.34, 0, o.h + o.thick + 0.08, 0)
  if (o.end !== undefined) for (const e of [-1, 1]) s.geo(o.end, triGeo(o.d, o.h), (e * o.w) / 2, 0, 0, (e * PI) / 2)
  // 搏风板：沿两端山墙斜边
  if (o.lite) return
  const ey = o.h - drop
  for (const e of [-1, 1]) {
    const bx = e * (o.w / 2 + o.over - 0.05)
    for (const side of [-1, 1]) {
      s.beam(o.barge, new THREE.Vector3(bx, ey + o.thick, side * half), new THREE.Vector3(bx, o.h + o.thick + 0.06, 0), 0.16, 0.3)
    }
  }
}

/**
 * 露明木构（贴局部 +z 面 z）：立柱（跳过 skip 区间）+ 地栿 / 腰枋 / 檐枋 + 腰枋以上每开间一对八字斜撑。
 * 墙面从 y0 起高 h，腰枋在 y0 + girt。
 */
export function halfTimber(k: Kit, c: number, w: number, h: number, girt: number, y0: number, z: number, bays: number, skip: readonly number[] = []): void {
  const x0 = -w / 2
  const bw = w / bays
  for (let i = 0; i <= bays; i++) k.box(c, 0.22, h, 0.1, x0 + i * bw, y0 + h / 2, z)
  for (const yy of [0.1, girt, h - 0.1]) k.box(c, w + 0.1, 0.18, 0.1, 0, y0 + yy, z)
  for (let i = 0; i < bays; i++) {
    if (skip.includes(i)) continue
    const a = x0 + i * bw + 0.1
    const b = x0 + (i + 1) * bw - 0.1
    const m = (a + b) / 2
    const ya = y0 + girt + 0.08
    const yb = y0 + h - 0.18
    k.beam(c, new THREE.Vector3(a, ya, z + 0.01), new THREE.Vector3(m - 0.05, yb, z + 0.01), 0.14, 0.08)
    k.beam(c, new THREE.Vector3(b, ya, z + 0.01), new THREE.Vector3(m + 0.05, yb, z + 0.01), 0.14, 0.08)
  }
}

/** 百叶窗：窗芯进 neon（入夜暖亮）+ 深框 + 窗台 + 两扇外开百叶（贴墙）。(x, y, z) = 窗心，贴局部 +z 面。 */
export function shutterWindow(p: Place, x: number, y: number, z: number, w: number, h: number, frame: number, shutter: number, glass = WINDOW_GLASS, ry = 0): void {
  const k = p.k.at(x, y, z, ry)
  k.box(frame, w + 0.18, h + 0.18, 0.06, 0, 0, 0.02)
  p.neon.at(x, y, z, ry).box(glass, w, h, 0.05, 0, 0, 0.05)
  k.box(frame, 0.05, h, 0.06, 0, 0, 0.08)
  k.box(frame, w + 0.4, 0.1, 0.22, 0, -h / 2 - 0.1, 0.1)
  for (const e of [-1, 1]) {
    k.box(shutter, w / 2, h + 0.06, 0.05, e * (w * 0.75 + 0.12), 0, 0.05)
    k.box(frame, w / 2 - 0.06, 0.05, 0.04, e * (w * 0.75 + 0.12), 0, 0.09)
  }
}

/**
 * 船灯：墙上铁臂 + 灯顶小锥 + 灯罩（neon）+ 灯底，入夜光晕。(x, y, z) = 灯心；臂向局部 −z 伸回墙。s = 尺寸系数。
 * lite（移动档）：灯罩改方盒、不出光晕（neon 是全园常驻桶，每个三角形每个机位都算）。
 */
export function shipLantern(p: Place, x: number, y: number, z: number, s: number, iron: number, light: number, arm = 0.45, lite = false): void {
  const k = p.k
  k.box(iron, 0.06 * s, 0.06 * s, arm, x, y + 0.42 * s, z - arm / 2)
  k.box(iron, 0.04 * s, 0.14 * s, 0.04 * s, x, y + 0.35 * s, z)
  k.cone(iron, 0.2 * s, 0.2 * s, 6, x, y + 0.22 * s, z)
  if (lite) p.neon.box(light, 0.26 * s, 0.38 * s, 0.26 * s, x, y + 0.02 * s, z)
  else p.neon.cyl(light, 0.13 * s, 0.15 * s, 0.38 * s, 6, x, y - 0.17 * s, z)
  k.cyl(iron, 0.17 * s, 0.12 * s, 0.08 * s, 6, x, y - 0.25 * s, z)
  if (!lite) glow(p, x, y, z + 0.05, light, 0.9 * s)
}

/** 垂绳：a → c 悬链（下垂 sag），n 段方柱（C3 绳索 ×1.2 由调用方乘进 thick）。 */
export function ropeSwag(k: Kit, c: number, a: readonly [number, number, number], b: readonly [number, number, number], sag: number, n = 6, thick = 0.06): void {
  let prev = new THREE.Vector3(...a)
  for (let i = 1; i <= n; i++) {
    const t = i / n
    const cur = new THREE.Vector3(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - sag * 4 * t * (1 - t), a[2] + (b[2] - a[2]) * t)
    k.beam(c, prev, cur, thick)
    prev = cur
  }
}

/** 舵轮（贴局部 +z 面）：轮圈 + 轮毂 + 8 根外伸把手辐条。 */
export function shipWheel(k: Kit, c: number, r: number, x: number, y: number, z: number, ry = 0): void {
  const t = k.at(x, y, z, ry)
  t.geo(c, new THREE.TorusGeometry(r, r * 0.08, 3, 12), 0, 0, 0)
  t.cyl(c, r * 0.18, r * 0.18, r * 0.2, 8, 0, 0, -r * 0.1, 0, PI / 2)
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU
    t.box(c, r * 0.07, r * 1.36, r * 0.07, Math.sin(a) * r * 0.68, Math.cos(a) * r * 0.68, 0, 0, 0, -a)
  }
}

// ── 骷髅崖 ──────────────────────────────────────────────────────────────

export interface SkullPaint {
  /** 层理（自下而上循环）。 */
  readonly strata: readonly number[]
  /** 外凸岩檐 / 坡脚扁岩。 */
  readonly ledge: number
  readonly bone: number
  readonly hollow: number
  /** 眼窝 / 口腔深处微光。 */
  readonly ember: number
}

/** neon 球分段：桌面同 legacy（8 × 6），移动档 6 × 4（neon 全园常驻，三只微光球省约 130 三角形）。 */
const emberSeg = (lite: boolean): readonly [number, number] => (lite ? [6, 4] : [8, 6])

/**
 * 张口骷髅崖：分层棱面颅骨 + 下颌、背侧三道岩檐、坡脚碎岩、骨白眉弓 / 颧骨 / 鼻梁 / 鼻腔三角 / 上下齿、
 * 眼窝深腔 + 琥珀微光（neon + glow）、口腔深色 + 微光。正脸 = 局部 +z。s = 整体尺度（C3 骷髅 ×1.2 已在原尺寸里）。
 */
export function skullCrag(p: Place, o: SkullPaint, lite = false): void {
  const k = p.k
  const [sw, sh] = emberSeg(lite)
  const rock = (seed: number, sx: number, sy: number, sz: number, x: number, y: number, z: number, c?: number, ry = 0, rz = 0): void =>
    k.geo(c ?? 0xffffff, rockGeo(1, seed, sx, sy, sz, c === undefined ? { pal: o.strata, band: 0.72, y0: y } : { jit: 0.12 }), x, y, z, ry, 0, rz)
  // 颅骨 + 下颌（分层棱面）
  rock(1, 5.4, 4.9, 5.0, 0, 6.8, -0.4)
  rock(2, 4.4, 1.7, 4.0, 0, 1.6, 0.8)
  // 背侧 / 两侧外凸岩檐（压在颅骨后半，正脸不露）
  for (const [y, sx, sz, z, seed] of [[4.5, 6.0, 5.2, -1.7, 3], [7.4, 5.9, 5.0, -1.9, 4], [9.6, 4.9, 4.2, -1.6, 5]] as const) rock(seed, sx, 0.36, sz, 0, y, z, o.ledge)
  // 坡脚碎岩
  for (const [x, z, r, seed] of [[-5.2, 2, 2.4, 6], [5.4, 1.8, 2.6, 7], [-4.4, -3.6, 2.8, 8], [4.6, -3.8, 2.6, 9]] as const) rock(seed, r, r * 0.72, r * 0.9, x, 1.0, z)
  for (const [x, z, seed] of [[-6.6, -0.6, 10], [6.8, -0.8, 11]] as const) rock(seed, 1.6, 0.42, 1.3, x, 0.3, z, o.ledge)
  for (const e of [-1, 1]) {
    // 眉弓（外端略下垂）+ 颧骨
    rock(12 + e, 1.75, 0.5, 0.85, e * 1.95, 8.2, 4.1, o.bone, 0, -0.15 * e)
    rock(14 + e, 1.25, 0.55, 0.8, e * 2.6, 5.5, 4.0, o.bone, 0, 0.35 * e)
    // 眼窝：深色凹腔（比骨白眶缘后缩）+ 深处一点琥珀微光
    k.geo(o.hollow, rockGeo(1, 16 + e, 1.3, 1.15, 0.45, { jit: 0.08 }), e * 1.95, 6.75, 4.1)
    p.neon.ball(o.ember, 0.42, e * 1.95, 6.6, 4.42, sw, sh, 0.85, 1, 0.35)
    glow(p, e * 1.95, 6.6, 5.3, o.ember, 0.8)
  }
  rock(18, 0.55, 0.45, 0.5, 0, 7.95, 4.5, o.bone)
  // 鼻腔：骨白三角框 + 深色三角孔（3 段圆锥转 π 让平面朝前）
  k.cone(o.bone, 0.82, 1.45, 3, 0, 4.7, 4.38, PI)
  k.cone(o.hollow, 0.56, 1.12, 3, 0, 4.78, 4.58, PI)
  // 张口：上颌骨白横梁 + 上下齿 + 深色口腔 + 口腔琥珀微光
  k.geo(o.hollow, rockGeo(1, 19, 2.7, 1.0, 1.1, { jit: 0.06 }), 0, 3.05, 3.85)
  rock(20, 2.4, 0.32, 0.62, 0, 4.2, 4.18, o.bone)
  rock(21, 2.2, 0.34, 0.6, 0, 1.92, 4.32, o.bone)
  const front = (x: number, y: number): number => 3.85 + 1.1 * Math.sqrt(Math.max(0, 1 - (x / 2.7) ** 2 - (y - 3.05) ** 2)) + 0.12
  for (let i = 0; i < 6; i++) {
    const x = -1.75 + i * 0.7
    k.box(o.bone, 0.5, 0.62, 0.36, x, 3.72, front(x, 3.72), x * 0.28)
  }
  for (let i = 0; i < 5; i++) {
    const x = -1.4 + i * 0.7
    k.box(o.bone, 0.48, 0.55, 0.36, x, 2.45, front(x, 2.45), x * 0.28)
  }
  p.neon.ball(o.ember, 1.3, 0, 3.04, 4.72, sw, sh, 0.24, 1, 0.23)
  glow(p, 0, 3.05, 5.6, o.ember, 1.1)
}
