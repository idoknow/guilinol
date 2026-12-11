/**
 * 轰天雷 `west.htl` V4 陈设（只往传入的 sb / lit 桶写几何，不 new Mesh、不另起 DC）。
 *
 * ① 迷宫厚木栈道（盖掉裸草地）② 候车廊（砂岩墩木柱 + 双坡木瓦顶 + 马灯 + 桌面三角旗串）
 * ③ 外沿陈设（炸药箱 / 鹅颈马灯柱）④ 引爆器：落底「轰」那一下 T 把手压到底，慢慢弹回（排队的人看得到）。
 * V3 的高压气罐、塔冠线圈、测高碑、出口照相馆、蓄能液柱 12-10 拆掉（科幻味、挡路、跟票根体系重复）。
 *
 * 动态段只有 T 把手：追加在静态桶 sb 末尾，bindDynamic 缓存原始顶点，变化 > 1e-3 才覆写 + addUpdateRange。
 * 移动档整组仍单 Mesh（night-lamp.test 红线）。纹样：木 = PATTERN_INDEX.wood，石 = PATTERN_INDEX.ashlar，金属 = 0。
 */
import * as THREE from 'three'
import { Bucket, Kit } from '../../../kit.ts'
import { PATTERN_INDEX } from '../../core/types.ts'
import { lampKit } from '../../kits/night-lamp.ts'
import { groundHeight } from '../../terrain.ts'

type XZ = readonly [number, number]

/** 迷宫外包矩形（o 角点，u 长边方向，v 宽边方向）。 */
export interface MazeRect {
  readonly o: XZ
  readonly u: XZ
  readonly v: XZ
  readonly depth: number
  readonly width: number
}

export type PropKind = 'plunger' | 'crates' | 'lamp'

/** 西部配色（丹霞砂岩 / 胡桃木 / 锻铁 / 黄铜红铜 / 炸药朱红 / 煤油暖光 / 帆布旗；没有紫蓝荧光）。 */
export const HTL_PAL = {
  sandstone: 0xc8a06a,
  sandstoneD: 0xa87f4e,
  rockA: 0xb4583a,
  rockB: 0x9a4630,
  walnut: 0x8a5a34,
  walnutD: 0x5e3c24,
  woodL: 0xb88c5a,
  redwood: 0x7a3a26,
  iron: 0x2f2b28,
  brass: 0xc9a03a,
  copper: 0xb0603a,
  dyna: 0xb8322a,
  fuse: 0xe8d8b0,
  lamp: 0xffc870,
  glass: 0x8a5a20,
  flagRed: 0xb8322a,
  flagGold: 0xd9a83c,
  flagCream: 0xf0e6d2,
} as const

export interface BuildHtlPropsOpts {
  sb: Bucket
  lb: Bucket
  mobile: boolean
  maze: MazeRect | null
  posts: readonly (XZ | null)[]
  props: readonly { readonly at: XZ; readonly kind: PropKind; readonly ry: number }[]
  towerC: XZ
}

export interface DynRange {
  v0: number
  v1: number
}

export interface HtlPropsUpdater {
  /** press01：0 = 拔起，1 = 压到底。 */
  update(press01: number): void
  reset(): void
}

export interface HtlPropsBuilt {
  handle: DynRange
  bindDynamic(statGeo: THREE.BufferGeometry | null): HtlPropsUpdater
}

const P = HTL_PAL
const ROOF_H = 3.2
const HANDLE_UP = 0.42

const rectAt = (m: MazeRect, s: number, t: number): XZ => [m.o[0] + m.u[0] * s + m.v[0] * t, m.o[1] + m.u[1] * s + m.v[1] * t]
const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z)

/** 在 k 上临时套程序纹样画一段，画完复原（同 kits/western.ts withPat）。 */
function withPat(k: Kit, pat: number, fn: () => void): void {
  const prev = k.pat
  k.pat = pat
  fn()
  k.pat = prev
}
const wood = (k: Kit, fn: () => void) => withPat(k, PATTERN_INDEX.wood, fn)
const stone = (k: Kit, fn: () => void) => withPat(k, PATTERN_INDEX.ashlar, fn)

function vcount(b: Bucket): number {
  let n = 0
  for (const p of b.parts) n += p.geo.index ? p.geo.index.count : p.geo.attributes.position.count
  return n
}

/** 实面双坡人字木瓦顶（脊沿局部 x，两坡向 ±z；起脊 rise，带屋脊压木；桌面加檐口封板 + 山墙三角）。 */
function gable(k: Kit, x: number, y: number, z: number, ry: number, ridgeLen: number, span: number, rise: number, roofC: number, ridgeC: number, mobile: boolean): void {
  const s = k.at(x, y, z, ry)
  const half = span / 2
  const tilt = Math.atan2(rise, half)
  const len = half / Math.cos(tilt)
  wood(s, () => {
    for (const side of [-1, 1]) s.box(side > 0 ? roofC : P.walnut, ridgeLen, 0.12, len, 0, rise - rise / 2, (side * half) / 2, 0, side * tilt)
  })
  s.box(ridgeC, ridgeLen + 0.1, 0.14, 0.26, 0, rise + 0.06, 0)
  if (mobile) return
  for (const side of [-1, 1]) s.box(P.walnutD, ridgeLen, 0.16, 0.06, 0, -0.02, side * half)
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute([-half, 0, 0, half, 0, 0, 0, rise, 0], 3))
  s.geo(P.walnutD, g, ridgeLen / 2, 0, 0, Math.PI / 2)
  s.geo(P.walnutD, g.clone(), -ridgeLen / 2, 0, 0, -Math.PI / 2)
}

/** 锻铁六角玻璃煤油马灯（挂点在 (x,y,z)，灯芯进 lit）。 */
function hangLamp(k: Kit, lit: Kit, x: number, y: number, z: number, mobile: boolean): void {
  const s = k.at(x, y, z)
  s.box(P.iron, 0.03, 0.16, 0.03, 0, -0.08, 0)
  if (mobile) {
    s.box(P.iron, 0.2, 0.07, 0.2, 0, -0.19, 0)
    s.box(P.glass, 0.15, 0.2, 0.15, 0, -0.33, 0)
  } else {
    s.cyl(P.iron, 0.13, 0.05, 0.09, 6, 0, -0.24, 0)
    s.box(P.glass, 0.15, 0.2, 0.15, 0, -0.35, 0)
    s.box(P.iron, 0.19, 0.04, 0.19, 0, -0.47, 0)
  }
  lit.at(x, y, z).box(P.lamp, 0.09, 0.14, 0.09, 0, -0.34, 0)
}

// ── ① 迷宫厚木栈道 ──────────────────────────────────────────────────────

function drawBoardwalk(k: Kit, m: MazeRect, mobile: boolean): void {
  const ry = Math.atan2(m.u[0], m.u[1])
  const W = m.width + 0.4
  const L = m.depth + 0.4
  const c = rectAt(m, m.depth / 2, m.width / 2)
  const gy = groundHeight(c[0], c[1]) + 0.035
  const s = k.at(c[0], gy, c[1], ry)
  wood(s, () => {
    if (mobile) {
      s.block(P.walnut, W, 0.07, L, 0, 0, 0)
    } else {
      const n = Math.min(22, Math.max(4, Math.round(m.depth / 0.85)))
      const seg = L / n
      for (let i = 0; i < n; i++) s.block(i % 2 ? P.woodL : P.walnut, W, 0.07, seg - 0.045, 0, 0, -L / 2 + (i + 0.5) * seg)
    }
    // 左右粗枕木边梁
    for (const e of [-1, 1]) s.block(P.walnutD, 0.18, 0.13, L, e * (W / 2 + 0.09), 0, 0)
  })
}

// ── ② 候车廊：砂岩墩木柱 + 双坡顶 + 马灯 ────────────────────────────────

function drawPost(k: Kit, p: XZ, topY: number, u: XZ, mobile: boolean): void {
  const gy = groundHeight(p[0], p[1])
  const s = k.at(p[0], gy, p[1])
  stone(s, () => {
    s.block(P.sandstone, 0.5, 0.14, 0.5, 0, 0, 0)
    if (!mobile) s.block(P.sandstoneD, 0.4, 0.12, 0.4, 0, 0.14, 0)
  })
  const baseH = mobile ? 0.14 : 0.26
  if (mobile) s.box(P.iron, 0.26, 0.09, 0.26, 0, baseH + 0.045, 0)
  else s.cyl(P.iron, 0.15, 0.13, 0.1, 8, 0, baseH, 0)
  const postY = baseH + (mobile ? 0.09 : 0.1)
  wood(s, () => {
    s.cyl(P.walnutD, 0.11, 0.095, topY - gy - postY - 0.12, mobile ? 6 : 8, 0, postY, 0)
    s.box(P.walnut, 0.28, 0.12, 0.28, 0, topY - gy - 0.06, 0)
    if (!mobile) {
      // 柱顶双向 45° 斜撑托木（沿迷宫长边方向）
      for (const e of [-1, 1]) s.beam(P.walnutD, v3(0, topY - gy - 0.62, 0), v3(u[0] * e * 0.44, topY - gy - 0.16, u[1] * e * 0.44), 0.09)
    }
  })
}

// ── ③ 外沿陈设 ──────────────────────────────────────────────────────────

/** TNT 黄金雷管补给箱：双层加框木箱 + 蜂窝炸药棒 + 铁箍麻绳引信（火星进 lit）+ 红岩叠石 + 铜罐。 */
function drawCrates(k: Kit, lit: Kit, x: number, y: number, z: number, ry: number, mobile: boolean): void {
  const s = k.at(x, y, z, ry)
  wood(s, () => {
    s.block(P.woodL, 0.72, 0.52, 0.56, -0.2, 0, 0)
    s.block(P.walnut, 0.55, 0.44, 0.45, 0.34, 0, 0.1, 0.3)
    if (!mobile) {
      s.block(P.walnut, 0.5, 0.4, 0.42, -0.18, 0.52, 0.02, -0.18)
      for (const e of [-1, 1]) s.box(P.walnutD, 0.07, 0.52, 0.58, -0.2 + e * 0.24, 0.26, 0)
      s.box(P.iron, 0.74, 0.06, 0.58, -0.2, 0.5, 0)
    }
  })
  const by = mobile ? 0.52 : 0.92
  const bx = -0.2
  const sticks = mobile ? 3 : 7
  for (let i = 0; i < sticks; i++) {
    const a = (i * Math.PI) / 3
    const ox = i === 0 ? 0 : Math.cos(a) * 0.055
    const oy = i === 0 ? 0 : Math.sin(a) * 0.055
    s.cyl(P.dyna, 0.045, 0.045, 0.4, 5, bx + ox, by + 0.06 + oy, 0, 0, Math.PI / 2, 0, mobile)
  }
  s.box(P.iron, 0.17, 0.16, 0.05, bx, by + 0.06, 0.06)
  // 弯曲麻绳引信 + 火星
  s.beam(P.fuse, v3(bx, by + 0.1, 0.2), v3(bx + 0.06, by + 0.2, 0.28), 0.022)
  if (!mobile) s.beam(P.fuse, v3(bx + 0.06, by + 0.2, 0.28), v3(bx + 0.02, by + 0.28, 0.34), 0.022)
  const fx = bx + (mobile ? 0.06 : 0.02)
  const fy = by + (mobile ? 0.2 : 0.28)
  const fz = mobile ? 0.28 : 0.34
  if (mobile) lit.at(x, y, z, ry).box(P.lamp, 0.05, 0.05, 0.05, fx, fy, fz)
  else lit.at(x, y, z, ry).ball(P.lamp, 0.035, fx, fy, fz, 6, 4)
  // 红岩风化叠石 + 圆铜压力小罐
  stone(s, () => {
    s.block(P.rockA, 0.4, 0.2, 0.32, -0.78, 0, -0.18, 0.4)
    if (!mobile) {
      s.block(P.rockB, 0.3, 0.16, 0.26, -0.74, 0.2, -0.14, 0.1)
      s.block(P.rockA, 0.2, 0.12, 0.18, -0.72, 0.36, -0.12, 0.7)
    }
  })
  if (!mobile) s.cyl(P.copper, 0.09, 0.08, 0.16, 6, 0.66, 0, -0.32)
}

/** 西部锻铁鹅颈马灯柱：砂岩石墩 + 铁柱挑臂斜撑 + 六角灯帽玻璃灯笼（暖芯进 lit）。 */
function drawLampPost(k: Kit, lit: Kit, x: number, y: number, z: number, ry: number, mobile: boolean): void {
  const s = k.at(x, y, z, ry)
  stone(s, () => {
    s.block(P.sandstone, 0.38, 0.2, 0.38, 0, 0, 0)
    if (!mobile) s.block(P.sandstoneD, 0.3, 0.1, 0.3, 0, 0.2, 0)
  })
  const y0 = mobile ? 0.2 : 0.3
  if (mobile) {
    s.box(P.iron, 0.1, 2.2, 0.1, 0, y0 + 1.1, 0)
    s.box(P.iron, 0.42, 0.06, 0.06, 0.2, y0 + 2.24, 0)
    s.box(P.iron, 0.2, 0.07, 0.2, 0.42, y0 + 2.14, 0)
    s.box(P.glass, 0.15, 0.2, 0.15, 0.42, y0 + 2.0, 0)
  } else {
    s.cyl(P.iron, 0.07, 0.055, 2.25, 8, 0, y0, 0)
    s.beam(P.iron, v3(0, y0 + 2.25, 0), v3(0.34, y0 + 2.34, 0), 0.05)
    s.beam(P.iron, v3(0.34, y0 + 2.34, 0), v3(0.42, y0 + 2.2, 0), 0.05)
    s.beam(P.iron, v3(0, y0 + 1.9, 0), v3(0.26, y0 + 2.28, 0), 0.035)
    s.cyl(P.iron, 0.13, 0.05, 0.1, 6, 0.42, y0 + 2.1, 0)
    s.box(P.glass, 0.15, 0.2, 0.15, 0.42, y0 + 1.98, 0)
    s.box(P.iron, 0.18, 0.04, 0.18, 0.42, y0 + 1.86, 0)
  }
  lit.at(x, y, z, ry).box(P.lamp, 0.09, 0.14, 0.09, 0.42, y0 + (mobile ? 2.0 : 1.98), 0)
}


/** 三角旗串（静态）：红 / 金 / 米白 8 面，挂在候车廊檐下外侧。 */
function drawBunting(k: Kit, m: MazeRect, s0: number, s1: number, t: number, y: number): void {
  const rc = rectAt(m, (s0 + s1) / 2, t)
  k.at(rc[0], y + 0.01, rc[1], Math.atan2(m.u[0], m.u[1])).box(P.iron, 0.025, 0.025, s1 - s0)
  const colors = [P.flagRed, P.flagGold, P.flagCream]
  const n = 8
  withPat(k, 0, () => {
    for (let i = 0; i < n; i++) {
      const s = s0 + ((i + 0.5) * (s1 - s0)) / n
      const A = rectAt(m, s - 0.15, t)
      const B = rectAt(m, s + 0.15, t)
      const M = rectAt(m, s, t)
      const L = rectAt(m, s, t + (i % 2 ? 0.05 : -0.05))
      const g = new THREE.BufferGeometry()
      g.setAttribute(
        'position',
        new THREE.Float32BufferAttribute([A[0], y, A[1], M[0], y, M[1], L[0], y - 0.34, L[1], M[0], y, M[1], B[0], y, B[1], L[0], y - 0.34, L[1]], 3),
      )
      k.geo(colors[i % 3]!, g)
    }
  })
}
// ── ④ 引爆器（静态机身；T 把手在 sb 末尾动态段，「轰」那下压到底） ─────────

function drawPlungerBody(k: Kit, x: number, y: number, z: number, ry: number, towerC: XZ, mobile: boolean): void {
  const s = k.at(x, y, z, ry)
  s.block(P.iron, 0.7, 0.1, 0.55, 0, 0, 0)
  wood(s, () => s.block(P.redwood, 0.52, 0.46, 0.42, 0, 0.1, 0))
  wood(s, () => s.block(P.walnutD, 0.58, 0.06, 0.46, 0, 0.56, 0))
  if (!mobile) {
    for (const ex of [-1, 1]) for (const ez of [-1, 1]) s.box(P.brass, 0.05, 0.46, 0.05, ex * 0.25, 0.33, ez * 0.2)
    for (const ex of [-1, 1]) for (const ez of [-1, 1]) s.box(P.brass, 0.06, 0.04, 0.06, ex * 0.3, 0.12, ez * 0.24)
  }
  // 正面圆铜气压表盘 + 表针
  s.cyl(P.brass, 0.11, 0.11, 0.04, mobile ? 6 : 8, 0, 0.36, 0.22, 0, Math.PI / 2)
  if (!mobile) s.box(P.iron, 0.015, 0.09, 0.02, 0.02, 0.38, 0.25, 0, 0, -0.5)
  // 红黑压地高压电缆朝塔身方向
  const dir = Math.atan2(towerC[0] - x, towerC[1] - z) - ry
  for (const [e, c] of [[-1, P.dyna], [1, P.iron]] as const) {
    s.box(c, 0.035, 0.025, 1.2, Math.sin(dir) * 0.72 + e * 0.14 * Math.cos(dir), 0.02, Math.cos(dir) * 0.72 - e * 0.14 * Math.sin(dir), dir)
  }
}

function drawPlungerHandle(k: Kit, x: number, y: number, z: number, ry: number): void {
  const s = k.at(x, y, z, ry)
  s.box(P.copper, 0.05, 0.5, 0.05, 0, 0.58 + HANDLE_UP - 0.2, 0)
  wood(s, () => s.box(P.redwood, 0.5, 0.08, 0.08, 0, 0.58 + HANDLE_UP + 0.05, 0))
}


// ── 主构建 ──────────────────────────────────────────────────────────────

export function buildHtlProps(o: BuildHtlPropsOpts): HtlPropsBuilt {
  const { sb, mobile } = o
  const k = new Kit(sb)
  const lit = lampKit(o.lb, mobile)
  const m = o.maze

  // ① 木栈道 + ② 候车廊（桌面挂一串三角旗）
  if (m) {
    drawBoardwalk(k, m, mobile)
    const c = rectAt(m, m.depth / 2, m.width / 2)
    const yTop = groundHeight(c[0], c[1]) + ROOF_H
    for (const p of o.posts) if (p) drawPost(k, p, yTop, m.u, mobile)
    const ryX = Math.atan2(-m.u[1], m.u[0])
    for (const [s0, s1] of [[0, m.depth / 2], [m.depth / 2, m.depth]] as const) {
      const cc = rectAt(m, (s0 + s1) / 2, m.width / 2)
      const ridgeLen = s1 - s0 + 0.2
      gable(k, cc[0], yTop, cc[1], ryX, ridgeLen, m.width + 0.7, 0.5, P.walnut, P.walnutD, mobile)
      const lp = lit.at(cc[0], yTop, cc[1], ryX)
      const kp = k.at(cc[0], yTop, cc[1], ryX)
      for (const e of mobile ? [0] : [-1, 1]) hangLamp(kp, lp, e * ridgeLen * 0.28, 0.32, 0, mobile)
    }
    if (!mobile) drawBunting(k, m, 0.35, m.depth - 0.35, -0.46, yTop + 0.16)
  }

  // ③ 外沿陈设 + ④ 引爆器机身
  let plungerAt: { at: XZ; ry: number } | null = null
  for (const pr of o.props) {
    const [x, z] = pr.at
    const y = groundHeight(x, z)
    if (pr.kind === 'crates') drawCrates(k, lit, x, y, z, pr.ry, mobile)
    else if (pr.kind === 'lamp') drawLampPost(k, lit, x, y, z, pr.ry, mobile)
    else {
      plungerAt = { at: pr.at, ry: pr.ry }
      drawPlungerBody(k, x, y, z, pr.ry, o.towerC, mobile)
    }
  }

  // 动态段：T 把手（追加在 sb 末尾）
  let handle: DynRange = { v0: 0, v1: 0 }
  if (plungerAt) {
    const [x, z] = plungerAt.at
    const v0 = vcount(sb)
    drawPlungerHandle(k, x, groundHeight(x, z), z, plungerAt.ry)
    handle = { v0, v1: vcount(sb) }
  }

  function bindDynamic(statGeo: THREE.BufferGeometry | null): HtlPropsUpdater {
    const attr = statGeo?.getAttribute('position') as THREE.BufferAttribute | undefined
    const arr = attr ? (attr.array as Float32Array) : null
    const base = attr && arr && handle.v1 > handle.v0 ? arr.slice(handle.v0 * 3, handle.v1 * 3) : null
    if (attr && base) attr.setUsage(THREE.DynamicDrawUsage)
    let last = -1
    const write = (press: number) => {
      if (!attr || !arr || !base) return
      const dy = -press * HANDLE_UP
      for (let i = 0; i < handle.v1 - handle.v0; i++) arr[(handle.v0 + i) * 3 + 1] = base[i * 3 + 1]! + dy
      attr.clearUpdateRanges()
      attr.addUpdateRange(handle.v0 * 3, (handle.v1 - handle.v0) * 3)
      attr.needsUpdate = true
    }
    return {
      update(press01) {
        const p = Math.max(0, Math.min(1, Number.isFinite(press01) ? press01 : 0))
        if (Math.abs(p - last) <= 1e-3) return
        last = p
        write(p)
      },
      reset() {
        last = 0
        write(0)
      },
    }
  }

  return { handle, bindDynamic }
}
