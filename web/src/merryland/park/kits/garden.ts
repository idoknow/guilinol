/**
 * 园林立面语法（L1 kit，R4 B3 · 结构照 kits/chinese.ts）：湖岸园林 + 侗族廊桥家族（曼佗罗园 · 灵湖）。
 * 屋面曲线全部复用 chinese.ts 的 roofGeo / paintRoof / hipShape（chinese.ts 为 R3 定稿只读，这里只组合），本文件只加园林特有部件：
 * - `tieredHall` 多重檐方阁（福满云天）：每层白墙 + 炭黑圆柱回廊（角柱不重复）+ 凹曲腰檐裙（黑瓦、翼角起翘）
 *   + 顶层四角攒尖 + 金宝顶或歇山（调 chinese.xieshan）；首层正中可开红门；上层墙 / 柱下探进腰檐裙（不露缝）；
 *   桌面档加原木平座栏、首层花格窗棂。
 * - `squarePavilion` 门楣小亭（堡门双亭）：墙块 + 凹曲小四坡。
 * - `stoneLantern` 石灯笼（凹曲四角攒尖笠石）、`meirenkao` 美人靠、`bambooFence` 竹篱：C3 路边带三件。
 * - `redLantern` 红挂灯（neon 灯体 + 金箍 + 穗，C3 挂灯 ×1.3）、`lanternPost` 挑臂挂灯柱、`lanternMast` 码头方灯笼杆。
 * - `pebbleFence` 卵石柱木栏（码头登船口可留空）。
 * 夸张系数（C3：侗桥亭檐 ×1.3、挂灯 ×1.3，其余克制）由调用方乘进参数；色值全部由调用方传入（缺省值只作兜底）。
 */
import { hipShape, paintRoof, xieshan, type RoofPaint } from './chinese.ts'
import { glow, win, type Kit, type Place } from './legacy.ts'

/** 兜底色：金箍 / 宝顶、深色木、挂灯红。 */
const GOLD = 0xd9a53f
const DARK_WOOD = 0x3a2a20
const LANTERN = 0xff4a30

// ── 多重檐方阁 ───────────────────────────────────────────────────────────

export interface HallTier {
  /** 柱网外包边长（米）；墙身 = w − 1.2。 */
  readonly w: number
  /** 层底高（相对台基顶）。 */
  readonly y: number
  /** 层高（墙 / 柱高）。 */
  readonly h: number
}

export interface TieredHallOpts {
  readonly tiers: readonly HallTier[]
  /** 台基顶高（局部）。 */
  readonly base: number
  readonly wall: number
  readonly column: number
  readonly paint: RoofPaint
  /** 出檐（米，柱网外再挑出；已乘夸张系数）。 */
  readonly overhang: number
  /** 翼角起翘（米）。 */
  readonly curl: number
  /** 顶层攒尖高（米）。 */
  readonly topH: number
  readonly finial?: number
  /** 平座栏色（桌面档；缺省不画）。 */
  readonly rail?: number
  /** 窗棂色（桌面档；缺省不画）。 */
  readonly lattice?: number
  /** 顶层屋面：pyramid = 四角攒尖 + 宝顶；xieshan = 歇山（正脊 + 鸱吻 + 山花，调 chinese.xieshan）。缺省 pyramid。 */
  readonly top?: 'pyramid' | 'xieshan'
  /** 歇山山花色。 */
  readonly gable?: number
  /** 首层正中红门色（缺省：正中仍是窗）。 */
  readonly door?: number
  /** 近圈细节档（桌面）。 */
  readonly near: boolean
}

/**
 * 多重檐方阁：每层白墙 + 炭黑圆柱回廊 + 腰檐裙（tMax 0.55，内口被上层墙压住）+ 顶层四角攒尖 + 宝顶；正面（局部 +z）每层三扇窗。
 * 返回各层的 { y0, y1, z }（墙底 / 墙顶 / 正面柱列外沿），供调用方挂匾。
 */
export function tieredHall(p: Place, o: TieredHallOpts): { y0: number; y1: number; zf: number }[] {
  const k = p.k
  const out: { y0: number; y1: number; zf: number }[] = []
  const rows = o.near ? 2 : 1
  const cols = o.near ? 4 : 3
  o.tiers.forEach((t, i) => {
    const y0 = o.base + t.y
    const y1 = y0 + t.h
    // 上层墙 / 柱下探 0.35 m 进下层腰檐裙，斜看不露缝
    const drop = i > 0 ? 0.35 : 0
    const ww = t.w - 1.2
    k.block(o.wall, ww, t.h + drop, ww, 0, y0 - drop, 0)
    // 柱网：四角 + 每边两根中柱（不重复角柱）
    const c = t.w / 2 - 0.5
    const xs = [-c, -c / 3, c / 3, c]
    for (const x of xs) for (const z of [-c, c]) k.cyl(o.column, 0.24, 0.24, t.h + drop, 8, x, y0 - drop, z)
    for (const x of [-c, c]) for (const z of [-c / 3, c / 3]) k.cyl(o.column, 0.24, 0.24, t.h + drop, 8, x, y0 - drop, z)
    // 正面三扇窗（窗光进 neon）+ 桌面档花格窗棂
    const zf = ww / 2 + 0.03
    for (let j = 0; j < 3; j++) {
      const x = -(ww - 2.4) / 2 + (j * (ww - 2.4)) / 2
      const wy = y0 + t.h * 0.5
      if (i === 0 && j === 1 && o.door !== undefined) {
        // 首层正中红门（双扇 + 门楣），门在墙面上、柱列内
        const dh = Math.min(2.7, t.h * 0.66)
        k.block(o.door, 1.7, dh, 0.08, 0, y0, zf)
        k.box(o.column, 1.95, 0.16, 0.12, 0, y0 + dh + 0.08, zf + 0.02)
        k.box(o.column, 0.05, dh, 0.1, 0, y0 + dh / 2, zf + 0.03)
        continue
      }
      win(p, x, wy, zf, 0.9, t.h * 0.45)
      if (o.near && o.lattice !== undefined && i === 0) {
        k.box(o.lattice, 1.1, 0.08, 0.06, x, wy + t.h * 0.225, zf + 0.04)
        k.box(o.lattice, 1.1, 0.08, 0.06, x, wy - t.h * 0.225, zf + 0.04)
        k.box(o.lattice, 0.05, t.h * 0.45, 0.06, x, wy, zf + 0.05)
        k.box(o.lattice, 0.9, 0.05, 0.06, x, wy, zf + 0.05)
      }
    }
    // 平座栏（上层，桌面档）：柱列外一圈原木矮栏，下探进腰檐裙
    if (o.near && o.rail !== undefined && i > 0) {
      const rr = c + 0.32
      for (const [x, z, w, d] of [[0, rr, rr * 2, 0.1], [0, -rr, rr * 2, 0.1], [rr, 0, 0.1, rr * 2], [-rr, 0, 0.1, rr * 2]] as const) {
        k.block(o.rail, w, 0.55 + drop, d, x, y0 - drop, z)
        k.block(o.rail, w + (d > w ? 0.08 : 0.12), 0.08, d + (d > w ? 0.12 : 0.08), x, y0 + 0.55, z)
      }
    }
    const W = t.w + o.overhang * 2
    if (i < o.tiers.length - 1) {
      // 腰檐裙：四角凹曲、翼角起翘，只做到 t = 0.55（内口 < 上层墙半宽）
      paintRoof(k, { ...hipShape(W, W, 0), h: 2.4, curl: o.curl * 0.85, flare: o.curl * 0.5, thick: 0.26, tMax: 0.55, rows, cols }, o.paint, 0, y1, 0)
    } else if (o.top === 'xieshan') {
      // 顶层歇山：方形墙身上做横长屋面（w 放宽、d 收窄），让正脊读得出来；正脊平行正面
      xieshan(k, { w: t.w + 0.8, d: t.w - 0.4, h: o.topH, overhang: o.overhang, curl: o.curl, paint: o.paint, gable: o.gable, finial: o.paint.ridge }, 0, y1, 0)
    } else {
      // 顶层四角攒尖 + 宝顶
      paintRoof(k, { ...hipShape(W, W, 0), h: o.topH, curl: o.curl, flare: o.curl * 0.6, thick: 0.28, rows: rows + 1, cols }, o.paint, 0, y1, 0)
      const f = o.finial ?? GOLD
      k.cyl(f, 0.2, 0.09, 0.9, 6, 0, y1 + o.topH - 0.15, 0)
      k.ball(f, 0.3, 0, y1 + o.topH + 0.95, 0, 6, 4)
    }
    out.push({ y0, y1, zf: c + 0.24 })
  })
  return out
}

/** 门楣小亭：墙块 + 凹曲小四坡（ridge 正脊长）。y = 亭底高；返回顶高。 */
export function squarePavilion(k: Kit, wall: number, paint: RoofPaint, w: number, d: number, h: number, roofW: number, roofD: number, roofH: number, ridge: number, curl: number, x: number, y: number, z: number, near: boolean): number {
  k.block(wall, w, h, d, x, y, z)
  paintRoof(k, { ...hipShape(roofW, roofD, ridge), h: roofH, curl, flare: curl * 0.6, thick: 0.12, rows: near ? 2 : 1, cols: near ? 3 : 2 }, paint, x, y + h, z)
  return y + h + roofH
}

// ── 路边带三件（C3：石灯笼、美人靠、竹篱） ───────────────────────────────

export interface StoneLanternOpts {
  readonly stone: number
  readonly stoneDark: number
  /** 火袋暖光（neon）。 */
  readonly fire: number
  readonly near: boolean
}

/** 石灯笼：台座 + 柱 + 中台 + 四柱火袋（暖光）+ 凹曲四角攒尖笠石（翼角微翘）+ 宝珠。 */
export function stoneLantern(p: Place, o: StoneLanternOpts): void {
  const k = p.k
  k.block(o.stoneDark, 0.75, 0.18, 0.75, 0, 0, 0)
  k.cyl(o.stone, 0.16, 0.14, 0.62, 8, 0, 0.18, 0)
  k.block(o.stone, 0.62, 0.1, 0.62, 0, 0.8, 0)
  for (const [x, z] of [[-0.22, -0.22], [0.22, -0.22], [-0.22, 0.22], [0.22, 0.22]] as const) k.block(o.stone, 0.1, 0.42, 0.1, x, 0.9, z)
  p.neon.block(o.fire, 0.34, 0.34, 0.34, 0, 0.94, 0)
  paintRoof(k, { ...hipShape(0.95, 0.95, 0), h: 0.34, curl: 0.07, flare: 0.05, thick: 0.08, rows: 1, cols: o.near ? 2 : 1 }, { tile: o.stoneDark, under: o.stone, ridge: o.stoneDark }, 0, 1.32, 0)
  k.ball(o.stone, 0.1, 0, 1.74, 0, 6, 4)
  glow(p, 0, 1.1, 0, 0xffb060, 0.6)
}

/** 美人靠：原木坐凳 + 外倾弧背（侗桥长廊同款），局部 +z 朝路。 */
export function meirenkao(p: Place, log: number): void {
  const k = p.k
  k.box(log, 2.0, 0.1, 0.46, 0, 0.46, 0)
  for (const x of [-0.85, 0.85]) k.block(log, 0.12, 0.41, 0.4, x, 0, 0)
  for (let i = 0; i < 9; i++) k.box(log, 0.06, 0.62, 0.04, -0.8 + i * 0.2, 0.78, -0.3, 0, -0.38)
  k.box(log, 2.0, 0.08, 0.1, 0, 1.06, -0.42)
}

/** 竹篱：竹竿一排 + 两道横档 + 扎绳。 */
export function bambooFence(p: Place, bamboo: number, batten: number, tie: number): void {
  const k = p.k
  for (let i = 0; i <= 8; i++) k.cyl(bamboo, 0.045, 0.04, 1.05 + (i % 2) * 0.12, 5, -1.4 + i * 0.35, 0, 0)
  for (const y of [0.35, 0.85]) k.box(batten, 2.9, 0.05, 0.05, 0, y, 0.05)
  for (let i = 0; i <= 8; i += 2) k.box(tie, 0.09, 0.06, 0.09, -1.4 + i * 0.35, 0.85, 0.05)
}

// ── 灯 ──────────────────────────────────────────────────────────────────

/** 红挂灯（C3 挂灯 ×1.3 由 s 传入）：neon 圆灯体 + 上下金箍 + 下穗；(x, y, z) = 灯心（Place 局部）。 */
export function redLantern(p: Place, x: number, y: number, z: number, s = 1.3, color = LANTERN, gold = GOLD): void {
  p.neon.ball(color, 0.246 * s, x, y, z, 8, 6, 1.3)
  for (const dy of [-0.44, 0.42]) p.neon.cyl(gold, 0.13 * s, 0.13 * s, 0.06, 6, x, y + dy * (s / 1.3), z)
  p.k.box(color, 0.05, 0.3, 0.05, x, y - 0.63 * (s / 1.3), z)
  glow(p, x, y, z, color, 0.9 * s)
}

/** 挑臂挂灯柱：深色木柱 + 挑臂 + 吊绳 + 红挂灯（局部 +z 挑出）。 */
export function lanternPost(p: Place, s = 1.3, wood = DARK_WOOD, color = LANTERN): void {
  const k = p.k
  k.cyl(wood, 0.09, 0.08, 2.9, 6, 0, 0, 0)
  k.box(wood, 0.08, 0.08, 0.7, 0, 2.8, 0.3)
  k.cyl(0x1f1f22, 0.015, 0.015, 0.25, 4, 0, 2.55, 0.6)
  redLantern(p, 0, 2.18, 0.6, s, color)
}

/** 码头方灯笼杆：细柱 + 横担 + 方灯笼（neon）+ 暖光。(lx, lz) 为 Place 局部，y0 = 台面高。 */
export function lanternMast(p: Place, lx: number, lz: number, y0 = 0, pole = 0x2a2a2c, color = LANTERN): void {
  p.k.cyl(pole, 0.08, 0.08, 2.4, 6, lx, y0, lz)
  p.k.box(pole, 0.5, 0.05, 0.05, lx, y0 + 2.38, lz)
  p.neon.box(color, 0.42, 0.56, 0.42, lx, y0 + 2.5, lz)
  glow(p, lx, y0 + 2.45, lz, 0xff6a40, 1.17)
}

// ── 栏 ──────────────────────────────────────────────────────────────────

export interface PebbleFenceTone {
  readonly pebble: number
  readonly cap: number
  readonly rail: number
}

/** 卵石柱 + 两道木横栏（沿局部 x，lz 处；skip(lx) 为真的段留空作登船 / 跳板口）。 */
export function pebbleFence(k: Kit, tone: PebbleFenceTone, x0: number, x1: number, lz: number, skip: (lx: number) => boolean): void {
  const n = Math.max(1, Math.round((x1 - x0) / 2.3))
  const step = (x1 - x0) / n
  for (let i = 0; i <= n; i++) {
    const lx = x0 + i * step
    if (skip(lx)) continue
    k.block(tone.pebble, 0.42, 0.92, 0.42, lx, 0, lz)
    k.block(tone.cap, 0.52, 0.08, 0.52, lx, 0.92, lz)
    if (i === n) continue
    const mid = lx + step / 2
    if (skip(lx + step) || skip(mid)) continue
    for (const y of [0.42, 0.8]) k.box(tone.rail, step - 0.4, 0.09, 0.08, mid, y, lz)
  }
}

/** 匾额金边（四条细金框，贴在 (x, y, z) 处的匾面前）。 */
export function plaqueFrame(k: Kit, w: number, h: number, x: number, y: number, z: number, gold = GOLD): void {
  for (const e of [-1, 1]) {
    k.box(gold, w + 0.12, 0.07, 0.05, x, y + e * (h / 2), z)
    k.box(gold, 0.07, h, 0.05, x + e * (w / 2), y, z)
  }
}
