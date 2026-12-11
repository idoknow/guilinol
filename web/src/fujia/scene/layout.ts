/**
 * 沙盘版图：外轮廓、漓江、两江四湖、32 格游线、各片区，以及地形高度。
 * 单位约 1 = 1 厘米（手作沙盘尺度），北 = -z。示意地理，不按比例。
 */
import * as THREE from 'three'
import {clamp, fbm, noise, smooth} from './util'

/** 版图放大倍数：地理（江、湖、轮廓、片区、格子间距）乘它；房子、人、石板等物件尺度不乘 */
export const S = 1.7
export const WATER_Y = -0.55
export const BED_Y = -1.5
export const PLINTH_BOTTOM = -7

type P = [number, number]

/** 折线距离的网格索引：只查附近格子里的线段，超过 CAP 的一律算 CAP（调用方只关心近处） */
const CAP = 14
class PolyIndex {
  private cells = new Map<number, number[]>()
  private readonly R: number
  constructor(
    private pts: THREE.Vector3[],
    private size = CAP,
  ) {
    this.R = Math.ceil(CAP / size)
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i],
        b = pts[i + 1]
      const x0 = Math.floor(Math.min(a.x, b.x) / size),
        x1 = Math.floor(Math.max(a.x, b.x) / size)
      const z0 = Math.floor(Math.min(a.z, b.z) / size),
        z1 = Math.floor(Math.max(a.z, b.z) / size)
      for (let cx = x0; cx <= x1; cx++)
        for (let cz = z0; cz <= z1; cz++) {
          const k = key(cx, cz)
          const list = this.cells.get(k)
          if (list) list.push(i)
          else this.cells.set(k, [i])
        }
    }
  }
  dist(x: number, z: number): number {
    const {pts, size, R} = this
    const cx = Math.floor(x / size),
      cz = Math.floor(z / size)
    let best = CAP * CAP
    for (let dx = -R; dx <= R; dx++)
      for (let dz = -R; dz <= R; dz++) {
        const list = this.cells.get(key(cx + dx, cz + dz))
        if (!list) continue
        for (const i of list) {
          const a = pts[i],
            b = pts[i + 1]
          const abx = b.x - a.x,
            abz = b.z - a.z
          const t = clamp(((x - a.x) * abx + (z - a.z) * abz) / (abx * abx + abz * abz || 1))
          const ex = a.x + abx * t - x,
            ez = a.z + abz * t - z
          const d = ex * ex + ez * ez
          if (d < best) best = d
        }
      }
    return Math.sqrt(best)
  }
}
const key = (cx: number, cz: number) => (cx + 2048) * 4096 + (cz + 2048)

/** 漓江中线（北 → 南），半宽随 z 变 */
const RIVER: P[] = [
  [30, -92],
  [27, -70],
  [25, -54],
  [23, -40],
  [20, -27],
  [15, -15],
  [12, -3],
  [10, 8],
  [11, 19],
  [13, 30],
  [14, 41],
  [11, 51],
  [5, 60],
  [-2, 70],
  [-7, 92],
]
const v3 = ([x, z]: P) => new THREE.Vector3(x * S, 0, z * S)
export const riverCurve = new THREE.CatmullRomCurve3(RIVER.map(v3), false, 'centripetal')
const RIVER_PTS = riverCurve.getSpacedPoints(600)
export const riverHalfWidth = (z: number) => (2.7 + clamp((z / S + 40) / 120) * 1.4) * 1.35

/** 两江四湖：杉湖（日月双塔）、榕湖，一条水道通漓江 */
export const LAKES = [
  {x: -2, z: -25, rx: 5.6, rz: 3.9, rot: 0.2},
  {x: -10, z: -9, rx: 5, rz: 3.5, rot: -0.35},
].map(l => ({...l, x: l.x * S, z: l.z * S, rx: l.rx * S, rz: l.rz * S}))
/** 榕湖 → 杉湖 → 漓江；过路线处架桥 */
const CHANNEL: P[] = [
  [-10, -9],
  [-7, -17],
  [-2, -25],
  [8, -28.5],
  [21, -30],
]
export const CHANNEL_CURVE = new THREE.CatmullRomCurve3(CHANNEL.map(v3))
const CHANNEL_IX = new PolyIndex(CHANNEL_CURVE.getSpacedPoints(120))
/** 遇龙河：阳朔一段小溪 */
const STREAM: P[] = [
  [-11, 29],
  [-17, 37],
  [-22, 44],
  [-25, 49],
]
export const STREAM_CURVE = new THREE.CatmullRomCurve3(STREAM.map(v3))
const STREAM_IX = new PolyIndex(STREAM_CURVE.getSpacedPoints(90))

const RIVER_IX = new PolyIndex(RIVER_PTS)
export const riverDist = (x: number, z: number) => RIVER_IX.dist(x, z)
export function riverAtZ(z: number): number {
  for (let i = 0; i < RIVER_PTS.length - 1; i++) {
    const a = RIVER_PTS[i],
      b = RIVER_PTS[i + 1]
    if ((a.z - z) * (b.z - z) <= 0) return a.x + (b.x - a.x) * ((z - a.z) / (b.z - a.z || 1))
  }
  return 0
}

function lakeDist(x: number, z: number): number {
  let best = Infinity
  for (const l of LAKES) {
    const c = Math.cos(l.rot),
      s = Math.sin(l.rot)
    const dx = x - l.x,
      dz = z - l.z
    const u = (dx * c - dz * s) / l.rx,
      v = (dx * s + dz * c) / l.rz
    best = Math.min(best, (Math.hypot(u, v) - 1) * Math.min(l.rx, l.rz))
  }
  return best
}

/** 外轮廓：拉长的有机外形，半轴 48 × 82（乘 S），叠低频起伏 */
export function outlineRadius(theta: number): number {
  const a = 48 * S,
    b = 82 * S
  const c = Math.cos(theta),
    s = Math.sin(theta)
  const r = 1 / Math.sqrt((c / a) ** 2 + (s / b) ** 2)
  return (
    r *
    (1 +
      0.045 * Math.sin(theta * 3 + 1.3) +
      0.03 * Math.sin(theta * 7 + 0.4) +
      0.018 * noise(Math.cos(theta) * 3, Math.sin(theta) * 3))
  )
}
export const OUTLINE: P[] = Array.from({length: 240}, (_, i) => {
  const t = (i / 240) * Math.PI * 2,
    r = outlineRadius(t)
  return [Math.cos(t) * r, Math.sin(t) * r]
})

// ───────────── 32 格 ─────────────

/** A 段：十字街出发，沿西边北上，过北边，沿江西岸南下到夜游（0–16） */
const PART_A: P[] = [
  [-27, -15],
  [-30, -32],
  [-26, -50],
  [-15, -62],
  [1, -67],
  [13, -60],
  [15, -46],
  [11, -31],
  [5, -19],
  [3, -7],
  [2, 3],
]
/** C 段：三花酒坊上岸，银子岩、阳朔，沿西边北上回十字街（23–31，再回 0） */
const PART_C: P[] = [
  [1, 57],
  [-11, 64],
  [-24, 60],
  [-33, 48],
  [-38, 32],
  [-38, 15],
  [-35, 1],
  [-27, -15],
]

function spaced(pts: P[], n: number, includeEnd: boolean): THREE.Vector3[] {
  const curve = new THREE.CatmullRomCurve3(pts.map(v3), false, 'centripetal')
  const out: THREE.Vector3[] = []
  const div = includeEnd ? n - 1 : n
  for (let i = 0; i < n; i++) out.push(curve.getPointAt(i / div))
  return out
}

const waterZ = [15, 22, 29, 36, 43, 50].map(z => z * S)
const partA = spaced(PART_A, 17, true)
const partB = waterZ.map(z => new THREE.Vector3(riverAtZ(z), 0, z))
const partC = spaced(PART_C, 9, false)
export const TILE_POS: THREE.Vector3[] = [...partA, ...partB, ...partC]

/** 路线折线（闭合），铺石板路、找地块方向用 */
export const ROUTE = new THREE.CatmullRomCurve3(
  TILE_POS.map(p => p.clone()),
  true,
  'centripetal',
)
const ROUTE_PTS = ROUTE.getSpacedPoints(1000)
const ROUTE_IX = new PolyIndex(ROUTE_PTS)
export const routeDist = (x: number, z: number) => ROUTE_IX.dist(x, z)

/** 每格的朝向（沿路线切线）和房子地块位置（路线外侧 / 内侧择空处） */
export const TILE_DIR: THREE.Vector3[] = TILE_POS.map((_, i) => {
  const a = TILE_POS[(i + 31) % 32],
    b = TILE_POS[(i + 1) % 32]
  return new THREE.Vector3(b.x - a.x, 0, b.z - a.z).normalize()
})

export const isWaterAt = (x: number, z: number) =>
  riverDist(x, z) < riverHalfWidth(z) + 0.6 ||
  lakeDist(x, z) < 0.6 ||
  CHANNEL_IX.dist(x, z) < 1.6 ||
  STREAM_IX.dist(x, z) < 1.4

/** 地标占地：地块房子、峰、城区楼都要让开 */
export interface Anchor {
  tile: number
  x: number
  z: number
  r: number
}
export const ANCHORS: Anchor[] = [
  {tile: 0, x: -21.5, z: -19, r: 2.6},
  {tile: 1, x: -23, z: -28, r: 2.8},
  {tile: 3, x: -22, z: -44, r: 3.2},
  {tile: 4, x: -33, z: -50, r: 3.4},
  {tile: 5, x: -24, z: -65, r: 4.6},
  {tile: 6, x: -12, z: -71, r: 4.2},
  {tile: 8, x: 6, z: -73.5, r: 4.8},
  {tile: 9, x: 18, z: -67, r: 4},
  {tile: 10, x: 31, z: -48, r: 4},
  {tile: 11, x: 18.3, z: -43, r: 2.4},
  {tile: 12, x: 18, z: -37.5, r: 3.4},
  {tile: 13, x: -2, z: -25, r: 3.4},
  {tile: 15, x: -16, z: -5, r: 3},
  {tile: 16, x: -6, z: -1.5, r: 2.6},
  {tile: 17, x: 5.6, z: 12, r: 2.6},
  {tile: 18, x: 18.5, z: 22, r: 4},
  {tile: 19, x: 19.5, z: 31, r: 3},
  {tile: 21, x: 21, z: 42, r: 5.5},
  {tile: 22, x: 19, z: 53, r: 4},
  {tile: 23, x: -3, z: 50, r: 2.6},
  {tile: 24, x: -10, z: 71, r: 4.6},
  {tile: 25, x: -13, z: 55, r: 4},
  {tile: 26, x: -19, z: 41, r: 2.5},
  {tile: 28, x: -30, z: 33, r: 4.2},
  {tile: 29, x: -24, z: 24, r: 5.5},
  {tile: 30, x: -26, z: 11, r: 6},
  {tile: 31, x: -23, z: -3.5, r: 5},
].map(a => ({...a, x: a.x * S, z: a.z * S}))
export const anchorOf = (tile: number) => ANCHORS.find(a => a.tile === tile)
const nearAnchor = (x: number, z: number, pad: number) => ANCHORS.some(a => Math.hypot(x - a.x, z - a.z) < a.r + pad)

export const LOT_POS: THREE.Vector3[] = TILE_POS.map((p, i) => {
  const d = TILE_DIR[i]
  const inward = new THREE.Vector3(-p.x, 0, -p.z).normalize()
  let best: THREE.Vector3 | null = null,
    score = -Infinity
  for (const r of [5.4, 6.6, 8])
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2
      const c = p.clone().add(new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r))
      if (isWaterAt(c.x, c.z) || routeDist(c.x, c.z) < 3.4 || !insideOutline(c.x, c.z, 4) || nearAnchor(c.x, c.z, 2.2))
        continue
      if (TILE_POS.some((q, j) => j !== i && Math.hypot(q.x - c.x, q.z - c.z) < 5)) continue
      const off = new THREE.Vector3(c.x - p.x, 0, c.z - p.z).normalize()
      const sc = off.dot(inward) * 1.2 - Math.abs(off.dot(d)) * 0.6 - r * 0.3
      if (sc > score) {
        score = sc
        best = c
      }
    }
  return best ?? p.clone().addScaledVector(new THREE.Vector3(-d.z, 0, d.x), 5.4)
})

export function insideOutline(x: number, z: number, margin = 0): boolean {
  const t = Math.atan2(z, x)
  return Math.hypot(x, z) < outlineRadius(t) - margin
}

// ───────────── 片区 ─────────────

export const CITY = {x: -10 * S, z: -36 * S, rx: 17 * S, rz: 22 * S}
export const YANGSHUO = {x: -18 * S, z: 50 * S, r: 13 * S}
export const LONGJI = {x: -26 * S, z: 11 * S, r: 6 * S}
export const AIRPORT = {x: -24 * S, z: 24 * S}
export const inCity = (x: number, z: number) => ((x - CITY.x) / CITY.rx) ** 2 + ((z - CITY.z) / CITY.rz) ** 2 < 1
/** 城区里成片住人的程度 0–1：老城中心一团，外圈几簇小街坊，其余是园子、菜地、荷塘 */
export function hamlet(x: number, z: number): number {
  const e = Math.hypot((x - CITY.x) / CITY.rx, (z - CITY.z) / CITY.rz)
  if (e >= 1) return 0
  const core = smooth(0.55, 0.35, e)
  const blob = smooth(-0.04, 0.1, fbm(x * 0.045 + 11, z * 0.045 - 5, 3)) * smooth(1, 0.8, e)
  return Math.max(core, blob)
}

// ───────────── 高度与地色 ─────────────

const terraceH = (x: number, z: number) => {
  const r = Math.hypot(x - LONGJI.x, z - LONGJI.z) / LONGJI.r
  if (r > 1.25) return 0
  const h = (3.4 * (1 - smooth(0, 1.25, r)) + 0.25 * noise(x * 0.4, z * 0.4)) * smooth(2.5, 5, routeDist(x, z))
  return Math.max(0, Math.floor(h / 0.42) * 0.42)
}

/** 地表高度（不含峰）。河床、湖床下沉，路线和城区压平，龙脊做梯田台阶。 */
export function heightAt(x: number, z: number): number {
  let h = 0.45 * fbm((x * 0.045) / S, (z * 0.045) / S) + 0.25
  const flat = Math.max(1 - smooth(1.5, 4.5, routeDist(x, z)), inCity(x, z) ? 0.7 : 0)
  h = h * (1 - flat) + 0.25 * flat
  const t = terraceH(x, z)
  if (t > 0) h = Math.max(h, t + 0.25)
  const rd = riverDist(x, z) - riverHalfWidth(z)
  const ld = Math.min(lakeDist(x, z), CHANNEL_IX.dist(x, z) - 1.1, STREAM_IX.dist(x, z) - 0.9)
  const wd = Math.min(rd, ld)
  if (wd < 2.2) h = BED_Y + (h - BED_Y) * smooth(-0.6, 2.2, wd)
  return h
}

export interface Ground {
  h: number
  r: number
  g: number
  b: number
  wet: number
}

const C = (hex: string) => new THREE.Color(hex)
const GRASS = [C('#6f8f4b'), C('#7e9c55'), C('#66854a')]
const FIELDS = [C('#a8b25a'), C('#86a24f'), C('#c4b673'), C('#6f9550'), C('#9fb866')]
const CITY_GROUND = C('#bdb6a3')
const STREET = C('#d9d1bd')
const FIELD_PATH = C('#a89a72')
const ROAD = C('#ddd3b8')
const SAND = C('#cdbf98')
const BED = C('#46685d')
const TERRACE_TOP = C('#9fbf5e')
const TERRACE_WALL = C('#5c6e3a')
const tmp = new THREE.Color()

/** 地色：草地、田块拼布、城区街格、石板路、河滩、河床、梯田 */
export function groundAt(x: number, z: number, h: number): Ground {
  const n = noise(x * 0.3, z * 0.3)
  tmp.copy(GRASS[Math.floor(n * 3 + 3) % 3])
  // 田块：方格错位拼布
  const fx = Math.floor((x + noise(z * 0.05, 1) * 4) / 4.2),
    fz = Math.floor((z + noise(x * 0.05, 2) * 4) / 3.4)
  const fieldPick = Math.abs((fx * 7349 + fz * 1931) % 5)
  const farm = smooth(0.1, 0.5, fbm((x * 0.03) / S + 7, (z * 0.03) / S - 3)) * (1 - (inCity(x, z) ? 1 : 0))
  if (farm > 0.5) tmp.lerp(FIELDS[fieldPick], 0.85)
  if (inCity(x, z)) {
    if (hamlet(x, z) > 0.45) {
      tmp.copy(CITY_GROUND)
      const gx = Math.abs(((x + 400) % 5.2) - 2.6),
        gz = Math.abs(((z + 400) % 6.3) - 3.15)
      if (gx > 2.35 || gz > 2.9) tmp.copy(STREET)
    } else if (fbm(x * 0.07 + 3, z * 0.07 - 9, 2) > -0.08) {
      // 城边菜园：小块拼布，田埂一格宽
      const px = Math.floor((x + 400) / 3.4),
        pz = Math.floor((z + 400) / 2.6)
      tmp.lerp(FIELDS[Math.abs((px * 7349 + pz * 1931) % 5)], 0.8)
      const ex = Math.abs(((x + 400) % 3.4) - 1.7),
        ez = Math.abs(((z + 400) % 2.6) - 1.3)
      if (ex > 1.35 || ez > 1.05) tmp.copy(FIELD_PATH)
    }
  }
  const t = terraceH(x, z)
  if (t > 0) {
    const frac = (h - 0.25) / 0.42 - Math.floor((h - 0.25) / 0.42)
    tmp.copy(frac < 0.2 ? TERRACE_WALL : TERRACE_TOP)
  }
  const rd = routeDist(x, z)
  if (rd < 1.9 && h > WATER_Y) tmp.lerp(ROAD, smooth(1.9, 1.1, rd))
  let wet = 0
  if (h < WATER_Y + 0.5) {
    tmp.lerp(SAND, smooth(WATER_Y + 0.5, WATER_Y + 0.05, h))
    wet = 0.5
  }
  if (h < WATER_Y) {
    tmp.lerp(BED, smooth(WATER_Y, BED_Y + 0.3, h))
    wet = 1
  }
  const j = 1 + n * 0.05
  return {h, r: tmp.r * j, g: tmp.g * j, b: tmp.b * j, wet}
}

/** 峰的密度：漓江两岸和阳朔最密，城区、路线、水面没有 */
export function peakDensity(x: number, z: number): number {
  if (!insideOutline(x, z, 3)) return 0
  if (routeDist(x, z) < 6.5) return 0
  if (riverDist(x, z) < riverHalfWidth(z) + 2.2) return 0
  if (lakeDist(x, z) < 2.5) return 0
  if (Math.hypot(x - LONGJI.x, z - LONGJI.z) < LONGJI.r * 1.4) return 0
  if (nearAnchor(x, z, 2)) return 0
  if (STREAM_IX.dist(x, z) < 3) return 0
  if (LOT_POS.some(l => Math.hypot(l.x - x, l.z - z) < 5)) return 0
  if (inCity(x, z)) return 0.05
  let d = 0.35 + 0.4 * smooth(-0.2, 0.5, fbm((x * 0.05) / S + 3, (z * 0.05) / S))
  if (z > 0 && z < 60 * S) d += 0.25
  if (x > 22 * S) d += 0.3
  return clamp(d)
}
