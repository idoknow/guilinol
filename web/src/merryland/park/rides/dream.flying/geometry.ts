/**
 * 高空飞翔 dream.flying 建筑级精雕陈设（C3 + V2-C 珐琅灯牌体系）：
 * 法式星穹游园长廊篷 / 皇家航空仪仗旗柱 / 云巅航拍与特权坊 / 塔基星盘环与锻铁拱花冠 / 巴洛克皇家热气球舰队。
 * 全部画进传入的 Kit（静态 sb / 夜灯 lb），零新增 DC；热气球舰队顶点只进 k（index.ts 按 hv0..hv1 逐帧整体平移缩放）。
 * 预算：桌面静态 ≤ 9000△、夜灯 ≤ 2000△；移动静态 + 夜灯合一 ≤ 4200△ 且 lampVertexCount > 0（geometry.test.mjs 把关）。
 */
import * as THREE from 'three'
import type {Bucket, Kit} from '../../../kit.ts'
import type {XZ} from './layout.ts'

const ROYAL = 0x1c2b55
const CREAM = 0xf7edd5
const RED = 0xcf3a2b
const GOLD = 0xe8aa36
const GOLD_L = 0xf5cf68
const SKY = 0x4fc3e8
const PINK = 0xf08a9e
const IRON = 0x2c3042
const LAMP = 0xffd890
const WICKER = 0x8a5a2a
const FLAME = 0xffb84d

export const EAVE_H = 3.3
const RIDGE_H = 4.3

/** 构建后顶点数（Bucket.build 把索引几何展开成非索引，口径与 index.ts 的 hv0..hv1 一致）。 */
export function vcount(b: Bucket): number {
  let n = 0
  for (const p of b.parts) n += p.geo.index ? p.geo.index.count : p.geo.attributes.position.count
  return n
}

// ── 小几何工具 ─────────────────────────────────────────────────────────────

/** 半圆扇贝（flat 边在 y=0、圆弧朝下，XY 平面）。 */
const halfDisc = (r: number) => new THREE.CircleGeometry(r, 6, Math.PI, Math.PI)
/** 上半拱环（XY 平面，y ≥ 0）。 */
const halfRing = (ri: number, ro: number, seg: number) => new THREE.RingGeometry(ri, ro, seg, 1, 0, Math.PI)
const lathe = (profile: readonly (readonly [number, number])[], seg: number, phiStart = 0, phiLength = Math.PI * 2) =>
  new THREE.LatheGeometry(
    profile.map(([r, y]) => new THREE.Vector2(r, y)),
    seg,
    phiStart,
    phiLength,
  )

/** 洋葱球尖顶轮廓（底 → 顶）。 */
const ONION: readonly (readonly [number, number])[] = [
  [0, 0],
  [0.14, 0.03],
  [0.19, 0.13],
  [0.13, 0.28],
  [0.05, 0.4],
  [0, 0.5],
]

/** 迎风燕尾旗布一条色带：u 向多段微曲波形，尾缘按 |v| 收出燕尾缺口；非索引双面（cutout 槽 DoubleSide）。 */
function clothBand(v0: number, v1: number, cols: number, len: number, hgt: number, seed: number): THREE.BufferGeometry {
  const pos: number[] = []
  const pt = (u: number, v: number): [number, number, number] => {
    const tail = 1 - 0.38 * (1 - Math.abs(v)) ** 1.4
    return [
      u * len * tail,
      v * hgt - 0.1 * u * u,
      0.14 * u * Math.sin(u * 5.2 + seed) + 0.03 * v * Math.sin(u * 3.1 + seed * 1.7),
    ]
  }
  for (let i = 0; i < cols; i++) {
    const u0 = i / cols
    const u1 = (i + 1) / cols
    const a = pt(u0, v0)
    const b = pt(u1, v0)
    const c = pt(u1, v1)
    const d = pt(u0, v1)
    pos.push(...a, ...b, ...c, ...a, ...c, ...d)
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  return g
}

/** 锯齿彩旗裙：一圈下垂三角齿，顶点色轮换（部件色用白，Bucket 按顶点色相乘）。 */
function skirtGeo(r: number, teeth: number, drop: number, cols: readonly number[]): THREE.BufferGeometry {
  const pos: number[] = []
  const col: number[] = []
  const c = new THREE.Color()
  for (let i = 0; i < teeth; i++) {
    const a0 = (i / teeth) * Math.PI * 2
    const a1 = ((i + 1) / teeth) * Math.PI * 2
    const am = (a0 + a1) / 2
    pos.push(
      Math.sin(a0) * r,
      0,
      Math.cos(a0) * r,
      Math.sin(a1) * r,
      0,
      Math.cos(a1) * r,
      Math.sin(am) * r * 0.92,
      -drop,
      Math.cos(am) * r * 0.92,
    )
    c.set(cols[i % cols.length])
    for (let j = 0; j < 3; j++) col.push(c.r, c.g, c.b)
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
  return g
}

// ── 1. 法式星穹游园长廊篷 ───────────────────────────────────────────────────

/** 四角 a b c d（a→b 沿屋脊）：立柱仍立在迷宫栏线上。局部 +z = 屋脊方向，x = 跨度。 */
export function drawRoyalAwning(k: Kit, lit: Kit, c: readonly XZ[], y0: number, mobile: boolean): void {
  const [a, b, , d] = c
  const cx = (c[0][0] + c[1][0] + c[2][0] + c[3][0]) / 4
  const cz = (c[0][1] + c[1][1] + c[2][1] + c[3][1]) / 4
  const lx = Math.hypot(b[0] - a[0], b[1] - a[1])
  const lz = Math.hypot(d[0] - a[0], d[1] - a[1])
  const ry = Math.atan2(b[0] - a[0], b[1] - a[1])
  const p = k.at(cx, y0, cz, ry)
  const H = lz / 2 + 0.25
  const rise = RIDGE_H - EAVE_H

  // 四角落柱：三层台阶柱础 + 锻铁腰箍 + 弧形挑臂托架 + 鎏金圆帽
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) {
      const q = p.at(sx * (lz / 2), 0, sz * (lx / 2))
      if (mobile) {
        q.block(CREAM, 0.3, 0.14, 0.3)
        q.cyl(CREAM, 0.08, 0.07, EAVE_H - 0.14, 6, 0, 0.14, 0)
        continue
      }
      q.block(CREAM, 0.42, 0.1, 0.42)
      q.block(CREAM, 0.34, 0.1, 0.34, 0, 0.1, 0)
      q.block(CREAM, 0.27, 0.09, 0.27, 0, 0.2, 0)
      q.cyl(CREAM, 0.085, 0.07, EAVE_H - 0.29, 6, 0, 0.29, 0)
      q.cyl(IRON, 0.095, 0.095, 0.05, 6, 0, 1.1, 0, 0, 0, 0, true)
      q.cyl(IRON, 0.09, 0.09, 0.05, 6, 0, 2.2, 0, 0, 0, 0, true)
      q.beam(IRON, new THREE.Vector3(0, EAVE_H - 0.5, 0), new THREE.Vector3(-sx * 0.4, EAVE_H - 0.06, 0), 0.05)
      q.beam(IRON, new THREE.Vector3(0, EAVE_H - 0.5, 0), new THREE.Vector3(0, EAVE_H - 0.06, -sz * 0.35), 0.05)
      q.ball(GOLD_L, 0.11, 0, EAVE_H + 0.05, 0, 6, 4)
    }

  // 双坡微曲亭顶：每坡两段折面（檐口外翘浅坡 → 近脊陡坡），朱红 / 奶白织物条纹
  const n = mobile ? 1 : Math.max(5, Math.round(lx / 0.9))
  const midX = H * 0.45
  const midY = EAVE_H + rise * 0.42
  const tipY = EAVE_H + 0.04
  for (const e of [-1, 1]) {
    const panels: readonly (readonly [number, number, number, number])[] = [
      [e * H, tipY, e * midX, midY],
      [e * midX, midY, 0, RIDGE_H],
    ]
    for (const [x0, ya, x1, yb] of panels) {
      const dx = x1 - x0
      const dy = yb - ya
      const len = Math.hypot(dx, dy)
      const ang = Math.atan2(dy, dx)
      for (let i = 0; i < n; i++) {
        const f = -lx / 2 + ((i + 0.5) * lx) / n
        p.at((x0 + x1) / 2, (ya + yb) / 2, f, 0, 0, ang).box(
          mobile ? RED : i % 2 ? CREAM : RED,
          len + 0.02,
          0.06,
          lx / n + 0.01,
        )
      }
    }
  }
  // 屋脊深蓝金边花梁 + 两端鎏金洋葱球尖顶
  p.box(ROYAL, 0.18, 0.18, lx + 0.4, 0, RIDGE_H + 0.07, 0)
  p.box(GOLD_L, 0.2, 0.045, lx + 0.44, 0, RIDGE_H + 0.17, 0)
  for (const sz of [-1, 1]) {
    if (mobile) p.ball(GOLD_L, 0.14, 0, RIDGE_H + 0.26, sz * (lx / 2 + 0.18), 6, 4)
    else p.geo(GOLD_L, lathe(ONION, 6), 0, RIDGE_H + 0.16, sz * (lx / 2 + 0.18))
  }
  // 檐口封板 + 连续半圆弧扇贝垂幔
  for (const e of [-1, 1]) p.box(CREAM, 0.05, 0.2, lx + 0.02, e * (H - 0.02), EAVE_H - 0.08, 0)
  const m = Math.max(2, Math.round(lx / (mobile ? 1.0 : 0.52)))
  for (const e of [-1, 1])
    for (let i = 0; i < m; i++) {
      const f = -lx / 2 + ((i + 0.5) * lx) / m
      p.geo(i % 2 ? RED : CREAM, halfDisc(mobile ? 0.3 : 0.26), e * (H + 0.005), EAVE_H - 0.17, f, (e * Math.PI) / 2)
    }
  // 檐下复古圆肚琉璃垂灯串（桌面 + 移动都有灯珠，保 mobile lampVertexCount > 0）
  const ll = lit.at(cx, y0, cz, ry)
  const lm = Math.max(2, Math.floor(lx / (mobile ? 1.5 : 1.2)))
  for (const e of [-1, 1])
    for (let i = 0; i < lm; i++) {
      const f = -lx / 2 + ((i + 0.5) * lx) / lm
      const x = e * (H - 0.14)
      if (!mobile) {
        ll.box(IRON, 0.02, 0.16, 0.02, x, EAVE_H - 0.26, f)
        ll.cone(GOLD, 0.05, 0.06, 6, x, EAVE_H - 0.36, f)
      }
      ll.ball(LAMP, mobile ? 0.08 : 0.09, x, EAVE_H - (mobile ? 0.34 : 0.42), f, mobile ? 5 : 6, mobile ? 3 : 4)
    }
}

// ── 2. 皇家航空仪仗旗柱 ─────────────────────────────────────────────────────

export function drawRoyalFlag(
  k: Kit,
  lit: Kit,
  x: number,
  y: number,
  z: number,
  ry: number,
  i: number,
  mobile: boolean,
): void {
  const p = k.at(x, y, z, ry)
  const top = 5.2
  // 八角石墩底座 + 黄铜束腰 + 收分奶白旗杆
  p.cyl(CREAM, 0.3, 0.26, 0.22, mobile ? 6 : 8)
  if (!mobile) p.cyl(CREAM, 0.22, 0.18, 0.16, 8, 0, 0.22, 0)
  p.cyl(GOLD, 0.1, 0.08, 0.12, mobile ? 6 : 8, 0, mobile ? 0.22 : 0.38, 0, 0, 0, 0, true)
  p.cyl(CREAM, 0.065, 0.04, top, 6)
  // 杆顶黄铜十字风向标 + 星芒金球
  p.box(GOLD, 0.46, 0.035, 0.035, 0, top + 0.16, 0)
  p.box(GOLD, 0.035, 0.035, 0.46, 0, top + 0.16, 0)
  p.ball(GOLD_L, 0.11, 0, top + 0.3, 0, 6, 4)
  if (!mobile) {
    p.at(0.17, top + 0.3, 0, 0, 0, -Math.PI / 2).cone(GOLD_L, 0.03, 0.14, 4)
    p.at(-0.17, top + 0.3, 0, 0, 0, Math.PI / 2).cone(GOLD_L, 0.03, 0.14, 4)
    p.at(0, top + 0.3, 0.17, 0, Math.PI / 2).cone(GOLD_L, 0.03, 0.14, 4)
    p.at(0, top + 0.3, -0.17, 0, -Math.PI / 2).cone(GOLD_L, 0.03, 0.14, 4)
  }
  // 飘逸波浪燕尾长旗：朱红 / 皇家蓝 / 晨曦粉三色 + 上下金饰边
  const cols = mobile ? 5 : 8
  const len = mobile ? 1.3 : 1.5
  const seed = i * 1.7
  const bands: readonly (readonly [number, number, number])[] = mobile
    ? [
        [0.32, 1, RED],
        [-0.32, 0.32, ROYAL],
        [-1, -0.32, PINK],
      ]
    : [
        [0.32, 0.88, RED],
        [0.88, 1, GOLD_L],
        [-0.32, 0.32, ROYAL],
        [-0.88, -0.32, PINK],
        [-1, -0.88, GOLD_L],
      ]
  for (const [v0, v1, col] of bands) p.geo(col, clothBand(v0, v1, cols, len, 0.34, seed), 0.06, 4.62, 0)
  // 顶下一盏小暖灯
  p.cone(IRON, 0.09, 0.08, 6, 0, top - 0.24, 0)
  lit.at(x, y, z, ry).ball(LAMP, 0.06, 0, top - 0.3, 0, 5, 3)
}

// ── 3. 云巅航拍与特权坊（Sky Atelier，外径 ≤ 1.0 m） ─────────────────────────

export function drawSkyAtelier(k: Kit, lit: Kit, x: number, y: number, z: number, ry: number, mobile: boolean): void {
  const p = k.at(x, y, z, ry)
  const ll = lit.at(x, y, z, ry)
  // 奶白双阶台基 + 朱红饰线
  p.cyl(CREAM, 0.97, 0.97, 0.09, mobile ? 6 : 8)
  if (!mobile) p.cyl(CREAM, 0.86, 0.86, 0.09, 8, 0, 0.09, 0)
  p.cyl(RED, 0.9, 0.9, 0.035, mobile ? 6 : 8, 0, 0.09, 0, 0, 0, 0, true)
  // 皇家蓝珐琅柜台 + 香槟金滚边台面 + 奶白嵌板 + 橱窗暖金内透光幕
  p.box(ROYAL, 1.05, 0.72, 0.42, 0, 0.54, 0.42)
  p.box(GOLD_L, 1.15, 0.06, 0.52, 0, 0.93, 0.42)
  p.box(GOLD, 0.92, 0.48, 0.03, 0, 0.54, 0.635)
  if (!mobile) p.box(CREAM, 0.82, 0.38, 0.03, 0, 0.54, 0.65)
  ll.box(LAMP, 0.98, 0.06, 0.06, 0, 0.99, 0.63)
  if (!mobile) {
    ll.box(LAMP, 0.74, 0.3, 0.025, 0, 0.54, 0.665)
    ll.box(LAMP, 1.06, 0.64, 0.04, 0, 1.44, -0.44)
    // 橱窗内外双面各挂三幅复古高空航拍展画（夜蓝天幕 + 鎏金星环 + 绯红热气球，正背面看均无空白板）
    for (const zf of [-0.4, -0.475]) {
      const zArt = zf > -0.44 ? zf + 0.015 : zf - 0.015
      p.box(ROYAL, 0.28, 0.42, 0.018, -0.34, 1.44, zf)
      p.box(GOLD_L, 0.14, 0.14, 0.018, -0.34, 1.52, zArt)
      p.box(ROYAL, 0.3, 0.46, 0.018, 0, 1.44, zf)
      p.box(RED, 0.14, 0.18, 0.018, 0, 1.5, zArt)
      p.box(ROYAL, 0.28, 0.42, 0.018, 0.34, 1.44, zf)
      p.box(SKY, 0.16, 0.14, 0.018, 0.34, 1.48, zArt)
    }
  }
  // 两侧立式黄铜相框样片展板：4 块彩色高空预览图块 + 小射灯
  const tiles = [SKY, PINK, GOLD_L, CREAM]
  for (const sx of [-1, 1]) {
    const q = p.at(sx * 0.62, 0, -0.35, sx * 0.45)
    q.box(GOLD, 0.36, 0.52, 0.05, 0, 1.45, 0)
    q.box(IRON, 0.3, 0.46, 0.02, 0, 1.45, 0.02)
    const tn = mobile ? 1 : 2
    for (let j = 0; j < tn; j++)
      q.box(tiles[(sx > 0 ? 2 : 0) + j], 0.12, 0.19, 0.02, 0, mobile ? 1.45 : 1.56 - j * 0.23, 0.035)
    if (!mobile) {
      q.at(0, 1.75, 0.08, 0, Math.PI).cone(GOLD, 0.04, 0.08, 6)
      ll.at(sx * 0.62, 0, -0.35, sx * 0.45).ball(LAMP, 0.035, 0, 1.66, 0.08, 5, 3)
    }
  }
  // 四根雕花方柱（柱础 + 柱头）+ 挑檐
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) {
      p.box(CREAM, 0.1, 1.85, 0.1, sx * 0.72, 1.105, sz * 0.52)
      if (!mobile) {
        p.box(GOLD, 0.16, 0.07, 0.16, sx * 0.72, 1.99, sz * 0.52)
        p.box(GOLD, 0.15, 0.06, 0.15, sx * 0.72, 0.21, sz * 0.52)
      }
    }
  p.box(CREAM, 1.56, 0.1, 1.18, 0, 2.05, 0)
  // 拱形门楣 + 檐口扇贝挂边
  if (!mobile) p.geo(GOLD, halfRing(0.42, 0.52, 8), 0, 1.42, 0.6)
  const sc = mobile ? [-0.4, 0.4] : [-0.58, -0.19, 0.19, 0.58]
  for (const fx of sc) p.geo(fx === sc[0] || fx === sc[sc.length - 1] ? RED : CREAM, halfDisc(0.14), fx, 1.99, 0.59)
  if (!mobile)
    for (const sx of [-1, 1])
      for (const sz of [-1, 1]) p.geo(RED, halfDisc(0.14), sx * 0.78, 1.99, sz * 0.3, (sx * Math.PI) / 2)
  // 法式洋葱尖顶（蓝白分瓣车削）+ 鼓座
  p.cyl(ROYAL, 0.5, 0.5, 0.14, mobile ? 6 : 8, 0, 2.1, 0, 0, 0, 0, true)
  const prof: readonly (readonly [number, number])[] = mobile
    ? [
        [0, 0],
        [0.5, 0.08],
        [0.6, 0.3],
        [0.25, 0.6],
        [0, 0.78],
      ]
    : [
        [0, 0],
        [0.4, 0.05],
        [0.6, 0.24],
        [0.5, 0.48],
        [0.22, 0.66],
        [0, 0.78],
      ]
  const gores = mobile ? 6 : 8
  for (let i = 0; i < gores; i++)
    p.geo(i % 2 ? CREAM : ROYAL, lathe(prof, 1, (i / gores) * Math.PI * 2, (Math.PI * 2) / gores), 0, 2.24, 0)
  // 迷你鎏金双环浑天仪风标冠顶 + 顶部琉璃灯珠
  if (mobile) {
    p.ball(GOLD_L, 0.09, 0, 3.1, 0, 6, 4)
  } else {
    p.geo(GOLD_L, new THREE.RingGeometry(0.09, 0.125, 8, 1), 0, 3.16, 0)
    p.geo(GOLD_L, new THREE.RingGeometry(0.09, 0.125, 8, 1), 0, 3.16, 0, Math.PI / 2)
    p.cone(GOLD, 0.022, 0.34, 6, 0, 3.0, 0)
    p.ball(GOLD_L, 0.05, 0, 3.36, 0, 6, 4)
  }
  ll.ball(LAMP, 0.055, 0, 3.16, 0, 5, 3)
  // 檐下铁艺暖灯（挂杆进静态，灯珠进 lit）
  const lanterns: readonly (readonly [number, number])[] = mobile
    ? [
        [-0.6, 0.44],
        [0.6, 0.44],
      ]
    : [
        [-0.6, -0.44],
        [0.6, -0.44],
        [-0.6, 0.44],
        [0.6, 0.44],
      ]
  for (const [fx, fz] of lanterns) {
    if (!mobile) p.box(IRON, 0.02, 0.1, 0.02, fx, 1.95, fz)
    ll.ball(LAMP, 0.07, fx, 1.86, fz, 5, 3)
  }
}

// ── 4. 塔基星盘环 + 锻铁拱花冠（紧贴底座鼓，不侵入 4.45 / 4.75 m 走道） ────────

export function drawTowerAstrolabeRing(k: Kit, lit: Kit, cx: number, gy: number, cz: number, mobile: boolean): void {
  const p = k.at(cx, gy, cz)
  const ll = lit.at(cx, gy, cz)
  // 1) 底座鼓外圈黄铜星盘环 + 圆台外沿立体黄铜十二宫星环 + 12 颗十二宫星芒夜灯珠（夜场一圈清晰鎏金发光星盘）
  p.geo(GOLD, new THREE.RingGeometry(4.21, 4.35, mobile ? 24 : 36, 1), 0, 0.43, 0, 0, -Math.PI / 2)
  p.cyl(GOLD, 6.84, 6.92, 0.18, mobile ? 24 : 36, 0, 0.35, 0, 0, 0, 0, true)
  for (let j = 0; j < 12; j++) {
    const a = (j / 12) * Math.PI * 2
    const sx = Math.sin(a) * 6.74
    const sz = Math.cos(a) * 6.74
    p.box(GOLD_L, 0.18, 0.12, 0.32, sx, 0.52, sz, a)
    ll.ball(LAMP, mobile ? 0.08 : 0.125, sx, 0.68, sz, 4, 3)
  }
  // 2) 圆台外沿 6 座巴洛克黄铜星仪灯柱（镂空正交双金环包裹暖光琉璃球，极高辨识度）
  if (!mobile) {
    for (let j = 0; j < 8; j++) {
      const a = (j / 8) * Math.PI * 2
      if (Math.sin(a) < -0.78) continue
      const lx = Math.sin(a) * 6.68
      const lz = Math.cos(a) * 6.68
      p.cyl(IRON, 0.18, 0.12, 0.28, 6, lx, 0.4, lz)
      p.cyl(GOLD, 0.08, 0.065, 1.02, 6, lx, 0.68, lz)
      p.cyl(GOLD_L, 0.16, 0.1, 0.12, 6, lx, 1.7, lz)
      p.geo(GOLD_L, new THREE.RingGeometry(0.2, 0.25, 8, 1), lx, 1.96, lz, a)
      p.geo(GOLD_L, new THREE.RingGeometry(0.2, 0.25, 8, 1), lx, 1.96, lz, a + Math.PI / 2)
      p.cone(GOLD_L, 0.045, 0.18, 5, lx, 2.24, lz)
      ll.ball(LAMP, 0.15, lx, 1.96, lz, 5, 4)
    }
  }
  // 3) 底座鼓顶檐 16 瓣法式锻铁拱花冠 + 16 颗大号暖金琉璃圆灯
  for (let j = 0; j < 16; j++) {
    const a = (j / 16) * Math.PI * 2
    const sx = Math.sin(a) * 4.28
    const sz = Math.cos(a) * 4.28
    p.box(GOLD, 0.18, 0.16, 0.16, sx, 3.28, sz, a)
    p.geo(IRON, halfRing(0.18, 0.27, 6), sx, 3.38, sz, a)
    ll.ball(LAMP, mobile ? 0.11 : 0.15, sx, 3.56, sz, 6, 4)
  }
}

// ── 5. 巴洛克皇家热气球舰队（局部原点 = 主球球囊中心；全部顶点只进 k！） ────────

const MAIN_PROFILE: readonly (readonly [number, number])[] = [
  [1.7, -5.4],
  [2.7, -4.1],
  [4.0, -2.2],
  [5.0, -0.2],
  [5.2, 1.6],
  [4.5, 3.3],
  [2.8, 4.6],
  [0, 5.25],
]
const MOBILE_PROFILE: readonly (readonly [number, number])[] = [
  [1.7, -5.4],
  [3.4, -3.2],
  [5.0, -0.4],
  [5.2, 1.8],
  [3.2, 4.3],
  [0, 5.25],
]

/** 一艘水滴倒梨形分瓣热气球：车削分瓣球囊 + 赤道鎏金腰带 + 锯齿彩旗裙 + 燃烧炉口 + 悬索 + 藤编吊篮。 */
function balloon(
  k: Kit,
  prof: readonly (readonly [number, number])[],
  gores: number,
  seg: number,
  cA: number,
  cB: number,
  teeth: number,
  full: boolean,
): void {
  for (let i = 0; i < gores; i++)
    k.geo(i % 2 ? cB : cA, lathe(prof, seg, (i / gores) * Math.PI * 2, (Math.PI * 2) / gores))
  k.cyl(GOLD_L, 5.3, 5.3, 0.4, gores, 0, prof === MOBILE_PROFILE ? 1.4 : 1.2, 0, 0, 0, 0, true)
  k.geo(0xffffff, skirtGeo(1.78, teeth, 0.5, [PINK, SKY, CREAM]), 0, -5.4, 0)
  if (full) k.cyl(FLAME, 1.0, 1.35, 0.45, 8, 0, -5.9, 0)
  k.cone(FLAME, 0.7, 0.9, 6, 0, -5.6, 0)
  for (const [sx, sz] of [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ] as const)
    k.beam(WICKER, new THREE.Vector3(sx * 1.25, -5.5, sz * 1.25), new THREE.Vector3(sx * 0.7, -7.5, sz * 0.7), 0.045)
  k.block(WICKER, 1.4, 1.0, 1.4, 0, -8.5, 0)
  k.box(GOLD_L, 1.5, 0.1, 1.5, 0, -7.55, 0)
  if (full) {
    k.box(IRON, 1.44, 0.06, 1.44, 0, -8.2, 0)
    k.box(IRON, 1.44, 0.06, 1.44, 0, -7.85, 0)
    for (const sx of [-1, 1]) k.cyl(CREAM, 0.16, 0.16, 0.3, 6, sx * 0.8, -8.35, 0)
  }
}

/** 桌面 3 艘错落编队（主球 + 左后蔚蓝护航 + 右前晨曦粉护航）；移动 1 艘 10 瓣主球。lit 参数仅为接口一致，舰队顶点一律进 k。 */
export function drawBalloonFleet(k: Kit, lit: Kit | null, mobile: boolean): {fleetCount: number} {
  void lit
  if (mobile) {
    balloon(k, MOBILE_PROFILE, 10, 1, RED, GOLD, 10, false)
    return {fleetCount: 1}
  }
  balloon(k, MAIN_PROFILE, 16, 2, RED, GOLD, 16, true)
  balloon(k.at(-13, 6.5, -9, 0.4, 0, 0, 0.68), MAIN_PROFILE, 10, 1, SKY, CREAM, 10, false)
  balloon(k.at(14, -4.5, 8, -0.5, 0, 0, 0.58), MAIN_PROFILE, 10, 1, PINK, GOLD, 10, false)
  return {fleetCount: 3}
}
