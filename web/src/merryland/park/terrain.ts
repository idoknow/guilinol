// @frame survey
/**
 * IDOK-644 v2 · 园区地形（纯函数，零 THREE / DOM）：岸线分类、水深、陆地高程、4 m 细网格缓存。
 *
 * 唯一高程源：`terrainHeight(x, z)`。地形网格（landscape.ts）与碰撞 `floorAt`（collision.ts）都读同一份
 * 4 m 网格缓存 + 同一三角剖分（对角线 b–c），因此脚底与可见地面逐三角严格一致（不穿模、不悬空）。
 *
 * 岸线：网格三角按「有向岸距」做 marching-triangles 切分；陆地片只用陆地高程（landHeight 的延拓值）插值，
 * 水下片全部低于水面直接不画，岸线处由 landscape 补 0.75 m 青灰条石驳岸立面 / 喀斯特崖壁。
 */
import { MLD_SITES } from '../contract.ts'
import { P, PLAN, PLAN_BRIDGES, PLAN_ENABLED, PLAN_TERRAIN } from './plan.ts'
import { distToPolyline, distToRing, distToSegment, insideRing, type Ring, type XZ } from './survey.ts'
import { reliefHeight } from './relief.ts'

export const WATER_Y = -0.75
export const BED_Y = -3.0
export const CHANNEL_BED_Y = -3.2
/** 紧贴岸线的水下地面高（刚好没入水面以下）。 */
export const SHORE_UNDER_Y = -1.05
/** 驳岸 / 崖壁立面下沿。 */
export const WALL_FOOT_Y = -1.7

/** 中央喀斯特林丘（高空飞翔所在）。 */
export const HILL = PLAN_TERRAIN.hill

/** 月老阁湖心岛：北湾小内湖（环形水面）+ 湖心岛 + 一条石堤。 */
export const YUELAO = PLAN_TERRAIN.yuelao

/** 4 m 细网格（顶点数），覆盖全部园区陆地 + 曼佗罗园 + 停车场。 */
export const GRID = PLAN_TERRAIN.grid
/** 外圈 48 m 粗网格向外延伸的格数（与细网格边界对齐：624 / 48 = 13，768 / 48 = 16）。 */
export const COARSE = { step: 48, pad: 28 } as const

// ── 数学 / 噪声 ──────────────────────────────────────────────────────────

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v
}

export function smoothstep(e0: number, e1: number, v: number): number {
  const t = clamp01((v - e0) / (e1 - e0))
  return t * t * (3 - 2 * t)
}

function hash2(ix: number, iz: number): number {
  let h = Math.imul(ix | 0, 374761393) ^ Math.imul(iz | 0, 668265263)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

/** 平滑值噪声 [0, 1)。 */
export function noise2(x: number, z: number): number {
  const ix = Math.floor(x)
  const iz = Math.floor(z)
  const fx = x - ix
  const fz = z - iz
  const ux = fx * fx * (3 - 2 * fx)
  const uz = fz * fz * (3 - 2 * fz)
  const a = hash2(ix, iz)
  const b = hash2(ix + 1, iz)
  const c = hash2(ix, iz + 1)
  const d = hash2(ix + 1, iz + 1)
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz
}

/** 三倍频 fbm [0, 1)。 */
export function fbm(x: number, z: number): number {
  return noise2(x, z) * 0.57 + noise2(x * 2.03 + 17.1, z * 2.03 - 9.4) * 0.29 + noise2(x * 4.11 - 31.7, z * 4.11 + 5.3) * 0.14
}

// ── 岸线分类 ─────────────────────────────────────────────────────────────

export type Surface = 'water' | 'park' | 'outer'

/**
 * R1b-6b 月老堤：堤身跟着真实走线弯——园路 19 尾段（入湖主路）→ 月老阁前廊落点（= paths.ts 栈桥终点），
 * 半宽 CAUSE_WALK_HALF 让 1.25 m 脚圈（SHORE_CLEAR + 人半径）全程落在堤上，不放宽 collision 全局判定。
 */
export const CAUSE_WALK_HALF = 2.8
let cachedCauseLine: readonly XZ[] | null = null
/** 月老堤中线（规划系）：园路 19 倒数第 3 点 → 尾两点 → 月老阁前廊 → 岛心。 */
export function yuelaoCauseLine(): readonly XZ[] {
  if (cachedCauseLine) return cachedCauseLine
  const road = PLAN.internalRoads[19]
  const tail: XZ[] = road && road.length >= 2 ? road.slice(Math.max(0, road.length - 3)).map(p => [p[0], p[1]] as XZ) : []
  const landing: XZ = [MLD_SITES.yuelao.x, MLD_SITES.yuelao.z + 5.1]
  cachedCauseLine = tail.length >= 2 ? [...tail, landing, [YUELAO.x, YUELAO.z]] : [YUELAO.causeA, YUELAO.causeB]
  return cachedCauseLine
}

/** 月老阁内湖「陆地性」有向距离（> 0 陆地，< 0 水面）。只在内湖附近有意义。 */
function pondLandness(x: number, z: number): number {
  const r = Math.hypot(x - YUELAO.x, z - YUELAO.z)
  const line = yuelaoCauseLine()
  const half = line.length > 2 ? CAUSE_WALK_HALF : YUELAO.causeHalf
  const dc = line.length > 2 ? distToPolyline(line, x, z) : distToSegment(x, z, YUELAO.causeA[0], YUELAO.causeA[1], YUELAO.causeB[0], YUELAO.causeB[1])
  return Math.max(r - YUELAO.pondR, YUELAO.isleR - r, half - dc)
}

let cachedParkRings: readonly Ring[] | null = null
function parkRings(): readonly Ring[] {
  return (cachedParkRings ??= [PLAN.eastMainland, PLAN.westIsland, PLAN.parkingLot, PLAN.mantuoluoWalk])
}

/** 园区陆地（东陆地 / 西半岛 / 停车场 / 曼佗罗园可走岸段）——不判水。 */
export function inParkRings(x: number, z: number): boolean {
  for (const r of parkRings()) if (insideRing(r, x, z)) return true
  return false
}

/**
 * 地表分类（判定顺序）：峡谷河道 → 月老阁内湖 → 园区陆地 → 灵湖外轮廓（水）→ 园外陆地。
 */
export function surfaceAt(x: number, z: number): Surface {
  if (insideRing(PLAN.raftingChannel, x, z)) return 'water'
  if (Math.abs(x - YUELAO.x) < YUELAO.pondR + 1 && Math.abs(z - YUELAO.z) < YUELAO.pondR + 1 && pondLandness(x, z) < 0) return 'water'
  if (inParkRings(x, z)) return 'park'
  if (insideRing(PLAN.linghuOuter, x, z)) return 'water'
  return 'outer'
}

export function isWaterAt(x: number, z: number): boolean {
  return surfaceAt(x, z) === 'water'
}

// ── 线段空间哈希（岸距 / 边界距） ───────────────────────────────────────

const HASH_CELL = 16
const HASH_CAP = 26
const HASH_X0 = -900
const HASH_Z0 = -600
const HASH_NX = 90
const HASH_NZ = 95

interface SegHash {
  segs: number[]
  cells: Map<number, number[]>
}

function makeHash(segs: number[]): SegHash {
  const cells = new Map<number, number[]>()
  for (let s = 0; s < segs.length; s += 4) {
    const ax = segs[s]
    const az = segs[s + 1]
    const bx = segs[s + 2]
    const bz = segs[s + 3]
    const i0 = Math.max(0, Math.floor((Math.min(ax, bx) - HASH_CAP - HASH_X0) / HASH_CELL))
    const i1 = Math.min(HASH_NX - 1, Math.floor((Math.max(ax, bx) + HASH_CAP - HASH_X0) / HASH_CELL))
    const j0 = Math.max(0, Math.floor((Math.min(az, bz) - HASH_CAP - HASH_Z0) / HASH_CELL))
    const j1 = Math.min(HASH_NZ - 1, Math.floor((Math.max(az, bz) + HASH_CAP - HASH_Z0) / HASH_CELL))
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const key = j * HASH_NX + i
        let list = cells.get(key)
        if (!list) cells.set(key, (list = []))
        list.push(s)
      }
    }
  }
  return { segs, cells }
}

function hashDist(h: SegHash, x: number, z: number, cap: number): number {
  const i = Math.floor((x - HASH_X0) / HASH_CELL)
  const j = Math.floor((z - HASH_Z0) / HASH_CELL)
  if (i < 0 || j < 0 || i >= HASH_NX || j >= HASH_NZ) return cap
  const list = h.cells.get(j * HASH_NX + i)
  if (!list) return cap
  let best = cap
  const s = h.segs
  for (const k of list) {
    const d = distToSegment(x, z, s[k], s[k + 1], s[k + 2], s[k + 3])
    if (d < best) best = d
  }
  return best
}

let shoreHash: SegHash | null = null
let edgeHash: SegHash | null = null

/** 岸线线段：各闭合环的边按 ≤ 10 m 细分，两侧 1 m 处水陆不同者入选。 */
function hashes(): { shore: SegHash; edge: SegHash } {
  if (shoreHash && edgeHash) return { shore: shoreHash, edge: edgeHash }
  const shore: number[] = []
  const edge: number[] = []
  const rings: Ring[] = [PLAN.eastMainland, PLAN.westIsland, PLAN.parkingLot, PLAN.mantuoluoWalk, PLAN.linghuOuter, PLAN.raftingChannel]
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const ax = ring[j][0]
      const az = ring[j][1]
      const bx = ring[i][0]
      const bz = ring[i][1]
      const len = Math.hypot(bx - ax, bz - az)
      if (len < 1e-6) continue
      const n = Math.max(1, Math.ceil(len / 10))
      const nx = -(bz - az) / len
      const nz = (bx - ax) / len
      for (let k = 0; k < n; k++) {
        const x0 = ax + ((bx - ax) * k) / n
        const z0 = az + ((bz - az) * k) / n
        const x1 = ax + ((bx - ax) * (k + 1)) / n
        const z1 = az + ((bz - az) * (k + 1)) / n
        edge.push(x0, z0, x1, z1)
        const mx = (x0 + x1) / 2
        const mz = (z0 + z1) / 2
        if (isWaterAt(mx + nx, mz + nz) !== isWaterAt(mx - nx, mz - nz)) shore.push(x0, z0, x1, z1)
      }
    }
  }
  shoreHash = makeHash(shore)
  edgeHash = makeHash(edge)
  return { shore: shoreHash, edge: edgeHash }
}

/** 到最近水陆岸线的距离（含月老阁内湖），超过 cap（≤ 26）按 cap。 */
export function shoreDistance(x: number, z: number, cap = 12): number {
  let d = hashDist(hashes().shore, x, z, Math.min(cap, HASH_CAP))
  if (Math.abs(x - YUELAO.x) < YUELAO.pondR + cap && Math.abs(z - YUELAO.z) < YUELAO.pondR + cap) {
    const p = Math.abs(pondLandness(x, z))
    if (p < d) d = p
  }
  return d
}

/** 到任意园区 / 湖岸边界的距离（园外缓丘贴边收平用）。 */
function edgeDistance(x: number, z: number, cap: number): number {
  return hashDist(hashes().edge, x, z, Math.min(cap, HASH_CAP))
}

/** 有向岸距（> 0 陆地，< 0 水面），marching-triangles 切岸用。 */
export function signedLand(x: number, z: number, cap = 8): number {
  const d = Math.max(0.02, shoreDistance(x, z, cap))
  return isWaterAt(x, z) ? -d : d
}

// ── 高程 ─────────────────────────────────────────────────────────────────

let cachedCanyonLines: readonly (readonly XZ[])[] | null = null

function canyonLines(): readonly (readonly XZ[])[] {
  if (cachedCanyonLines) return cachedCanyonLines
  const [cAx, cAz] = P(296.5, 18.1)
  const [cZx, cZz] = P(302.1, 44.5)
  const roads = PLAN.internalRoads.filter(l => {
    const a = l[0]
    const z = l[l.length - 1]
    return (Math.abs(a[0] - cAx) < 0.2 && Math.abs(a[1] - cAz) < 0.2) || (Math.abs(z[0] - cZx) < 0.2 && Math.abs(z[1] - cZz) < 0.2)
  })
  const cb = PLAN_BRIDGES.find(b => b.id === 'canyonRafting')
  const bridgeLine: readonly XZ[] = cb
    ? PLAN_ENABLED
      ? [cb.a, cb.b]
      : // PlanBridge 仅存起止点，恒等模式下补回 3 点峡谷桥中点以保地形逐位一致
        [cb.a, P((110.6741171 - 110.6711215) * 100468, -(25.5854789 - 25.5857742) * 110782), cb.b]
    : []
  cachedCanyonLines = [...roads, bridgeLine]
  return cachedCanyonLines
}

export function inCanyon(x: number, z: number): boolean {
  return insideRing(PLAN.raftingOuter, x, z)
}

/** 0 = 不在林地，1..3 = PLAN.woods 序号 + 1。 */
export function woodsAt(x: number, z: number): number {
  const woods = PLAN.woods
  for (let i = 0; i < woods.length; i++) if (insideRing(woods[i], x, z)) return i + 1
  return 0
}

let cachedHillRoads: readonly (readonly XZ[])[] | null = null
/** 翻过林丘的园路（主环路南段、上丘支路）。 */
function hillRoads(): readonly (readonly XZ[])[] {
  return (cachedHillRoads ??= PLAN.internalRoads.filter(l => l.some(([x, z]) => Math.hypot(x - HILL.x, z - HILL.z) < HILL.r + 8)))
}

/**
 * 林丘高程（不含其它地物）。
 * 园路两侧 3 m 内不叠随机起伏、9 m 外全量：主丘坡最大 ≈ 1.57·h/r，R1b 参数下 ≈ 0.74 < MAX_SLOPE，翻丘园路走得通。
 */
export function hillHeight(x: number, z: number): number {
  const d = Math.hypot(x - HILL.x, z - HILL.z)
  if (d >= HILL.r) return 0
  const u = d / HILL.r
  const base = HILL.h * Math.pow(1 - u * u, 1.2)
  let dRoad = 9
  for (const l of hillRoads()) dRoad = Math.min(dRoad, distToPolyline(l, x, z, 9))
  const bumps = (noise2(x * 0.08 + 3.1, z * 0.08 - 7.7) - 0.5) * 5.2 * u * (1 - u) * 4 * smoothstep(3, 9, dRoad)
  return Math.max(0, base + bumps)
}

/** 峡谷红褐层理岩体高程（贴园路 / 峡谷桥轴开槽，外缘 3.5 m 收口）。 */
export function canyonRock(x: number, z: number): number {
  if (!inCanyon(x, z)) return 0
  const edge = smoothstep(0, 3.5, distToRing(PLAN.raftingOuter, x, z, 3.5))
  if (edge <= 0) return 0
  let dRoad = 12
  for (const l of canyonLines()) dRoad = Math.min(dRoad, distToPolyline(l, x, z, 12))
  const carve = smoothstep(4.5, 8.5, dRoad)
  const rock = 10 + 8 * fbm(x * 0.045 + 11, z * 0.045 - 4)
  return rock * edge * carve * castleClear(x, z)
}

/** 魔术城堡压在峡谷岩体西缘：城堡占地（半径 r + 2）与入口支路两侧掏平，排队区和门口走得到。 */
function castleClear(x: number, z: number): number {
  const s = MLD_SITES.magicCastle
  const dSite = Math.hypot(x - s.x, z - s.z) - (s.r + 2)
  const dSpur = distToPolyline(castleSpur(), x, z, 9) - 3
  return smoothstep(0, 5, Math.min(dSite, dSpur))
}

let cachedCastleSpur: readonly XZ[] | null = null
/** 同 core/paths 魔术城堡入口连接件。 */
function castleSpur(): readonly XZ[] {
  return (cachedCastleSpur ??= [P(258.0, 67.3), [MLD_SITES.magicCastle.x, MLD_SITES.magicCastle.z + 13]])
}

let cachedMantuoluoBounds: readonly [number, number, number, number, number, number] | null = null
function mantuoluoBounds(): readonly [number, number, number, number, number, number] {
  return (cachedMantuoluoBounds ??= [
    P(-130, -250)[0],
    P(-220, -250)[0],
    P(-175, -100)[1],
    P(-175, -125)[1],
    P(-175, -430)[1],
    P(-175, -405)[1],
  ])
}

/** 曼佗罗园西北坡（+6..+22 m），近岸 16 m 内收平成条石驳岸。 */
export function mantuoluoSlope(x: number, z: number): number {
  const [x0, x1, zS0, zS1, zN0, zN1] = mantuoluoBounds()
  if (x > x0 || z > zS0 || z < zN0) return 0
  const s = 22 * Math.pow(clamp01((x0 - x) / Math.max(1, x0 - x1)), 1.3)
  if (s <= 0) return 0
  const zf = smoothstep(zS0, zS1, z) * smoothstep(zN0, zN1, z)
  return s * zf * smoothstep(1, 16, shoreDistance(x, z, 16))
}

let cachedOuterCenter: XZ | null = null
function outerCenter(): XZ {
  return (cachedOuterCenter ??= P(80, -20))
}

/**
 * 陆地高程（对水面点给「若是陆地」的延拓值，切岸时陆地片顶点插值用）；含 V2-E 施工高差 reliefHeight。
 * surface = 'outer' 时叠加园外缓丘。
 */
export function landHeight(x: number, z: number, surface: Surface = 'park'): number {
  // V2-E：施工台地 / 坡道 / 台阶 / 火山台层（relief.ts）叠在自然起伏上
  let h = hillHeight(x, z) + canyonRock(x, z) + mantuoluoSlope(x, z) + reliefHeight(x, z)
  const w = woodsAt(x, z)
  if (w > 0) {
    const amp = w === 1 ? 1.2 : 1.7
    h += amp * fbm(x * 0.03 + w * 7, z * 0.03) * smoothstep(0, 12, distToRing(PLAN.woods[w - 1], x, z, 12))
  }
  if (surface === 'outer') {
    const [ocx, ocz] = outerCenter()
    const far = Math.max(0, Math.hypot(x - ocx, z - ocz) - 520) * 0.006
    h += (0.4 + 3.4 * fbm(x * 0.011 - 5, z * 0.011 + 2) + far) * smoothstep(2, 26, edgeDistance(x, z, 26))
  }
  return h
}

/** 水下地面：灵湖岸边 −1.05 → 9 m 内降到 −3.0；峡谷河道 2.5 m 内降到 −3.2。 */
export function waterBedHeight(x: number, z: number): number {
  if (insideRing(PLAN.raftingChannel, x, z)) return SHORE_UNDER_Y + (CHANNEL_BED_Y - SHORE_UNDER_Y) * smoothstep(0, 2.5, shoreDistance(x, z, 3))
  return SHORE_UNDER_Y + (BED_Y - SHORE_UNDER_Y) * smoothstep(0, 9, shoreDistance(x, z, 10))
}

/** 唯一高程源。 */
export function terrainHeight(x: number, z: number): number {
  const s = surfaceAt(x, z)
  return s === 'water' ? waterBedHeight(x, z) : landHeight(x, z, s)
}

// ── 4 m 细网格缓存 ──────────────────────────────────────────────────────

export interface TerrainCache {
  /** 陆地高程（水面顶点为延拓值）。 */
  readonly land: Float32Array
  /** 有向岸距（> 0 陆地）。 */
  readonly sdf: Float32Array
  /** 0 水 / 1 园区 / 2 园外。 */
  readonly surf: Uint8Array
}

let cache: TerrainCache | null = null

const SURF_CODE: Record<Surface, number> = { water: 0, park: 1, outer: 2 }

/** 粗网格节点上的陆地高程（细网格外边界按它线性插值，保证与外圈粗网格无缝）。 */
export function coarseNodeHeight(x: number, z: number): number {
  const s = surfaceAt(x, z)
  return s === 'water' ? 0 : landHeight(x, z, s)
}

export function terrainCache(): TerrainCache {
  if (cache) return cache
  const { x0, z0, step, nx, nz } = GRID
  const n = nx * nz
  const land = new Float32Array(n)
  const sdf = new Float32Array(n)
  const surf = new Uint8Array(n)
  for (let j = 0; j < nz; j++) {
    const z = z0 + j * step
    for (let i = 0; i < nx; i++) {
      const x = x0 + i * step
      const s = surfaceAt(x, z)
      const k = j * nx + i
      surf[k] = SURF_CODE[s]
      land[k] = landHeight(x, z, s === 'water' ? 'park' : s)
      const d = Math.max(0.02, shoreDistance(x, z, 8))
      sdf[k] = s === 'water' ? -d : d
    }
  }
  // 外边界：按 48 m 粗节点线性插值（每 12 个细格一个粗节点）。
  const per = COARSE.step / step
  const edgeAt = (i: number, j: number, along: 'x' | 'z') => {
    if (along === 'x') {
      const i0 = Math.floor(i / per) * per
      const i1 = Math.min(nx - 1, i0 + per)
      const t = i1 > i0 ? (i - i0) / (i1 - i0) : 0
      const z = z0 + j * step
      return coarseNodeHeight(x0 + i0 * step, z) * (1 - t) + coarseNodeHeight(x0 + i1 * step, z) * t
    }
    const j0 = Math.floor(j / per) * per
    const j1 = Math.min(nz - 1, j0 + per)
    const t = j1 > j0 ? (j - j0) / (j1 - j0) : 0
    const x = x0 + i * step
    return coarseNodeHeight(x, z0 + j0 * step) * (1 - t) + coarseNodeHeight(x, z0 + j1 * step) * t
  }
  for (let i = 0; i < nx; i++) {
    land[i] = edgeAt(i, 0, 'x')
    land[(nz - 1) * nx + i] = edgeAt(i, nz - 1, 'x')
  }
  for (let j = 0; j < nz; j++) {
    land[j * nx] = edgeAt(0, j, 'z')
    land[j * nx + nx - 1] = edgeAt(nx - 1, j, 'z')
  }
  cache = { land, sdf, surf }
  return cache
}

function cellOf(x: number, z: number): { i: number; j: number; fx: number; fz: number } | null {
  const gx = (x - GRID.x0) / GRID.step
  const gz = (z - GRID.z0) / GRID.step
  if (!(gx >= 0 && gz >= 0 && gx < GRID.nx - 1 && gz < GRID.nz - 1)) return null
  const i = Math.floor(gx)
  const j = Math.floor(gz)
  return { i, j, fx: gx - i, fz: gz - j }
}

/**
 * 可见地面高（网格三角插值，与 landscape 地形网格逐三角一致）。
 * 三角剖分：a(i,j) b(i+1,j) c(i,j+1) d(i+1,j+1)，对角线 b–c：fx + fz ≤ 1 → (a, c, b)，否则 (b, c, d)。
 */
export function groundHeight(x: number, z: number): number {
  const cell = cellOf(x, z)
  if (!cell) {
    const s = surfaceAt(x, z)
    return landHeight(x, z, s === 'water' ? 'park' : s)
  }
  const { land } = terrainCache()
  const nx = GRID.nx
  const k = cell.j * nx + cell.i
  const a = land[k]
  const b = land[k + 1]
  const c = land[k + nx]
  const d = land[k + nx + 1]
  const { fx, fz } = cell
  if (fx + fz <= 1) return a + (b - a) * fx + (c - a) * fz
  return d + (c - d) * (1 - fx) + (b - d) * (1 - fz)
}

/**
 * 占地局部矩形里渲染地面最低处（MldSite 约定：锚点 (x, z)、朝向 ry，局部中心 (cx, cz)、半宽 hw / 半深 hd）。
 * groundHeight 是 4 m 网格三角插值，最低点落在网格点 / 三角边上，1 m 取点够用（台基 / 底座下探量 = 锚点高 − 这个）。
 */
export function groundMinUnder(x: number, z: number, ry: number, hw: number, hd: number, cx = 0, cz = 0, step = 1): number {
  const c = Math.cos(ry)
  const s = Math.sin(ry)
  const nx = Math.max(1, Math.ceil((2 * hw) / step))
  const nz = Math.max(1, Math.ceil((2 * hd) / step))
  let lo = Infinity
  for (let i = 0; i <= nx; i++) {
    for (let j = 0; j <= nz; j++) {
      const u = cx - hw + (2 * hw * i) / nx
      const v = cz - hd + (2 * hd * j) / nz
      lo = Math.min(lo, groundHeight(x + u * c + v * s, z - u * s + v * c))
    }
  }
  return lo
}

/** 地面坡度（|∇h|，同一三角）。 */
export function groundSlope(x: number, z: number): number {
  const cell = cellOf(x, z)
  if (!cell) return 0
  const { land } = terrainCache()
  const nx = GRID.nx
  const k = cell.j * nx + cell.i
  const a = land[k]
  const b = land[k + 1]
  const c = land[k + nx]
  const d = land[k + nx + 1]
  const s = GRID.step
  if (cell.fx + cell.fz <= 1) return Math.hypot((b - a) / s, (c - a) / s)
  return Math.hypot((d - c) / s, (d - b) / s)
}
