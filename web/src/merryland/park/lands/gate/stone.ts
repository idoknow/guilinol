/**
 * 正门吉祥物脚下的刻字景石（照 mld-promo-jinian-1210/research/web-photos/gatestone_01.jpg 近景）：扁平不规则的
 * 红褐卧石，左端厚、右端薄，侧壁一层层水平石纹；正面削出一块后仰平面嵌刻字匾，顶面近平（吉祥物站上去）。
 * 低模切面 + 逐面麻点、逐层深浅上色，一块几何并进 solid.gate 桶，不加 DC。
 * 石后棕竹丛、石脚垂草裙也在这里生成（同桶合批）。
 */
import * as THREE from 'three'
import type { Kit } from '../../kits/legacy.ts'

export interface SceneStone {
  /** 半宽（局部 x）。 */
  readonly a: number
  /** 半深（局部 z）。 */
  readonly b: number
  /** 顶面边沿高（中线处）。 */
  readonly h: number
  /** 正面平切：y=0 处 z = front，向上每米后仰 lean。 */
  readonly front: number
  readonly lean: number
  /** 左高右低：端头顶面高差占 h 的比例（局部 -x 端抬、+x 端压）。 */
  readonly tilt: number
}

export const GATE_STONE: SceneStone = { a: 2.5, b: 1.4, h: 0.9, front: 1.0, lean: 0.2, tilt: 0.13 }

/** 红褐卧石：主色 / 浅麻 / 深麻 / 灰褐；顶面受光偏灰粉。 */
const PAL = [0xa97b6e, 0xb98d80, 0x8e675c, 0x9c7a70] as const
const TOP = [0xbea095, 0xb29287, 0xc6aaa0] as const

const N = 2.8
function superR(t: number, s: SceneStone): number {
  const c = Math.abs(Math.cos(t))
  const d = Math.abs(Math.sin(t))
  return 1 / Math.pow(Math.pow(c / s.a, N) + Math.pow(d / s.b, N), 1 / N)
}

/** 左高右低的顶面抬升（米）。 */
const tiltAt = (s: SceneStone, x: number) => s.tilt * s.h * (-x / s.a)

/** 景石几何（非索引、逐面上色；局部原点 = 石底中心，正面朝 +z）。 */
export function sceneStoneGeo(s: SceneStone, seg: number, seed = 3): THREE.BufferGeometry {
  // 侧壁圈：[高度比, 收分, 起伏]；0.34–0.8 之间进出交错，做出一层层石纹台阶
  const rings: readonly [number, number, number][] = [
    [-0.05, 0.97, 0.05], [0.18, 1.0, 0.06], [0.34, 1.014, 0.07], [0.46, 0.99, 0.07], [0.62, 1.0, 0.06],
    [0.8, 0.965, 0.05], [0.92, 0.9, 0.04], [1.0, 0.78, 0.03], [1.04, 0.42, 0.01],
  ]
  const TOP_FROM = 6
  const pts: THREE.Vector3[][] = rings.map(([fy, k, wob], j) => {
    const row: THREE.Vector3[] = []
    for (let i = 0; i < seg; i++) {
      const t = (i / seg) * Math.PI * 2
      // 正面（+z，θ≈π/2）不加起伏：刻字面要平；背面多一道低频鼓包，平面不规则
      const fw = Math.max(0, Math.sin(t)) ** 2
      const back = Math.max(0, -Math.sin(t))
      const n = 1 + ((Math.sin(3 * t + seed + j * 0.7) * 0.6 + Math.sin(7 * t + seed * 2.1 + j) * 0.4) * wob + Math.sin(2 * t + seed * 0.4) * 0.05 * back) * (1 - fw)
      const r = superR(t, s) * k * n
      const x = Math.cos(t) * r
      let y = fy * s.h + tiltAt(s, x) * Math.min(1, Math.max(0, (fy - 0.2) / 0.6))
      if (fy >= 0.9) y += Math.sin(2 * t + seed) * 0.03 + Math.sin(5 * t + seed * 1.7) * 0.018
      let z = Math.sin(t) * r
      const zf = s.front - s.lean * Math.max(0, y)
      if (z > zf) z = zf
      row.push(new THREE.Vector3(x, y, z))
    }
    return row
  })
  const top = new THREE.Vector3(0, s.h * 1.06, 0)
  const pos: number[] = []
  const col: number[] = []
  const c = new THREE.Color()
  let face = 0
  const tri = (p: THREE.Vector3, q: THREE.Vector3, r: THREE.Vector3, band: number) => {
    pos.push(p.x, p.y, p.z, q.x, q.y, q.z, r.x, r.y, r.z)
    const hsh = Math.sin(face++ * 12.9898 + seed * 78.233) * 43758.5453
    const f = hsh - Math.floor(hsh)
    if (band >= TOP_FROM) c.setHex(TOP[Math.floor(f * TOP.length)])
    else {
      c.setHex(PAL[Math.floor(f * PAL.length)])
      // 石纹：隔层压暗一档
      if (band % 2 === 1) c.multiplyScalar(0.88)
    }
    for (let i = 0; i < 3; i++) col.push(c.r, c.g, c.b)
  }
  for (let j = 0; j + 1 < pts.length; j++) {
    const lo = pts[j]
    const hi = pts[j + 1]
    for (let i = 0; i < seg; i++) {
      const i2 = (i + 1) % seg
      tri(lo[i], hi[i2], lo[i2], j)
      tri(lo[i], hi[i], hi[i2], j)
    }
  }
  const last = pts[pts.length - 1]
  for (let i = 0; i < seg; i++) tri(last[i], top, last[(i + 1) % seg], TOP_FROM)
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
  g.computeVertexNormals()
  return g
}

/** 刻字匾所在平切面：给匾中心高 y，返回局部 z 与后仰角（绕 x 轴，负 = 顶向后）。 */
export function stoneFaceAt(s: SceneStone, y: number): { z: number; rx: number } {
  return { z: s.front - s.lean * y, rx: -Math.atan(s.lean) }
}

/** 顶面站立高（吉祥物脚底）：中线 h 再加左高右低。 */
export function stoneTopY(s: SceneStone, x: number): number {
  return s.h * 1.02 + tiltAt(s, x)
}

/** 石底沿在 x 处的正面 z（贴着石脚种垂草）。 */
function rimZ(s: SceneStone, x: number): number {
  const u = Math.min(0.999, Math.abs(x) / (s.a * 0.97))
  return Math.min(s.front, s.b * 0.97 * Math.pow(1 - Math.pow(u, N), 1 / N))
}

const PALM = [0x3f7a34, 0x4d8c3c, 0x2f6a2c, 0x5a9a44] as const
const GRASS = [0x2c5a2a, 0x36692f, 0x24502a] as const

/** 细长压扁叶片：从 (x,y,z) 沿方位 az、离竖直 th 伸出，长 2L、宽 w·L。 */
function blade(k: Kit, c: number, x: number, y: number, z: number, az: number, th: number, L: number, w: number): void {
  const st = Math.sin(th)
  k.at(x + Math.sin(az) * st * L, y + Math.cos(th) * L, z + Math.cos(az) * st * L, az, th).ball(c, L, 0, 0, 0, 4, 3, 1, w, 0.05)
}

/**
 * 石后棕竹丛 + 石脚垂草裙（照 gatestone_01：吉祥物身后一片扇叶棕竹，石脚一圈下垂的沿阶草）。
 * k = 景石所在局部系（x 与石心对齐，正面 +z），oz 为石心的局部 z。
 */
export function stonePlants(k: Kit, D: boolean, s: SceneStone, oz: number): void {
  // 棕竹：每丛几根细秆，秆顶一把扇叶
  const clumps: readonly [number, number, number][] = [
    [-2.5, -0.55, 1.0], [-1.4, -1.25, 1.25], [0.1, -1.45, 1.3], [1.5, -1.2, 1.2], [2.6, -0.5, 0.95],
    [-3.0, 0.75, 0.7], [3.05, 0.8, 0.65],
  ]
  const stalks = D ? 5 : 3
  const leaves = D ? 9 : 6
  clumps.forEach(([cx, cz, hs], ci) => {
    for (let si = 0; si < stalks; si++) {
      const sa = si * 2.399 + ci
      const sr = 0.12 + (si % 3) * 0.1
      const x = cx + Math.cos(sa) * sr
      const z = oz + cz + Math.sin(sa) * sr * 0.7
      const top = hs * (0.75 + ((si * 37 + ci * 11) % 10) * 0.05) + s.h * 0.8
      k.cyl(0x2f4a24, 0.022, 0.016, top, 4, x, 0.05, z)
      for (let li = 0; li < leaves; li++) {
        const az = (li / leaves) * Math.PI * 2 + sa * 0.5
        blade(k, PALM[(li + si + ci) % 4], x, top + 0.05, z, az, 0.7 + ((li * 13 + si) % 5) * 0.2, 0.3 + ((li + si) % 3) * 0.04, 0.3)
      }
    }
  })
  // 石脚垂草裙：沿正面和两侧，一簇簇贴地往外下垂（草尖不过 0.3 m，只半掩匾下沿）
  const tufts = D ? 15 : 9
  const blades = D ? 5 : 4
  for (let ti = 0; ti < tufts; ti++) {
    const x = -s.a * 0.92 + (ti / (tufts - 1)) * s.a * 1.84
    const z = oz + rimZ(s, x) + 0.1
    const out = Math.atan2(x / s.a, 1) * 0.9
    for (let bi = 0; bi < blades; bi++) {
      const az = out + (bi / (blades - 1) - 0.5) * 1.9
      blade(k, GRASS[(bi + ti) % 3], x, 0.08, z, az, 1.22 + ((bi * 7 + ti) % 3) * 0.12, 0.22 + ((bi + ti) % 3) * 0.04, 0.12)
    }
  }
}
