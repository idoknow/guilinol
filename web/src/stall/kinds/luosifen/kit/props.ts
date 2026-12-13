import {BoxGeometry} from 'three'
import {type Mesher, hash01, type Vec3} from './mesher'

/** 两个摊种共用的街边道具：折叠桌、塑料凳、液化气罐、灯泡串、垃圾桶、啤酒箱。坐标都是底面中心。 */

export const STOOL_COLORS = [0xc8322b, 0x2766b0, 0xd8a321, 0x2f8a4a] as const

/** 折叠方桌：白色桌面 + 钢管 X 腿。 */
export function foldTable(m: Mesher, at: Vec3, yaw = 0, top = 0xe9e5da, w = 0.8, d = 0.6, h = 0.72): void {
  const [x, y, z] = at
  const c = Math.cos(yaw),
    s = Math.sin(yaw)
  const p = (lx: number, ly: number, lz: number): Vec3 => [x + lx * c + lz * s, y + ly, z - lx * s + lz * c]
  m.boxOn(w, 0.03, d, top, p(0, h - 0.03, 0), {rot: [0, yaw, 0]})
  m.box(w, 0.06, 0.02, 0xbdb8ac, p(0, h - 0.06, d / 2 - 0.01), {rot: [0, yaw, 0]})
  m.box(w, 0.06, 0.02, 0xbdb8ac, p(0, h - 0.06, -d / 2 + 0.01), {rot: [0, yaw, 0]})
  const steel = 0x9aa0a3
  for (const sx of [-1, 1]) {
    m.rod(p(sx * (w / 2 - 0.05), 0, -d / 2 + 0.05), p(sx * (w / 2 - 0.05), h - 0.05, d / 2 - 0.05), 0.013, steel)
    m.rod(p(sx * (w / 2 - 0.05), 0, d / 2 - 0.05), p(sx * (w / 2 - 0.05), h - 0.05, -d / 2 + 0.05), 0.013, steel)
  }
}

/** 方塑料凳（夜市那种）：方凳面 + 一圈裙边 + 四条外撇的腿，凳面中间一道提手缝。 */
export function stool(m: Mesher, at: Vec3, color: number, yaw = 0, h = 0.43): void {
  const [x, y, z] = at
  const c = Math.cos(yaw),
    s = Math.sin(yaw)
  const p = (lx: number, ly: number, lz: number): Vec3 => [x + lx * c + lz * s, y + ly, z - lx * s + lz * c]
  const rot: Vec3 = [0, yaw, 0]
  m.boxOn(0.29, 0.03, 0.29, color, p(0, h - 0.03, 0), {rot})
  m.boxOn(0.27, 0.06, 0.27, darken(color, 0.9), p(0, h - 0.09, 0), {rot})
  m.boxOn(0.1, 0.004, 0.025, darken(color, 0.45), p(0, h, 0), {rot})
  for (const sx of [-1, 1])
    for (const sz of [-1, 1])
      m.add(
        new BoxGeometry(0.05, h - 0.08, 0.05).translate(0, (h - 0.08) / 2, 0),
        darken(color, 0.95),
        p(sx * 0.12, 0, sz * 0.12),
        {rot: [sz * 0.08, yaw, -sx * 0.08]},
      )
}

/** 液化气罐：银灰罐身 + 红腰带 + 阀门。 */
export function gasTank(m: Mesher, at: Vec3): void {
  const [x, y, z] = at
  m.lathe(
    [
      [0.0, 0],
      [0.13, 0.0],
      [0.15, 0.05],
      [0.15, 0.42],
      [0.12, 0.5],
      [0.05, 0.54],
      [0.0, 0.54],
    ],
    0xa7b0b3,
    [x, y + 0.04, z],
    12,
  )
  m.cyl(0.152, 0.152, 0.06, 0xc8322b, [x, y + 0.24, z], 12, {open: true})
  m.cyl(0.14, 0.14, 0.05, 0x6a7073, [x, y, z], 12)
  m.cyl(0.025, 0.025, 0.08, 0x3d4245, [x, y + 0.58, z], 6)
  m.box(0.08, 0.02, 0.02, 0x3d4245, [x, y + 0.65, z])
}

/** 一串灯泡：沿折线挂，线下垂。返回灯泡中心（给摊灯定位）。 */
export function bulbString(m: Mesher, pts: readonly Vec3[], perSeg: number, sag: number, warm = 0xffb35c): Vec3[] {
  const bulbs: Vec3[] = []
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, ay, az] = pts[i],
      [bx, by, bz] = pts[i + 1]
    let prev: Vec3 = [ax, ay, az]
    const steps = perSeg * 3
    for (let k = 1; k <= steps; k++) {
      const t = k / steps
      const dip = Math.sin(t * Math.PI) * sag
      const cur: Vec3 = [ax + (bx - ax) * t, ay + (by - ay) * t - dip, az + (bz - az) * t]
      m.rod(prev, cur, 0.004, 0x1c1c1c, 3)
      prev = cur
      if (k % 3 === 2) {
        const [cx, cy, cz] = cur
        m.rod([cx, cy, cz], [cx, cy - 0.05, cz], 0.006, 0x1c1c1c, 4)
        m.ball(0.032, warm, [cx, cy - 0.085, cz], 1, {glow: [0.35, 1.5], flat: true})
        bulbs.push([cx, cy - 0.085, cz])
      }
    }
  }
  return bulbs
}

/** 绿色带盖垃圾桶。 */
export function trashBin(m: Mesher, at: Vec3, color = 0x2f8a4a): void {
  const [x, y, z] = at
  m.cyl(0.2, 0.17, 0.62, color, [x, y, z], 10)
  m.cyl(0.215, 0.215, 0.05, darken(color, 0.8), [x, y + 0.62, z], 10)
}

/** 啤酒箱一摞：塑料筐 + 绿瓶颈。 */
export function beerCrates(m: Mesher, at: Vec3, layers: number, yaw = 0, color = 0xd8a321): void {
  const [x, y, z] = at
  for (let l = 0; l < layers; l++) {
    const yy = y + l * 0.28
    m.boxOn(0.4, 0.26, 0.3, color, [x, yy, z], {rot: [0, yaw + (hash01(l + x) - 0.5) * 0.12, 0]})
    if (l === layers - 1) {
      const c = Math.cos(yaw),
        s = Math.sin(yaw)
      for (let i = 0; i < 4; i++)
        for (let j = 0; j < 3; j++) {
          const lx = -0.15 + i * 0.1,
            lz = -0.1 + j * 0.1
          m.cyl(0.018, 0.024, 0.12, 0x2c6b3a, [x + lx * c + lz * s, yy + 0.2, z - lx * s + lz * c], 6)
        }
    }
  }
}

export function darken(hex: number, k: number): number {
  const r = (hex >> 16) & 255,
    g = (hex >> 8) & 255,
    b = hex & 255
  return (Math.round(r * k) << 16) | (Math.round(g * k) << 8) | Math.round(b * k)
}
