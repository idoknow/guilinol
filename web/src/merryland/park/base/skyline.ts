/**
 * 桂北喀斯特群峰剪影环（R2a；替换 mld-karst-peaks ≈ 16k tris → ≤ 3k）。
 *
 * 每座峰 = 一张朝园心的竖向剪影卡：11 点「陡壁穹顶」轮廓（y = H(1 − |u|^2.5)^0.4，|u| = 1 处 0.12H 裙边收到 1.3），20 tris；
 * 三层环（园心 80, −40）：近层 1250–1500 m 深青绿 / 中层 1900–2300 m 灰青 / 远层 2700–3300 m 淡紫灰（导览图层次），
 * 峰脚向雾色渐变；约一半主峰带伴峰（细高石柱或矮锥，径向错开 ≥ 15 m 防 Z 冲突）——保留兴安孤峰 + 峰丛的识别度。
 * 法线 = 朝园心 0.35 + 向上 0.94（日照均匀、无硬明暗面）；进倒影层，不投 / 收阴影。
 */
import * as THREE from 'three'
import { seeded } from '../build.ts'
import { MLD_SKYLINE_TONES } from '../style/palette.ts'
import { linearRgb } from '../style/toon.ts'

export const SKYLINE_CENTER = { x: 80, z: -40 } as const
export const SKYLINE_MAX_TRIS = 3000

const BASE_Y = -25
const PROFILE_U = [-1.3, -1.0, -0.85, -0.6, -0.3, 0, 0.3, 0.6, 0.85, 1.0, 1.3] as const
const TRIS_PER_PEAK = (PROFILE_U.length - 1) * 2

interface Layer {
  readonly count: number
  readonly r0: number
  readonly r1: number
  readonly h0: number
  readonly h1: number
  readonly tone: number
  /** 带伴峰的概率。 */
  readonly companion: number
}

const LAYERS: readonly Layer[] = [
  { count: 20, r0: 1250, r1: 1500, h0: 80, h1: 160, tone: 0, companion: 0.6 },
  { count: 26, r0: 1900, r1: 2300, h0: 120, h1: 230, tone: 1, companion: 0.6 },
  { count: 30, r0: 2700, r1: 3300, h0: 150, h1: 290, tone: 2, companion: 0.5 },
]

/** 归一轮廓高（0..1）。 */
function profile(u: number): number {
  const a = Math.abs(u)
  if (a >= 1) return 0.12 * Math.max(0, 1 - (a - 1) / 0.3)
  return Math.max(0.12, Math.pow(1 - Math.pow(a, 2.5), 0.4))
}

class CardStream {
  readonly p: number[] = []
  readonly n: number[] = []
  readonly c: number[] = []
  tris = 0
  vert(x: number, y: number, z: number, n: THREE.Vector3, c: readonly number[]): void {
    this.p.push(x, y, z)
    this.n.push(n.x, n.y, n.z)
    this.c.push(c[0], c[1], c[2])
  }
}

const mixRgb = (a: readonly number[], b: readonly number[], t: number, k: number): number[] => [
  (a[0] + (b[0] - a[0]) * t) * k,
  (a[1] + (b[1] - a[1]) * t) * k,
  (a[2] + (b[2] - a[2]) * t) * k,
]

/**
 * 一张剪影卡：中心距园心 d、方位 ang，高 H、半宽 W。CCW 绕序朝园心（材质仍双面，倒影相机安全）。
 */
function card(out: CardStream, ang: number, d: number, H: number, W: number, tone: number, rnd: () => number): void {
  const t = MLD_SKYLINE_TONES[Math.min(MLD_SKYLINE_TONES.length - 1, tone)]
  const top = linearRgb(t.top)
  const foot = linearRgb(t.foot)
  const k = 0.94 + rnd() * 0.12
  const cx = SKYLINE_CENTER.x + Math.cos(ang) * d
  const cz = SKYLINE_CENTER.z + Math.sin(ang) * d
  const tx = -Math.sin(ang)
  const tz = Math.cos(ang)
  const n = new THREE.Vector3(-Math.cos(ang) * 0.35, 0.94, -Math.sin(ang) * 0.35).normalize()
  const pts = PROFILE_U.map((u, i) => {
    const edge = i === 0 || i === PROFILE_U.length - 1
    const h = H * profile(u) * (edge ? 1 : 0.96 + rnd() * 0.08)
    return { x: cx + tx * u * W, z: cz + tz * u * W, y: h, col: mixRgb(foot, top, Math.pow(Math.min(1, h / H), 0.7), k) }
  })
  const base = mixRgb(foot, foot, 0, k)
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i]
    const b = pts[i + 1]
    out.vert(a.x, BASE_Y, a.z, n, base)
    out.vert(b.x, BASE_Y, b.z, n, base)
    out.vert(b.x, b.y, b.z, n, b.col)
    out.vert(a.x, BASE_Y, a.z, n, base)
    out.vert(b.x, b.y, b.z, n, b.col)
    out.vert(a.x, a.y, a.z, n, a.col)
  }
  out.tris += TRIS_PER_PEAK
}

/** 群峰剪影环几何（园区局部坐标，非索引：position / normal / color）。 */
export function buildSkyline(seed = 5181): THREE.BufferGeometry {
  const rnd = seeded(seed)
  const out = new CardStream()
  const room = () => out.tris + TRIS_PER_PEAK <= SKYLINE_MAX_TRIS
  for (const L of LAYERS) {
    const off = rnd() * Math.PI * 2
    const step = (Math.PI * 2) / L.count
    for (let i = 0; i < L.count && room(); i++) {
      const ang = off + i * step + (rnd() - 0.5) * step * 0.7
      const d = L.r0 + rnd() * (L.r1 - L.r0)
      const H = L.h0 + rnd() * (L.h1 - L.h0)
      const W = H * (0.3 + rnd() * 0.2)
      card(out, ang, d, H, W, L.tone, rnd)
      if (rnd() >= L.companion || !room()) continue
      // 伴峰：一半细高石柱（半宽 0.18–0.25 H），一半矮锥；沿切向错开、径向前后错 15–55 m。
      const column = rnd() < 0.5
      const H2 = H * (column ? 0.55 + rnd() * 0.3 : 0.4 + rnd() * 0.25)
      const W2 = H2 * (column ? 0.18 + rnd() * 0.07 : 0.35 + rnd() * 0.12)
      const side = rnd() < 0.5 ? -1 : 1
      const d2 = d + (rnd() < 0.5 ? -1 : 1) * (15 + rnd() * 40)
      const ang2 = ang + (side * (W * (0.9 + rnd() * 0.5) + W2 * 0.6)) / d2
      card(out, ang2, d2, H2, W2, L.tone, rnd)
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(out.p, 3))
  g.setAttribute('normal', new THREE.Float32BufferAttribute(out.n, 3))
  g.setAttribute('color', new THREE.Float32BufferAttribute(out.c, 3))
  g.computeBoundingSphere()
  g.computeBoundingBox()
  return g
}
