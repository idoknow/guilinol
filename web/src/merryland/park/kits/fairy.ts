/**
 * 童话糖果立面语法（L1 kit，R4 · 照 kits/chinese.ts 结构）：参数化部件只画进调用方给的 Kit / Place，不 new 材质、不挂场景。
 *
 * - 尖顶：`scaleSpire` 鱼鳞尖顶（aPat scales 程序鱼鳞 + 钟形外撇檐裙 + 金色宝顶），`bulbDome` 洋葱圆顶（车削轮廓）。
 * - 塔：`fairyTower` 童话圆塔（塔身上收 ×0.85、腰带、桌面档挑檐托石圈、卡通拱窗、鱼鳞尖顶）。
 * - 窗：`cartoonWindow` 卡通拱窗（粗框 ×1.4 = 全园最大窗框，拱顶半圆框 + 暖色窗芯 + 窗台）。
 * - 糖果：`candyColumn` 红白双螺旋糖果柱（螺旋色带是贴在柱面外 1.5 cm 的带状网格，比逐段叠圆柱省面）。
 * - 墙 / 饰：`wavyWall` 正弦波浪矮墙、`scallopTrim` 檐下扇贝挂边、`windmill` 风车（塔身 + 帽 + 四叶格栅帆）。
 *
 * 夸张系数（ARCHITECTURE C3 梦幻：尖顶高 ×1.5 · 塔身收细 ×0.85 · 糖果柱 ×1.3 · 卡通窗框 ×1.4）由调用方乘进参数；
 * 本文件只在 FAIRY_EXAGGERATION 里登记这四个系数供调用方引用，不读片区卡。颜色由调用方传入。
 */
import * as THREE from 'three'
import { PATTERN_INDEX } from '../core/types.ts'
import type { Kit, Place } from './legacy.ts'
import { MLD_LAND_TONES } from '../style/palette.ts'
import { WINDOW_GLASS } from '../style/night.ts'

/** C3 梦幻区夸张系数（单一出处；调用方乘进参数）。 */
export const FAIRY_EXAGGERATION = { spire: 1.5, taper: 0.85, candy: 1.3, frame: 1.4 } as const

/** 金色宝顶 / 星（与 legacy GOLD 同值；中性金，不属片区色板）。 */
const FINIAL = MLD_LAND_TONES.dream.gold

function withPat(k: Kit, pat: number, draw: () => void): void {
  const prev = k.pat
  k.pat = pat
  draw()
  k.pat = prev
}

function geoOf(pos: number[]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.computeVertexNormals()
  return g
}

// ── 尖顶 / 圆顶 ─────────────────────────────────────────────────────────

export interface SpireOpts {
  /** 檐口半径 / 尖顶高（已乘 ×1.5）。 */
  readonly r: number
  readonly h: number
  readonly seg: number
  readonly color: number
  /** 檐裙色（钟形外撇一圈，0 = 不画）。 */
  readonly skirt?: number
  /** 宝顶：'ball' 金球 / 'star' 金星 / 'none'。 */
  readonly finial?: 'ball' | 'star' | 'none'
}

/**
 * 鱼鳞尖顶：主锥 + 檐口外撇檐裙 + 宝顶。底面 y = 檐口。返回宝顶顶高。
 * skin 缺省：主锥 / 檐裙直接带 aPat scales 画进 k。
 * skin 给定（k 是不带纹样通道的常驻层，如乘坐设施静态桶）：k 只画素色剪影锥（远圈不消失），
 * 鱼鳞皮（半径 +1.5 %、带 aPat）与檐裙画进 skin（片区簇，近 / 中圈可见），近处皮盖住剪影。
 */
export function scaleSpire(k: Kit, o: SpireOpts, x: number, y: number, z: number, skin?: Kit): number {
  if (skin) {
    k.cone(o.color, o.r, o.h, o.seg, x, y, z, Math.PI / o.seg)
    withPat(skin, PATTERN_INDEX.scales, () => {
      skin.cone(o.color, o.r * 1.015, o.h * 1.005, o.seg, x, y, z, Math.PI / o.seg)
      if (o.skirt) skin.cyl(o.skirt, o.r * 1.14, o.r * 0.95, o.h * 0.1, o.seg, x, y - o.h * 0.06, z, Math.PI / o.seg, 0, 0, true)
    })
  } else {
    withPat(k, PATTERN_INDEX.scales, () => {
      k.cone(o.color, o.r, o.h, o.seg, x, y, z, Math.PI / o.seg)
      if (o.skirt) k.cyl(o.skirt, o.r * 1.14, o.r * 0.95, o.h * 0.1, o.seg, x, y - o.h * 0.06, z, Math.PI / o.seg, 0, 0, true)
    })
  }
  const top = y + o.h
  switch (o.finial ?? 'ball') {
    case 'ball':
      k.cyl(FINIAL, 0.06, 0.06, 0.5, 4, x, top - 0.1, z)
      k.ball(FINIAL, 0.22, x, top + 0.45, z, 6, 4)
      return top + 0.7
    case 'star': {
      k.cyl(FINIAL, 0.07, 0.07, 0.7, 4, x, top - 0.1, z)
      // 星：两块正交的扁菱形板（远看是星芒，近看不穿帮）
      for (const a of [0, Math.PI / 2]) k.box(FINIAL, 0.12, 0.62, 0.62, x, top + 0.95, z, a, Math.PI / 4, 0)
      return top + 1.4
    }
    default:
      return top
  }
}

/** 洋葱圆顶（车削）：底半径 r、高 h，最宽处 1.12 r 在 0.3 h，收尖到宝顶。底面 y。返回顶高。 */
export function bulbDome(k: Kit, r: number, h: number, color: number, seg: number, x: number, y: number, z: number): number {
  const prof = [
    new THREE.Vector2(r * 0.9, 0),
    new THREE.Vector2(r * 1.12, h * 0.3),
    new THREE.Vector2(r * 0.95, h * 0.55),
    new THREE.Vector2(r * 0.5, h * 0.8),
    new THREE.Vector2(r * 0.12, h * 0.95),
    new THREE.Vector2(0.001, h),
  ]
  k.geo(color, new THREE.LatheGeometry(prof, seg), x, y, z)
  k.ball(FINIAL, Math.max(0.18, r * 0.12), x, y + h + 0.1, z, 6, 4)
  return y + h + 0.3
}

// ── 塔 ──────────────────────────────────────────────────────────────────

export interface FairyTowerOpts {
  /** 塔底半径 / 塔身高。 */
  readonly r: number
  readonly h: number
  /** 塔顶半径 = r × taper（C3 ×0.85）。 */
  readonly taper: number
  readonly wall: number
  /** 腰带色 + 腰带中心高（相对塔底）。 */
  readonly belt: number
  readonly beltY: number
  /** 挑檐托石圈色（桌面档）。 */
  readonly corbel: number
  readonly spire: SpireOpts
  readonly seg: number
  /** 卡通窗：每圈几扇（0 = 不开窗）、窗高中心（相对塔底）、宽 × 高、框色。 */
  readonly windows?: { readonly n: number; readonly y: number; readonly w: number; readonly h: number; readonly frame: number; readonly a0?: number }
  readonly mobile: boolean
}

/**
 * 童话圆塔：塔身（上收）+ 腰带（常驻 core）+ 桌面档挑檐托石圈 + 鱼鳞尖顶（常驻 core）+ 卡通拱窗（细节进 k，窗芯进 neon）。
 * 塔身 / 腰带 / 托石圈顶底被尖顶与地面盖住 → 开口圆柱省盖。core ≠ k 且桌面档时鱼鳞皮画进 k（见 scaleSpire skin）。底面 y。返回宝顶顶高。
 */
export function fairyTower(core: Kit, k: Kit, p: Place, o: FairyTowerOpts, x: number, y: number, z: number): number {
  const rt = o.r * o.taper
  core.cyl(o.wall, o.r, rt, o.h, o.seg, x, y, z, 0, 0, 0, true)
  const rb = o.r + (rt - o.r) * (o.beltY / o.h)
  core.cyl(o.belt, rb + 0.12, rb + 0.12, 0.8, o.seg, x, y + o.beltY - 0.4, z, 0, 0, 0, true)
  if (!o.mobile) {
    k.cyl(o.corbel, rt + 0.1, rt + 0.3, 0.45, o.seg, x, y + o.h - 0.45, z, 0, 0, 0, true)
    k.cyl(o.corbel, rt + 0.3, rt + 0.3, 0.16, o.seg, x, y + o.h - 0.02, z)
  }
  const top = scaleSpire(core, o.spire, x, y + o.h, z, core === k || o.mobile ? undefined : k)
  const w = o.windows
  if (w && w.n > 0) {
    for (let i = 0; i < w.n; i++) {
      const a = (w.a0 ?? 0) + (i * Math.PI * 2) / w.n
      const rr = o.r + (rt - o.r) * (w.y / o.h) + 0.03
      cartoonWindow(p, k, x + Math.sin(a) * rr, y + w.y, z + Math.cos(a) * rr, w.w, w.h, a, w.frame, o.mobile)
    }
  }
  return top
}

// ── 窗 ──────────────────────────────────────────────────────────────────

/**
 * 卡通拱窗（法线朝局部 +z 旋 ry）：粗外框（框宽 0.18 × 1.4）+ 半圆拱顶框 + 暖色窗芯（neon，拱顶也亮）+ 窗台。
 * y = 窗芯矩形段中心；拱顶半径 = w / 2。移动档省拱顶框环、只留矩形框 + 窗芯。
 */
export function cartoonWindow(p: Place, k: Kit, x: number, y: number, z: number, w: number, h: number, ry: number, frame: number, mobile: boolean): void {
  const ft = 0.18 * FAIRY_EXAGGERATION.frame
  const f = k.at(x, y, z, ry)
  const n = p.neon.at(x, y, z, ry)
  const r = w / 2
  f.box(frame, w + ft * 2, h + ft, 0.12, 0, -ft / 2, 0)
  n.box(WINDOW_GLASS, w, h, 0.06, 0, 0, 0.05)
  n.geo(WINDOW_GLASS, new THREE.CircleGeometry(r, mobile ? 4 : 8, 0, Math.PI), 0, h / 2, 0.05)
  if (!mobile) f.geo(frame, new THREE.RingGeometry(r, r + ft, 8, 1, 0, Math.PI), 0, h / 2, 0.08)
  f.box(frame, w + ft * 2 + 0.2, 0.16, 0.32, 0, -h / 2 - ft, 0.1)
}

// ── 糖果柱 ──────────────────────────────────────────────────────────────

/** 螺旋色带网格：半径 r 圆柱外 1.5 cm、高 h、turns 圈、starts 条并行、带宽 band（竖向）。底面 y = 0。 */
function helixGeo(r: number, h: number, turns: number, starts: number, band: number, seg: number): THREE.BufferGeometry {
  const pos: number[] = []
  const n = Math.max(4, Math.round(turns * seg))
  const R = r + 0.015
  for (let s = 0; s < starts; s++) {
    const ph = (s / starts) * Math.PI * 2
    for (let i = 0; i < n; i++) {
      const t0 = i / n
      const t1 = (i + 1) / n
      const a0 = ph + t0 * turns * Math.PI * 2
      const a1 = ph + t1 * turns * Math.PI * 2
      const y0 = Math.max(0, Math.min(h, t0 * h))
      const y1 = Math.max(0, Math.min(h, t1 * h))
      const lo0 = Math.max(0, y0 - band / 2)
      const hi0 = Math.min(h, y0 + band / 2)
      const lo1 = Math.max(0, y1 - band / 2)
      const hi1 = Math.min(h, y1 + band / 2)
      const A = [Math.sin(a0) * R, lo0, Math.cos(a0) * R]
      const B = [Math.sin(a1) * R, lo1, Math.cos(a1) * R]
      const C = [Math.sin(a1) * R, hi1, Math.cos(a1) * R]
      const D = [Math.sin(a0) * R, hi0, Math.cos(a0) * R]
      // 外法向：sin / cos 顺角度增大 = 逆时针（俯视），A→B→C 朝外
      pos.push(...A, ...B, ...C, ...A, ...C, ...D)
    }
  }
  return geoOf(pos)
}

export interface CandyOpts {
  /** 柱半径 / 柱高（已乘 ×1.3）。 */
  readonly r: number
  readonly h: number
  readonly turns: number
  readonly base: number
  readonly stripe: number
  readonly seg: number
  /** 柱头球色（0 = 不画）。 */
  readonly cap?: number
}

/** 红白双螺旋糖果柱：白柱身 + 两条螺旋红带（带宽 = 螺距 × 0.22，红白约各半）+ 柱头糖球 + 柱础。底面 y。返回柱头顶高。 */
export function candyColumn(k: Kit, o: CandyOpts, x: number, y: number, z: number): number {
  k.cyl(o.base, o.r, o.r, o.h, o.seg, x, y, z, 0, 0, 0, true)
  const pitch = o.h / o.turns
  k.geo(o.stripe, helixGeo(o.r, o.h, o.turns, 2, pitch * 0.22, o.seg), x, y, z)
  k.cyl(o.stripe, o.r + 0.12, o.r + 0.16, 0.22, o.seg, x, y, z)
  if (!o.cap) return y + o.h
  k.ball(o.cap, o.r * 1.35, x, y + o.h + o.r * 0.9, z, o.seg, 5)
  return y + o.h + o.r * 2.2
}

// ── 墙 / 饰 ─────────────────────────────────────────────────────────────

/**
 * 正弦波浪矮墙：沿局部 x 从 x0 到 x1，中线 z，底 y = 0；墙顶 h0 + amp·sin，waves 个波峰，厚 thick。
 * 一张网格（正面 + 背面 + 顶面 + 两端）。
 */
export function wavyWall(k: Kit, c: number, x0: number, x1: number, z: number, h0: number, amp: number, waves: number, thick: number, seg: number): void {
  const pos: number[] = []
  const zf = z + thick / 2
  const zb = z - thick / 2
  const top = (u: number) => h0 + amp * (0.5 + 0.5 * Math.sin(u * waves * Math.PI * 2 - Math.PI / 2))
  for (let i = 0; i < seg; i++) {
    const u0 = i / seg
    const u1 = (i + 1) / seg
    const xa = x0 + (x1 - x0) * u0
    const xb = x0 + (x1 - x0) * u1
    const ya = top(u0)
    const yb = top(u1)
    // 正面（+z）
    pos.push(xa, 0, zf, xb, 0, zf, xb, yb, zf, xa, 0, zf, xb, yb, zf, xa, ya, zf)
    // 背面（−z）
    pos.push(xb, 0, zb, xa, 0, zb, xa, ya, zb, xb, 0, zb, xa, ya, zb, xb, yb, zb)
    // 顶面
    pos.push(xa, ya, zf, xb, yb, zf, xb, yb, zb, xa, ya, zf, xb, yb, zb, xa, ya, zb)
  }
  const ye0 = top(0)
  const ye1 = top(1)
  pos.push(x0, 0, zb, x0, 0, zf, x0, ye0, zf, x0, 0, zb, x0, ye0, zf, x0, ye0, zb)
  pos.push(x1, 0, zf, x1, 0, zb, x1, ye1, zb, x1, 0, zf, x1, ye1, zb, x1, ye1, zf)
  k.geo(c, geoOf(pos))
}

/** 檐下扇贝挂边：沿局部 x 从 x0 到 x1，挂在 y（半圆朝下）、z 面上；半径 r。法线朝 +z。 */
export function scallopTrim(k: Kit, c: number, x0: number, x1: number, y: number, z: number, r: number, mobile: boolean): void {
  const n = Math.max(2, Math.floor((x1 - x0) / (r * 2)))
  const step = (x1 - x0) / n
  for (let i = 0; i < n; i++) k.geo(c, new THREE.CircleGeometry(r, mobile ? 3 : 5, Math.PI, Math.PI), x0 + step * (i + 0.5), y, z)
}

export interface WindmillOpts {
  readonly r: number
  readonly h: number
  readonly body: number
  readonly cap: number
  readonly sail: number
  readonly hub: number
  /** 帆长（中心到帆尖）。 */
  readonly blade: number
  /** 帆面朝向（局部 ry）。 */
  readonly face: number
}

/** 风车：上收白塔身 + 红锥帽 + 四叶格栅帆（帆杆 + 帆框，桌面档加两道横档）+ 轮毂。底面 y。 */
export function windmill(k: Kit, o: WindmillOpts, x: number, y: number, z: number, mobile: boolean): void {
  const seg = mobile ? 6 : 8
  k.cyl(o.body, o.r, o.r * 0.78, o.h, seg, x, y, z)
  k.cone(o.cap, o.r * 1.15, o.r * 1.5, seg, x, y + o.h, z)
  const hy = y + o.h - o.r * 0.3
  const s = k.at(x + Math.sin(o.face) * o.r * 0.95, hy, z + Math.cos(o.face) * o.r * 0.95, o.face)
  s.ball(o.hub, 0.25, 0, 0, 0.1, 6, 4)
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + (i * Math.PI) / 2
    const b = s.at(0, 0, 0.14, 0, 0, a)
    b.box(o.hub, 0.1, o.blade, 0.08, 0, o.blade / 2, 0)
    b.box(o.sail, 0.55, o.blade * 0.72, 0.04, 0.32, o.blade * 0.6, 0)
    if (!mobile) for (const t of [0.42, 0.7]) b.box(o.hub, 0.62, 0.05, 0.06, 0.32, o.blade * t, 0.02)
  }
}
