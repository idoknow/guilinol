/**
 * 次世代「南洋破浪飞艇」：3 艘 × 4 关节（船壳 / 左水翼 / 右水翼 / 尾舵）合成 1 个 Mesh（1 DC）。
 * 顶点属性 aPart(0..11) 选 uniform mat4 uParts[i] 在 GPU 里摆关节（同 partRig 写法，零 CPU 顶点重传）；
 * aBoat(0..2) × aZone(0 船壳 / 1 柚木甲板 / 2 鎏金边饰 / 3 发光引擎灯眼 / 4 深铁机械) 在片元里取每船涂装。
 * 船局部系：原点 = 槽心，+z 船头，+x 左舷。主壳半宽 1.045..1.05（包覆旧红黄方块且 < 滑槽内壁 1.08），
 * 平底小倒角：z ∈ [-2.78, 2.78] 底高 0.03、y = 0.035 即达 0.985 半宽，y ∈ [0.52, 0.72] 外舷竖直 ≥ 1.045；
 * 鎏金艇艏前探至 z = 3.38 / 上缘 1.24，船首金冠导流脊再前探至 z = 3.62 / 顶 1.46；乘客头顶 y ∈ [1.12, 1.55] 留空。
 * 材质不开 clear：第一视角坐进座舱时船头护杠照常可见。
 */
import * as THREE from 'three'
import type { ModCtx } from '../../mods/host.ts'
import { createToonMaterial } from '../../style/toon.ts'
import { craftById, type CraftDef } from './economy.ts'

export interface SurfCraftState {
  /** 0 号船相位（秒，0..60）。 */
  readonly u: number
  /** 0 号船横向速度（水翼差动与尾舵转角）。 */
  readonly helmV: number
  /** 0..1 涡轮激活强度。 */
  readonly boost: number
  /** 0..1 FEVER 金身强度。 */
  readonly fever: number
  /** 0 号船当前涂装。 */
  readonly craft: CraftDef
  /** 0..1 夜景强度。 */
  readonly night: number
  /** 全局时钟（秒）。 */
  readonly t: number
}

export interface SurfCrafts {
  readonly mesh: THREE.Mesh
  readonly tri: number
  /** 每帧更新 3 艘船的 12 个关节矩阵与材质 uniform。 */
  update(
    poseFn: (boat: number, out: THREE.Matrix4) => void,
    phaseFn: (boat: number) => number,
    state: SurfCraftState,
  ): void
  setVisible(v: boolean): void
  dispose(): void
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const smooth = (t: number) => {
  const x = clamp(t, 0, 1)
  return x * x * (3 - 2 * x)
}

/** 水翼展开度：滑槽收折 0 → 落水 30.0..30.8 液压展开 1 → 回港 56.5..58.0 收拢停泊。 */
export function wingDeployOf(u: number): number {
  if (!(u >= 30.0)) return 0
  if (u < 30.8) return smooth((u - 30.0) / 0.8)
  if (u < 56.5) return 1
  if (u < 58.0) return 1 - smooth((u - 56.5) / 1.5)
  return 0
}

// ── 几何构建（非索引三角面汤，逐顶点法线 / AO 明暗 / 分区） ────────────────

type V3 = [number, number, number]
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
const unit = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1
  return [a[0] / l, a[1] / l, a[2] / l]
}

class Sink {
  pos: number[] = []
  nor: number[] = []
  col: number[] = []
  zone: number[] = []

  vert(p: V3, n: V3, shade: number, zone: number): void {
    this.pos.push(p[0], p[1], p[2])
    this.nor.push(n[0], n[1], n[2])
    this.col.push(shade, shade, shade)
    this.zone.push(zone)
  }

  tri(a: V3, b: V3, c: V3, zone: number, shade = 1): void {
    const n = unit(cross(sub(b, a), sub(c, a)))
    this.vert(a, n, shade, zone)
    this.vert(b, n, shade, zone)
    this.vert(c, n, shade, zone)
  }

  triN(a: V3, b: V3, c: V3, na: V3, nb: V3, nc: V3, zone: number, sa: number, sb: number, sc: number): void {
    this.vert(a, na, sa, zone)
    this.vert(b, nb, sb, zone)
    this.vert(c, nc, sc, zone)
  }

  quad(a: V3, b: V3, c: V3, d: V3, zone: number, shade = 1): void {
    this.tri(a, b, c, zone, shade)
    this.tri(a, c, d, zone, shade)
  }

  /** 平滑放样：rings 为等点数闭合截面环（凸形），沿站序挤出；法线按邻域叉积估并按环心朝外。 */
  loft(rings: V3[][], zone: number, shade: number | ((p: V3) => number) = 1, cap0 = false, cap1 = false): void {
    const n = rings.length
    const m = rings[0].length
    const sh = typeof shade === 'function' ? shade : () => shade
    const N: V3[][] = rings.map((ring, i) => {
      const cen: V3 = [0, 0, 0]
      for (const p of ring) {
        cen[0] += p[0] / m
        cen[1] += p[1] / m
        cen[2] += p[2] / m
      }
      return ring.map((p, j) => {
        const jp = ring[(j + 1) % m]
        const jm = ring[(j + m - 1) % m]
        const ip = rings[Math.min(i + 1, n - 1)][j]
        const im = rings[Math.max(i - 1, 0)][j]
        let nv = unit(cross(sub(jp, jm), sub(ip, im)))
        if (dot(nv, sub(p, cen)) < 0) nv = [-nv[0], -nv[1], -nv[2]]
        return nv
      })
    })
    for (let i = 0; i < n - 1; i++) {
      for (let j = 0; j < m; j++) {
        const k = (j + 1) % m
        const A = rings[i][j]
        const B = rings[i][k]
        const C = rings[i + 1][k]
        const D = rings[i + 1][j]
        const na = N[i][j]
        const nb = N[i][k]
        const nc = N[i + 1][k]
        const nd = N[i + 1][j]
        const sa = sh(A)
        const sb = sh(B)
        const sc = sh(C)
        const sd = sh(D)
        if (dot(cross(sub(B, A), sub(C, A)), na) >= 0) {
          this.triN(A, B, C, na, nb, nc, zone, sa, sb, sc)
          this.triN(A, C, D, na, nc, nd, zone, sa, sc, sd)
        } else {
          this.triN(A, C, B, na, nc, nb, zone, sa, sc, sb)
          this.triN(A, D, C, na, nd, nc, zone, sa, sd, sc)
        }
      }
    }
    const cap = (ring: V3[], other: V3[], flip: boolean) => {
      const cen: V3 = [0, 0, 0]
      for (const p of ring) {
        cen[0] += p[0] / m
        cen[1] += p[1] / m
        cen[2] += p[2] / m
      }
      let nv = unit(cross(sub(ring[1], ring[0]), sub(ring[2], ring[0])))
      if (dot(nv, sub(ring[0], other[0])) < 0) nv = [-nv[0], -nv[1], -nv[2]]
      for (let j = 0; j < m; j++) {
        const a = ring[j]
        const b = ring[(j + 1) % m]
        if (dot(cross(sub(a, cen), sub(b, cen)), nv) >= 0 !== flip) this.triN(cen, a, b, nv, nv, nv, zone, sh(cen), sh(a), sh(b))
        else this.triN(cen, b, a, nv, nv, nv, zone, sh(cen), sh(b), sh(a))
      }
    }
    if (cap0) cap(rings[0], rings[1], false)
    if (cap1) cap(rings[n - 1], rings[n - 2], false)
  }

  box(cx: number, cy: number, cz: number, w: number, h: number, d: number, zone: number, shade = 1): void {
    const x0 = cx - w / 2
    const x1 = cx + w / 2
    const y0 = cy - h / 2
    const y1 = cy + h / 2
    const z0 = cz - d / 2
    const z1 = cz + d / 2
    this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], zone, shade)
    this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], zone, shade)
    this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], zone, shade)
    this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], zone, shade)
    this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], zone, shade)
    this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], zone, shade)
  }

  /** 圆管 / 锥管：a → b 轴，两端半径 ra / rb，seg 棱；caps 封端。 */
  tube(a: V3, b: V3, ra: number, rb: number, seg: number, zone: number, shade = 1, caps = false): void {
    const u = unit(sub(b, a))
    const h: V3 = Math.abs(u[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]
    const e1 = unit(cross(h, u))
    const e2 = cross(u, e1)
    const ring = (c: V3, r: number): V3[] =>
      Array.from({ length: seg }, (_, j) => {
        const t = (j / seg) * Math.PI * 2
        const co = Math.cos(t) * r
        const si = Math.sin(t) * r
        return [c[0] + e1[0] * co + e2[0] * si, c[1] + e1[1] * co + e2[1] * si, c[2] + e1[2] * co + e2[2] * si] as V3
      })
    this.loft([ring(a, ra), ring(b, rb)], zone, shade, caps, caps)
  }

  /** 朝 n 的圆盘（灯眼 / 徽记），seg 扇叶。 */
  disc(c: V3, n: V3, r: number, seg: number, zone: number, shade = 1): void {
    const nv = unit(n)
    const h: V3 = Math.abs(nv[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]
    const e1 = unit(cross(h, nv))
    const e2 = cross(nv, e1)
    for (let j = 0; j < seg; j++) {
      const t0 = (j / seg) * Math.PI * 2
      const t1 = ((j + 1) / seg) * Math.PI * 2
      const p: V3 = [c[0] + (e1[0] * Math.cos(t0) + e2[0] * Math.sin(t0)) * r, c[1] + (e1[1] * Math.cos(t0) + e2[1] * Math.sin(t0)) * r, c[2] + (e1[2] * Math.cos(t0) + e2[2] * Math.sin(t0)) * r]
      const q: V3 = [c[0] + (e1[0] * Math.cos(t1) + e2[0] * Math.sin(t1)) * r, c[1] + (e1[1] * Math.cos(t1) + e2[1] * Math.sin(t1)) * r, c[2] + (e1[2] * Math.cos(t1) + e2[2] * Math.sin(t1)) * r]
      this.triN(c, p, q, nv, nv, nv, zone, shade, shade, shade)
    }
  }
}

// ── 主船壳（部件局部 = 船局部） ───────────────────────────────────────────

/** 截面环：半宽 hw、底 yb、顶 yt；平底小倒角（yb+0.005 即达 0.985hw）+ 竖直外舷（包住防撞浮筒 y 0.52..0.72）+ 舷缘收口。 */
export function hullRing(z: number, hw: number, yb: number, yt: number, desk: boolean): V3[] {
  if (!desk) {
    return [
      [0, yb, z],
      [hw * 0.92, yb, z],
      [hw * 0.985, yb + 0.005, z],
      [hw, yb + 0.05, z],
      [hw, yt - 0.01, z],
      [0, yt + 0.005, z],
      [-hw, yt - 0.01, z],
      [-hw, yb + 0.05, z],
      [-hw * 0.985, yb + 0.005, z],
      [-hw * 0.92, yb, z],
    ]
  }
  return [
    [0, yb, z],
    [hw * 0.92, yb, z],
    [hw * 0.985, yb + 0.005, z],
    [hw, yb + 0.05, z],
    [hw, yt - 0.01, z],
    [hw * 0.97, yt - 0.002, z],
    [hw * 0.5, yt, z],
    [0, yt + 0.005, z],
    [-hw * 0.5, yt, z],
    [-hw * 0.97, yt - 0.002, z],
    [-hw, yt - 0.01, z],
    [-hw, yb + 0.05, z],
    [-hw * 0.985, yb + 0.005, z],
    [-hw * 0.92, yb, z],
  ]
}

/** 船壳纵剖站：[z, 半宽, 底高, 顶高]。z ±2.78 内底高 0.03 全包住旧底盒（y 0.05 / z ±2.7）与防撞边（±1.03 / z ±2.73）；
 * 艏部顶缘在 z 2.0..3.05 抬到 1.24，完整包覆旧船头翘块（±1.0 / ≤1.14 / z 1.99..3.01）。 */
export const HULL_STATIONS_DESK: readonly (readonly [number, number, number, number])[] = [
  [-3.02, 0.7, 0.18, 0.7],
  [-2.9, 0.92, 0.1, 0.72],
  [-2.8, 1.045, 0.03, 0.735],
  [-2.2, 1.045, 0.03, 0.735],
  [-1.0, 1.045, 0.03, 0.735],
  [0.2, 1.045, 0.03, 0.735],
  [1.4, 1.045, 0.03, 0.74],
  [2.0, 1.05, 0.03, 0.88],
  [2.5, 1.05, 0.03, 1.12],
  [2.78, 1.05, 0.03, 1.2],
  [3.05, 1.045, 0.28, 1.24],
  [3.2, 0.66, 0.5, 1.18],
  [3.32, 0.3, 0.72, 1.1],
  [3.38, 0.03, 0.92, 1.02],
]
export const HULL_STATIONS_MOB: readonly (readonly [number, number, number, number])[] = [
  [-3.0, 0.72, 0.18, 0.7],
  [-2.8, 1.045, 0.03, 0.735],
  [-1.2, 1.045, 0.03, 0.735],
  [0.4, 1.045, 0.03, 0.735],
  [2.0, 1.05, 0.03, 0.88],
  [2.5, 1.05, 0.03, 1.12],
  [2.78, 1.05, 0.03, 1.2],
  [3.05, 1.045, 0.28, 1.24],
  [3.24, 0.5, 0.6, 1.14],
  [3.38, 0.03, 0.92, 1.02],
]

const SEAT_BACK_Z = [1.05, 0, -1.05, -2.1] as const
const BAR_Z = [1.72, 0.67, -0.38, -1.43] as const

function drawHull(s: Sink, desk: boolean): void {
  const stations = desk ? HULL_STATIONS_DESK : HULL_STATIONS_MOB
  const rings = stations.map(([z, hw, yb, yt]) => hullRing(z, hw, yb, yt, desk))
  // 底部 AO 0.88 → 顶缘 1.05 的雕塑明暗
  s.loft(rings, 0, p => clamp(0.86 + 0.2 * ((p[1] - 0.05) / 0.7), 0.86, 1.05), true, true)

  // 柚木甲板带 + 两侧舷缘压条（z -2.5..1.9，略高于壳顶防 Z-fighting）
  const deckSeg = desk ? 4 : 2
  for (let i = 0; i < deckSeg; i++) {
    const z0 = -2.5 + (4.4 * i) / deckSeg
    const z1 = -2.5 + (4.4 * (i + 1)) / deckSeg
    s.quad([-0.97, 0.748, z1], [0.97, 0.748, z1], [0.97, 0.748, z0], [-0.97, 0.748, z0], 1, 1.0)
  }
  const railSeg = desk ? 6 : 3
  for (const e of [-1, 1]) {
    for (let i = 0; i < railSeg; i++) {
      const z0 = -2.6 + (4.6 * i) / railSeg
      const z1 = -2.6 + (4.6 * (i + 1)) / railSeg
      const a: V3 = [e * 0.99, 0.755, z1]
      const b: V3 = [e * 1.05, 0.737, z1]
      const c: V3 = [e * 1.05, 0.737, z0]
      const d: V3 = [e * 0.99, 0.755, z0]
      // 镜像侧对调绕序，法线朝外不被背面剔除
      if (e > 0) s.quad(a, b, c, d, 1, 0.98)
      else s.quad(a, d, c, b, 1, 0.98)
    }
  }
  // 黄铜铆钉（桌面档，浮筒外缘小方片）
  if (desk) {
    for (const e of [-1, 1]) {
      for (const z of [-2.2, -1.3, -0.4, 0.5, 1.4]) {
        const x = e * 1.047
        const a: V3 = [x, 0.535, z + 0.025]
        const b: V3 = [x, 0.535, z - 0.025]
        const c: V3 = [x, 0.585, z - 0.025]
        const d: V3 = [x, 0.585, z + 0.025]
        if (e > 0) s.quad(a, b, c, d, 2, 1.02)
        else s.quad(a, d, c, b, 2, 1.02)
      }
    }
  }

  // 4 排座背（w1.85 / d0.23 / y 0.59..1.11，四面 ≥1cm 净隙包住旧座椅）+ 顶缘鎏金包边（顶 1.115，绝不进乘客净空 1.12..1.55）
  for (const z of SEAT_BACK_Z) {
    s.box(0, 0.85, z, 1.85, 0.52, 0.23, 0, 0.95)
    s.box(0, 1.085, z, 1.89, 0.06, 0.27, 2, 1.03)
  }
  // 4 排抛光黄铜安全压杠（y 0.94，两端立柱落到船舷 0.62）
  const seg = desk ? 6 : 4
  for (const z of BAR_Z) {
    s.tube([-0.88, 0.94, z], [0.88, 0.94, z], 0.028, 0.028, seg, 2, 1.04)
    for (const e of [-1, 1]) s.tube([e * 0.88, 0.62, z], [e * 0.88, 0.94, z], 0.024, 0.024, 4, 2, 0.98)
  }

  // 波利尼西亚船首金冠：中央破浪导流脊（z 2.55 → 尖端 3.62 / 顶 1.46）+ 双侧鎏金双刃 + 星潮徽灯
  const crown: V3[][] = desk
    ? [
        [[-0.16, 1.2, 2.55], [0, 1.32, 2.55], [0.16, 1.2, 2.55], [0, 1.14, 2.55]],
        [[-0.12, 1.28, 3.05], [0, 1.46, 3.05], [0.12, 1.28, 3.05], [0, 1.2, 3.05]],
        [[-0.07, 1.22, 3.35], [0, 1.38, 3.35], [0.07, 1.22, 3.35], [0, 1.15, 3.35]],
        [[-0.02, 1.1, 3.62], [0, 1.18, 3.62], [0.02, 1.1, 3.62], [0, 1.05, 3.62]],
      ]
    : [
        [[-0.14, 1.2, 2.55], [0, 1.46, 2.55], [0.14, 1.2, 2.55]],
        [[-0.08, 1.22, 3.3], [0, 1.38, 3.3], [0.08, 1.22, 3.3]],
        [[-0.02, 1.1, 3.62], [0, 1.18, 3.62], [0.02, 1.1, 3.62]],
      ]
  s.loft(crown, 2, 1.04, true, false)
  // 双侧破浪刃：从舷缘向前掠出，刃尖收在 z 3.3（仍在 1.05 外宽内）
  const blade: V3[][] = desk
    ? [
        [[-0.3, 1.06, 2.6], [-0.24, 1.12, 2.6], [-0.3, 1.0, 2.6]],
        [[-0.38, 1.14, 2.95], [-0.32, 1.22, 2.95], [-0.38, 1.08, 2.95]],
        [[-0.3, 1.12, 3.3], [-0.27, 1.17, 3.3], [-0.3, 1.08, 3.3]],
      ]
    : [
        [[-0.3, 1.06, 2.6], [-0.24, 1.14, 2.6], [-0.3, 1.0, 2.6]],
        [[-0.3, 1.12, 3.3], [-0.27, 1.17, 3.3], [-0.3, 1.08, 3.3]],
      ]
  for (const e of [1, -1]) {
    const ring = blade.map(r => r.map(([x, y, z]) => [e * -x, y, z] as V3))
    s.loft(e > 0 ? blade : ring, 2, 1.02)
  }
  // 黄铜压条：导流脊两肩各一条
  for (const e of [-1, 1]) {
    const a: V3 = [e * 0.13, 1.26, 2.6]
    const b: V3 = [e * 0.09, 1.32, 3.05]
    const c: V3 = [e * 0.05, 1.26, 3.35]
    const d: V3 = [e * 0.1, 1.2, 2.6]
    if (e > 0) s.quad(a, b, c, d, 2, 1.05)
    else s.quad(a, d, c, b, 2, 1.05)
  }
  // 船首自发光暖金星潮徽灯（朝前上方，夜间随涂装 glow 脉动）
  s.disc([0, 1.35, 2.9], [0, 0.55, 0.84], 0.1, desk ? 6 : 4, 3, 1.0)
  // 双侧碧玉探照艇眼（夜间自发光）
  const eyeSeg = desk ? 6 : 4
  for (const e of [-1, 1]) s.disc([e * 0.6, 0.99, 3.21], [e * 0.55, 0.2, 0.81], 0.085, eyeSeg, 3, 1.0)

  // 船尾双联蒸汽-水力涡轮推进器：斜切导流罩 + 深铁尾盖 + 发光能量核心
  const podSeg = desk ? 8 : 6
  for (const e of [-1, 1]) {
    const x = e * 0.56
    s.loft(
      [
        ringAroundZ(x, 0.62, -2.65, 0.19, podSeg),
        ringAroundZ(x, 0.63, -3.05, 0.24, podSeg),
        ringAroundZ(x, 0.68, -3.28, 0.17, podSeg),
      ],
      0,
      0.92,
    )
    s.disc([x, 0.68, -3.285], [0, 0, -1], 0.17, podSeg, 4, 0.9)
    s.disc([x, 0.68, -3.295], [0, 0, -1], 0.12, 6, 3, 1.0)
  }
  // 尾部拱形整流尾桥（鎏金，z -2.75，拱顶 1.28）
  const arch: V3[][] = (desk
    ? [[-0.56, 0.86], [-0.3, 1.12], [0, 1.28], [0.3, 1.12], [0.56, 0.86]]
    : [[-0.56, 0.86], [0, 1.28], [0.56, 0.86]]
  ).map(([x, y]) => [
    [x, y - 0.035, -2.82],
    [x, y + 0.035, -2.82],
    [x, y + 0.035, -2.68],
    [x, y - 0.035, -2.68],
  ])
  s.loft(arch, 2, 1.0)
}

function ringAroundZ(cx: number, cy: number, z: number, r: number, seg: number): V3[] {
  return Array.from({ length: seg }, (_, j) => {
    const t = (j / seg) * Math.PI * 2
    return [cx + Math.cos(t) * r, cy + Math.sin(t) * r, z] as V3
  })
}

// ── 水翼（局部原点 = 翼根铰接点，翼展沿 side*x） ──────────────────────────

function drawWing(s: Sink, side: 1 | -1, desk: boolean): void {
  const spans = desk ? [0, 0.2, 0.42, 0.54] : [0, 0.3, 0.54]
  const rings = spans.map(x => {
    const k = x / 0.54
    const chord = 0.78 - 0.44 * k
    const le = 0.34 - 0.44 * k
    const t = 0.07 - 0.045 * k
    const px = side * x
    if (!desk) {
      return [
        [px, 0, le],
        [px, t / 2, le + chord * 0.45],
        [px, 0, le + chord],
        [px, -t / 2, le + chord * 0.45],
      ] as V3[]
    }
    return [
      [px, 0, le],
      [px, t / 2, le + chord * 0.3],
      [px, t / 3, le + chord * 0.75],
      [px, 0, le + chord],
      [px, -t / 3, le + chord * 0.75],
      [px, -t / 2, le + chord * 0.3],
    ] as V3[]
  })
  s.loft(rings, 0, 1.0, true, true)
  // 金色前缘饰条
  const leSeg = desk ? 3 : 2
  for (let i = 0; i < leSeg; i++) {
    const k0 = i / leSeg
    const k1 = (i + 1) / leSeg
    const x0 = side * 0.54 * k0
    const x1 = side * 0.54 * k1
    const z0 = 0.34 - 0.44 * k0
    const z1 = 0.34 - 0.44 * k1
    const a: V3 = [x0, 0.02, z0 + 0.05]
    const b: V3 = [x1, 0.015, z1 + 0.04]
    const c: V3 = [x1, 0.015, z1]
    const d: V3 = [x0, 0.02, z0]
    if (side > 0) s.quad(a, b, c, d, 2, 1.04)
    else s.quad(a, d, c, b, 2, 1.04)
  }
  // 翼尖发光航标灯
  s.disc([side * 0.545, 0, -0.1 + 0.17], [side, 0, 0], 0.05, desk ? 6 : 4, 3, 1.0)
}

// ── 尾舵（局部原点 = 铰接点，鳍高 1.05 → 船局部 y 1.83） ──────────────────

function drawRudder(s: Sink, desk: boolean): void {
  const ys = desk ? [0, 0.4, 0.75, 1.05] : [0, 0.55, 1.05]
  const rings = ys.map(y => {
    const k = y / 1.05
    const chord = 0.58 - 0.46 * k
    const zc = -0.01 - 0.11 * k
    const t = 0.08 - 0.055 * k
    return [
      [0, y, zc + chord / 2],
      [t / 2, y, zc],
      [0, y, zc - chord / 2],
      [-t / 2, y, zc],
    ] as V3[]
  })
  s.loft(rings, 0, 0.98, true, true)
  // 鎏金前缘边条
  const seg = desk ? 3 : 2
  for (let i = 0; i < seg; i++) {
    const y0 = (1.05 * i) / seg
    const y1 = (1.05 * (i + 1)) / seg
    const f0 = -0.01 + (0.58 - 0.46 * (y0 / 1.05)) / 2 - 0.11 * (y0 / 1.05)
    const f1 = -0.01 + (0.58 - 0.46 * (y1 / 1.05)) / 2 - 0.11 * (y1 / 1.05)
    s.quad([0.012, y0, f0], [0.012, y1, f1], [-0.012, y1, f1], [-0.012, y0, f0], 2, 1.04)
  }
  // 顶部尾灯
  s.disc([0, 1.06, -0.12], [0, 1, 0], 0.045, desk ? 6 : 4, 3, 1.0)
}

// ── GPU 材质 ──────────────────────────────────────────────────────────────

const VERT_PARS = /* glsl */ `
attribute float aPart;
attribute float aBoat;
attribute float aZone;
uniform mat4 uParts[ 12 ];
varying float vSurfBoat;
varying float vSurfZone;
`
const VERT_NORMAL = /* glsl */ `
vec3 objectNormal = mat3( uParts[ int( aPart + 0.5 ) ] ) * vec3( normal );
#ifdef USE_TANGENT
vec3 objectTangent = vec3( tangent.xyz );
#endif
`
const VERT_BEGIN = /* glsl */ `
vec3 transformed = ( uParts[ int( aPart + 0.5 ) ] * vec4( position, 1.0 ) ).xyz;
vSurfBoat = aBoat;
vSurfZone = aZone;
`
const FRAG_PARS = /* glsl */ `
uniform vec3 uBoatHull[ 3 ];
uniform vec3 uBoatDeck[ 3 ];
uniform vec3 uBoatTrim[ 3 ];
uniform vec3 uBoatGlow[ 3 ];
uniform vec4 uGlowBoost;
uniform float uFever;
uniform float uTime;
varying float vSurfBoat;
varying float vSurfZone;
vec3 scPick3( vec3 a[3], int idx ) {
  if ( idx == 0 ) return a[ 0 ];
  if ( idx == 1 ) return a[ 1 ];
  return a[ 2 ];
}
`
/** 分区涂装 + FEVER 鎏金 + 引擎 / 灯眼自发光（在 toon 调色之前改写 diffuseColor）。 */
const FRAG_ALBEDO = /* glsl */ `
int scB = int( vSurfBoat + 0.5 );
vec3 scHullC = scPick3( uBoatHull, scB );
vec3 scDeckC = scPick3( uBoatDeck, scB );
vec3 scTrimC = scPick3( uBoatTrim, scB );
vec3 scGlowC = scPick3( uBoatGlow, scB );
vec3 scPaint = vSurfZone < 0.5 ? scHullC
  : vSurfZone < 1.5 ? scDeckC
  : vSurfZone < 2.5 ? scTrimC
  : vSurfZone < 3.5 ? scGlowC
  : vec3( 0.045, 0.05, 0.06 );
diffuseColor.rgb *= scPaint;
float scFever = scB == 0 ? uFever : 0.0;
if ( scFever > 0.001 && ( vSurfZone < 0.5 || ( vSurfZone > 1.5 && vSurfZone < 2.5 ) ) ) {
  float scFlow = 0.5 + 0.5 * sin( vMldW.x * 2.4 + vMldW.z * 2.4 - uTime * 6.0 );
  diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.95, 0.72, 0.28 ), scFever * ( 0.30 + 0.28 * scFlow ) );
}
if ( vSurfZone > 2.5 && vSurfZone < 3.5 ) {
  float scPulse = scB == 0 ? uGlowBoost.x : ( scB == 1 ? uGlowBoost.y : uGlowBoost.z );
  totalEmissiveRadiance += scGlowC * ( scPulse * ( 0.30 + 0.70 * uGlowBoost.w ) );
}
`
/** 湿润清漆菲涅尔（船壳）+ 温润黄铜金属高光（鎏金），太阳镜面随影淡出。 */
const FRAG_SPEC = /* glsl */ `
{
  float scNdv = clamp( dot( normal, geometryViewDir ), 0.0, 1.0 );
  float scFres = pow( 1.0 - scNdv, 3.0 );
  #if NUM_DIR_LIGHTS > 0
  vec3 scH = normalize( directionalLights[ 0 ].direction + geometryViewDir );
  vec3 scSpec = directionalLights[ 0 ].color * ( pow( max( dot( normal, scH ), 0.0 ), 90.0 ) * 0.55 * mldSunVis );
  #else
  vec3 scSpec = vec3( 0.0 );
  #endif
  if ( vSurfZone < 0.5 ) {
    outgoingLight += scSpec + vec3( 0.42, 0.55, 0.66 ) * ( scFres * 0.14 );
  } else if ( vSurfZone > 1.5 && vSurfZone < 2.5 ) {
    outgoingLight += scSpec * vec3( 1.0, 0.86, 0.58 ) * 1.25 + vec3( 1.0, 0.78, 0.42 ) * ( scFres * 0.20 );
  }
}
`

// ── 关节姿态 ──────────────────────────────────────────────────────────────

const WING_ROOT: V3 = [0.94, 0.88, -0.35]
const RUDDER_ROOT: V3 = [0, 0.78, -2.95]
/** 收折角 82°（贴舷竖折，总宽 < 滑槽 1.08）→ 展开上反角 5.7°（半宽 ≈ 1.48）。 */
const FOLD_RAD = 1.43
const DIHEDRAL_RAD = 0.1
const RUDDER_MAX = (22 * Math.PI) / 180

export function createSurfCrafts(ctx: ModCtx): SurfCrafts {
  const desk = ctx.toon.tier === 'desktop'
  const pos: number[] = []
  const nor: number[] = []
  const col: number[] = []
  const aPart: number[] = []
  const aBoat: number[] = []
  const aZone: number[] = []
  for (let boat = 0; boat < 3; boat++) {
    for (let joint = 0; joint < 4; joint++) {
      const s = new Sink()
      if (joint === 0) drawHull(s, desk)
      else if (joint === 1) drawWing(s, 1, desk)
      else if (joint === 2) drawWing(s, -1, desk)
      else drawRudder(s, desk)
      const n = s.pos.length / 3
      pos.push(...s.pos)
      nor.push(...s.nor)
      col.push(...s.col)
      aZone.push(...s.zone)
      for (let i = 0; i < n; i++) {
        aPart.push(boat * 4 + joint)
        aBoat.push(boat)
      }
    }
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3))
  geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(nor), 3))
  geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(col), 3))
  geo.setAttribute('aPart', new THREE.BufferAttribute(new Float32Array(aPart), 1))
  geo.setAttribute('aBoat', new THREE.BufferAttribute(new Float32Array(aBoat), 1))
  geo.setAttribute('aZone', new THREE.BufferAttribute(new Float32Array(aZone), 1))
  const tri = pos.length / 9

  const mats = Array.from({ length: 12 }, () => new THREE.Matrix4())
  const hullC = [new THREE.Color(), new THREE.Color(), new THREE.Color()]
  const deckC = [new THREE.Color(), new THREE.Color(), new THREE.Color()]
  const trimC = [new THREE.Color(), new THREE.Color(), new THREE.Color()]
  const glowC = [new THREE.Color(), new THREE.Color(), new THREE.Color()]
  const glowBoost = new THREE.Vector4(0.6, 0.6, 0.6, 0)
  const uniforms = {
    uParts: { value: mats },
    uBoatHull: { value: hullC },
    uBoatDeck: { value: deckC },
    uBoatTrim: { value: trimC },
    uBoatGlow: { value: glowC },
    uGlowBoost: { value: glowBoost },
    uFever: { value: 0 },
    uTime: { value: 0 },
  }
  // 背景船默认 reef / jade，远看五彩缤纷并展示尊享涂装
  const bg = [craftById('reef'), craftById('jade')]
  for (let b = 0; b < 2; b++) {
    hullC[b + 1].setHex(bg[b].hullHex)
    deckC[b + 1].setHex(bg[b].deckHex)
    trimC[b + 1].setHex(bg[b].trimHex)
    glowC[b + 1].setHex(bg[b].glowHex)
  }

  const mat = createToonMaterial(
    ctx.toon.tier,
    { key: 'surf-craft', ink: true, uniforms, fragmentPars: FRAG_PARS, albedo: FRAG_ALBEDO },
    ctx.toon.uniforms,
  )
  const toonCompile = mat.onBeforeCompile
  mat.onBeforeCompile = (shader, renderer) => {
    toonCompile.call(mat, shader, renderer)
    let v = shader.vertexShader
    v = v.replace('#include <common>', () => `#include <common>\n${VERT_PARS}`)
    v = v.replace('#include <beginnormal_vertex>', () => VERT_NORMAL)
    v = v.replace('#include <begin_vertex>', () => VERT_BEGIN)
    shader.vertexShader = v
    shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', () => `${FRAG_SPEC}\n#include <opaque_fragment>`)
  }

  const mesh = new THREE.Mesh(geo, mat)
  mesh.name = 'mld-surf-crafts'
  // far-keep 烘远看代理时按当前姿态摆部件（几何在部件局部系）
  mesh.userData.mldParts = mats
  mesh.castShadow = false
  mesh.receiveShadow = false
  mesh.matrixAutoUpdate = false
  mesh.frustumCulled = false
  mesh.updateMatrix()

  const bm = new THREE.Matrix4()
  const loc = new THREE.Matrix4()
  const rot = new THREE.Matrix4()

  const update: SurfCrafts['update'] = (poseFn, phaseFn, state) => {
    const t = state.t
    for (let b = 0; b < 3; b++) {
      poseFn(b, bm)
      mats[b * 4].copy(bm)
      const deploy = wingDeployOf(phaseFn(b))
      const helm = b === 0 ? state.helmV : Math.sin(t * 0.6 + b * 2.1) * 0.35
      const flare = b === 0 ? clamp(state.boost + state.fever, 0, 1) * deploy : 0
      const diff = clamp(helm * 0.05, -0.12, 0.12)
      for (const side of [1, -1] as const) {
        const lift = FOLD_RAD + (DIHEDRAL_RAD - FOLD_RAD) * deploy + (side === 1 ? diff : -diff)
        loc.makeTranslation(side * WING_ROOT[0], WING_ROOT[1], WING_ROOT[2])
        loc.multiply(rot.makeRotationZ(side * lift))
        loc.multiply(rot.makeRotationY(side * (1 - deploy) * 0.22))
        loc.multiply(rot.makeRotationX(side * clamp(helm * 0.1, -0.22, 0.22)))
        if (flare > 0) loc.multiply(rot.makeScale(1 + 0.1 * flare, 1, 1))
        mats[b * 4 + (side === 1 ? 1 : 2)].multiplyMatrices(bm, loc)
      }
      loc.makeTranslation(RUDDER_ROOT[0], RUDDER_ROOT[1], RUDDER_ROOT[2])
      loc.multiply(rot.makeRotationY(clamp(-helm * 0.175, -RUDDER_MAX, RUDDER_MAX)))
      mats[b * 4 + 3].multiplyMatrices(bm, loc)
    }
    const c = state.craft
    hullC[0].setHex(c.hullHex)
    deckC[0].setHex(c.deckHex)
    trimC[0].setHex(c.trimHex)
    glowC[0].setHex(c.glowHex)
    glowBoost.set(
      clamp(0.6 + 0.15 * Math.sin(t * 6.1) + state.boost * 1.7 + state.fever * 0.5, 0.6, 2.6),
      0.7 + 0.12 * Math.sin(t * 2.3 + 1.7),
      0.7 + 0.12 * Math.sin(t * 2.1 + 4.2),
      clamp(state.night, 0, 1),
    )
    uniforms.uFever.value = clamp(state.fever, 0, 1)
    uniforms.uTime.value = t
  }

  return {
    mesh,
    tri,
    update,
    setVisible(v) {
      mesh.visible = v
    },
    dispose() {
      geo.dispose()
      mat.dispose()
    },
  }
}