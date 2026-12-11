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
import { RELIEF_CONES, RELIEF_STAIRS, reliefCreasePoints, reliefExtents, reliefHeight, reliefQuiet, stairHeight } from './relief.ts'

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
/** 外圈 48 m 粗网格（step）；pad 为外圈向外延伸的格数（远景地盘 r 1100 m 起接上）。 */
export const COARSE = { step: 48, pad: 18 } as const

/**
 * 外圈粗网格单轴网格线：48 m 等距向外 pad 格，另插细网格远端边线（细网格 544 × 560 m 不是 48 的整数倍；
 * 原按 round 留洞，北边 z 312–328 漏 16 m 缝透天、东边 x 340–356 粗细两层叠），留洞与细网格严丝合缝（12-10 塔顶看园外）。
 */
export function coarseLines(axis: 'x' | 'z'): number[] {
  const o = axis === 'x' ? GRID.x0 : GRID.z0
  const span = ((axis === 'x' ? GRID.nx : GRID.nz) - 1) * GRID.step
  const out = new Set([o + span])
  for (let k = -COARSE.pad; k <= Math.round(span / COARSE.step) + COARSE.pad; k++) out.add(o + k * COARSE.step)
  return [...out].sort((a, b) => a - b)
}

/** 点落在细网格范围内（含边）：外圈粗网格两角都在内的格子留洞，由细网格画。 */
export function inFineGrid(x: number, z: number): boolean {
  return x >= GRID.x0 && z >= GRID.z0 && x <= GRID.x0 + (GRID.nx - 1) * GRID.step && z <= GRID.z0 + (GRID.nz - 1) * GRID.step
}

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
    // §20：火山锥与登顶步道上压平林地起伏（台面 / 步道面就是施工高差，坡度按 1:12 设计不叠自然坡）
    h += amp * fbm(x * 0.03 + w * 7, z * 0.03) * smoothstep(0, 12, distToRing(PLAN.woods[w - 1], x, z, 12)) * reliefQuiet(x, z)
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
  /**
   * V2-E 台边加密格（键 = 格号 j·(nx − 1) + i）：施工高差折线不落网格线、4 m 插值超差的格按特征重剖分，
   * 值为三角世界坐标 [x, y, z] × 3 依次排（绕序同 4 m 格 a, c, b）。landscape 出网格、groundHeight 取高同一份。
   */
  readonly fine: ReadonlyMap<number, Float32Array>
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
  cache = { land, sdf, surf, fine: buildFine(land, sdf) }
  return cache
}

// ── 台边加密（V2-E §7-5） ────────────────────────────────────────────────
//
// 台地挡墙带 / 台阶 / 坡道的折线（台边、墙脚线）多数不落在 4 m 网格线上，4 m 三角把 2–3 m 高差抹进两侧平地
// （站台、墙脚设施悬空 / 下沉 0.5 m 级）。1 m 规则加密要 +15k△（倒影再翻倍，超预算），这里按特征重剖分：
// 格边 0.25 m 取点一维折线化得到折点（两侧格共用，无裂缝），格内按 1 m 取点选最优三角剖分，仍超差从 0.5 m 候选 +
// 台阶 / 坡肩折线点里贪心补点，每补一点做一轮数据相关翻边；细长三角按形状罚分，避免踏面坡度失真。
// 只动施工高差不平且超差的格（及因共边折点被带上的邻格）；全陆地格才动，岸线格照旧 marching-triangles。

/** 格内取点施工高差与网格插值差超过该值（m）即重剖分 / 继续补点。 */
export const FINE_TOL = 0.1
/** 格边取点步长 / 一维折线化容差（m）；折点再按两侧直线求交定位。 */
const FINE_EDGE_STEP = 0.25
const FINE_EDGE_TOL = 0.04
/** 格内取点步长（m，最优剖分用）与每格贪心补点上限（每点 +2△）。 */
const FINE_SAMPLE = 1
const FINE_MAX_PTS = 4
/** 补点候选 / 翻边代价取点步长（m）：台阶侧缘、坡肩这类格内折线落在 1 m 取点之间，靠 0.5 m 候选 + 翻边贴上。 */
const FINE_PICK = 0.5
/**
 * 台阶 / 坡道踏面上的候选更严（m）与补点上限：踏面是走路面，跨侧缘的细长三角哪怕只差 0.08 m，
 * 局部坡度也会 > 1（脚底跟不上，见 life/stair-gait.test）。
 */
const FINE_TOL_STAIR = 0.03
const FINE_MAX_PTS_STAIR = 8
/**
 * 火山台层（RELIEF_CONES）不加密（外缘再让这么多米）：同心台层全是弧线，重剖分要 +0.8k△（地面进倒影再翻倍），
 * 桌面峰值预算不够；台层带靠火山岩着色（reliefMark 2）。
 */
const FINE_CONE_SKIP = 3
/**
 * §20 台顶例外：格心离锥心不到顶层半径 + 这么多米的格照常加密——观景台台沿、火山口、步道挖方贴着台沿那段要出清楚的边，
 * 粗格三角会把台沿 / 矮墙脚拉成 4 m 斜面（实测只多 ~数百△）。
 */
const FINE_SUMMIT = 2.6

function trueLand(x: number, z: number): number {
  const s = surfaceAt(x, z)
  return landHeight(x, z, s === 'water' ? 'park' : s)
}

/** 4 m 格三角插值（对角线 b–c）。 */
function cellLerp(a: number, b: number, c: number, d: number, fx: number, fz: number): number {
  return fx + fz <= 1 ? a + (b - a) * fx + (c - a) * fz : d + (c - d) * (1 - fx) + (b - d) * (1 - fz)
}

/** 一维折线化（Douglas–Peucker）：返回保留的内部取点下标（升序）。 */
function simplify1d(h: Float64Array, tol: number): number[] {
  const keep: number[] = []
  const rec = (i0: number, i1: number) => {
    let worst = -1
    let e = tol
    for (let k = i0 + 1; k < i1; k++) {
      const v = Math.abs(h[k] - (h[i0] + ((h[i1] - h[i0]) * (k - i0)) / (i1 - i0)))
      if (v > e) {
        e = v
        worst = k
      }
    }
    if (worst < 0) return
    rec(i0, worst)
    keep.push(worst)
    rec(worst, i1)
  }
  rec(0, h.length - 1)
  return keep
}

interface FV {
  x: number
  z: number
  /** 真高（顶点出网格用）。 */
  y: number
  /** 施工高差（剖分取舍用）。 */
  r: number
}

/** 点在三角（xz）内的重心坐标；退化返回 null。 */
function bary(a: FV, b: FV, c: FV, x: number, z: number): [number, number, number] | null {
  const det = (b.z - c.z) * (a.x - c.x) + (c.x - b.x) * (a.z - c.z)
  if (Math.abs(det) < 1e-9) return null
  const l1 = ((b.z - c.z) * (x - c.x) + (c.x - b.x) * (z - c.z)) / det
  const l2 = ((c.z - a.z) * (x - c.x) + (a.x - c.x) * (z - c.z)) / det
  return [l1, l2, 1 - l1 - l2]
}

function buildFine(land: Float32Array, sdf: Float32Array): Map<number, Float32Array> {
  const { x0, z0, step, nx, nz } = GRID
  const cnx = nx - 1
  const cnz = nz - 1
  const out = new Map<number, Float32Array>()
  const ok = (i: number, j: number) => {
    if (i < 1 || j < 1 || i >= cnx - 1 || j >= cnz - 1) return false
    const k = j * nx + i
    if (!(sdf[k] > 0 && sdf[k + 1] > 0 && sdf[k + nx] > 0 && sdf[k + nx + 1] > 0)) return false
    const mx = x0 + (i + 0.5) * step
    const mz = z0 + (j + 0.5) * step
    return !RELIEF_CONES.some(c => {
      const d = Math.hypot(mx - c.x, mz - c.z)
      return d < c.tiers[0][0] + c.run + FINE_CONE_SKIP && d >= c.tiers[c.tiers.length - 1][0] + FINE_SUMMIT
    })
  }
  // 结构（折点位置、剖分取舍）只看施工高差 reliefHeight（峡谷岩壁 / 林丘等自然起伏维持 4 m 原样），顶点高取真高
  const ext = reliefExtents()
  const near = (i: number, j: number) => {
    const ax = x0 + i * step
    const az = z0 + j * step
    return ext.some(e => ax + step >= e.minX && ax <= e.maxX && az + step >= e.minZ && az <= e.maxZ)
  }
  const N = Math.round(step / FINE_SAMPLE)
  const W1 = N + 1
  const rel = new Map<number, Float64Array>()
  const cornerR = new Float64Array(nx * nz).fill(NaN)
  const rAt = (i: number, j: number) => {
    const k = j * nx + i
    if (Number.isNaN(cornerR[k])) cornerR[k] = reliefHeight(x0 + i * step, z0 + j * step)
    return cornerR[k]
  }

  // 1. 种子格：施工高差四角 + 中心不全等，且格内取点施工高差与 4 m 插值差 > FINE_TOL
  const seed = new Uint8Array(cnx * cnz)
  for (let j = 1; j < cnz - 1; j++) {
    for (let i = 1; i < cnx - 1; i++) {
      if (!near(i, j) || !ok(i, j)) continue
      const cx = x0 + i * step
      const cz = z0 + j * step
      const a = rAt(i, j)
      const b = rAt(i + 1, j)
      const c = rAt(i, j + 1)
      const d = rAt(i + 1, j + 1)
      if (a === b && a === c && a === d && a === reliefHeight(cx + step / 2, cz + step / 2)) continue
      const rs = new Float64Array(W1 * W1)
      let e = 0
      for (let jj = 0; jj <= N; jj++) {
        for (let ii = 0; ii <= N; ii++) {
          const v = (ii === 0 || ii === N) && (jj === 0 || jj === N) ? cellLerp(a, b, c, d, ii / N, jj / N) : reliefHeight(cx + ii * FINE_SAMPLE, cz + jj * FINE_SAMPLE)
          rs[jj * W1 + ii] = v
          e = Math.max(e, Math.abs(v - cellLerp(a, b, c, d, ii / N, jj / N)))
        }
      }
      rel.set(j * cnx + i, rs)
      if (e > FINE_TOL) seed[j * cnx + i] = 1
    }
  }

  // 2. 种子格四边折点：施工高差 0.25 m 取点一维折线化，折点按两侧直线求交定位；对侧全陆地格跟着重剖分
  const M = Math.round(step / FINE_EDGE_STEP)
  const edges = new Map<number, number[]>()
  const refine = new Uint8Array(seed)
  const edge = (i: number, j: number, vertical: boolean): number[] => {
    const key = (j * nx + i) * 2 + (vertical ? 1 : 0)
    let pts = edges.get(key)
    if (pts) return pts
    const ex = x0 + i * step
    const ez = z0 + j * step
    const at = (t: number) => (vertical ? reliefHeight(ex, ez + t) : reliefHeight(ex + t, ez))
    const h = new Float64Array(M + 1)
    for (let m = 0; m <= M; m++) h[m] = m === 0 ? rAt(i, j) : m === M ? (vertical ? rAt(i, j + 1) : rAt(i + 1, j)) : at(m * FINE_EDGE_STEP)
    pts = []
    for (const m of simplify1d(h, FINE_EDGE_TOL)) {
      let t = m * FINE_EDGE_STEP
      // 折点在 (m − 1, m + 1) 之间：两侧各两点连线求交
      if (m >= 2 && m <= M - 2) {
        const s0 = h[m - 1] - h[m - 2]
        const s1 = h[m + 2] - h[m + 1]
        if (Math.abs(s1 - s0) > 1e-6) {
          const u = (h[m + 1] - s1 * (m + 1) - (h[m - 1] - s0 * (m - 1))) / (s0 - s1)
          if (u > m - 1 && u < m + 1) t = u * FINE_EDGE_STEP
        }
      }
      if (t > 0.05 && t < step - 0.05 && (!pts.length || t - pts[pts.length - 1] > 0.05)) pts.push(t)
    }
    edges.set(key, pts)
    return pts
  }
  const sides = (i: number, j: number): [number, number, number, number, boolean][] => [
    [i, j, i, j - 1, false],
    [i, j + 1, i, j + 1, false],
    [i, j, i - 1, j, true],
    [i + 1, j, i + 1, j, true],
  ]
  for (let j = 1; j < cnz - 1; j++) {
    for (let i = 1; i < cnx - 1; i++) {
      if (!seed[j * cnx + i]) continue
      for (const [ei, ej, oi, oj, v] of sides(i, j)) {
        if (ok(oi, oj) && edge(ei, ej, v).length) refine[oj * cnx + oi] = 1
      }
    }
  }

  // 3. 逐格：边界多边形（四角 + 折点）最优剖分（格内取点施工高差平方差和最小），仍超差贪心补内点；顶点高 = 真高
  const stairs = RELIEF_STAIRS
  const crease = new Map<number, FV[]>()
  for (const [x, z] of reliefCreasePoints(FINE_PICK)) {
    const i = Math.floor((x - x0) / step)
    const j = Math.floor((z - z0) / step)
    const fx = x - x0 - i * step
    const fz = z - z0 - j * step
    if (i < 1 || j < 1 || i >= cnx - 1 || j >= cnz - 1 || !refine[j * cnx + i]) continue
    if (fx < 0.05 || fz < 0.05 || fx > step - 0.05 || fz > step - 0.05) continue
    const c = j * cnx + i
    let list = crease.get(c)
    if (!list) crease.set(c, (list = []))
    list.push({ x, z, y: NaN, r: reliefHeight(x, z) })
  }
  for (let j = 1; j < cnz - 1; j++) {
    for (let i = 1; i < cnx - 1; i++) {
      const c = j * cnx + i
      if (!refine[c]) continue
      const cx = x0 + i * step
      const cz = z0 + j * step
      const k = j * nx + i
      const vtx = (x: number, z: number, y: number, r: number): FV => ({ x, z, y, r })
      // 峡谷岩体格内照粗格 4 m 插值（顶点高、剖分取舍都按插值后的岩体）：剖分只看施工高差时，岩壁真高落到稀疏顶点上
      // 会随手挑对角线、扇出偏粗格 2–3 m、坡度 4–5 的斜面（276–284, −5…−20 坡道舌旁）。无岩体格 rl ≡ 0，结果不变。
      const rock = [canyonRock(cx, cz), canyonRock(cx + step, cz), canyonRock(cx, cz + step), canyonRock(cx + step, cz + step)]
      const rl = (x: number, z: number) => cellLerp(rock[0], rock[1], rock[2], rock[3], (x - cx) / step, (z - cz) / step)
      const yAt = (x: number, z: number) => trueLand(x, z) - canyonRock(x, z) + rl(x, z)
      const S = (x: number, z: number) => reliefHeight(x, z) + rl(x, z)
      const onEdge = (x: number, z: number): FV => vtx(x, z, yAt(x, z), S(x, z))
      const get = (ei: number, ej: number, v: boolean) => edges.get((ej * nx + ei) * 2 + (v ? 1 : 0)) ?? []
      const poly: FV[] = [vtx(cx, cz, land[k], rAt(i, j) + rock[0])]
      for (const t of get(i, j, false)) poly.push(onEdge(cx + t, cz))
      const ib = poly.length
      poly.push(vtx(cx + step, cz, land[k + 1], rAt(i + 1, j) + rock[1]))
      for (const t of get(i + 1, j, true)) poly.push(onEdge(cx + step, cz + t))
      poly.push(vtx(cx + step, cz + step, land[k + nx + 1], rAt(i + 1, j + 1) + rock[3]))
      for (const t of [...get(i, j + 1, false)].reverse()) poly.push(onEdge(cx + t, cz + step))
      const ic = poly.length
      poly.push(vtx(cx, cz + step, land[k + nx], rAt(i, j + 1) + rock[2]))
      for (const t of [...get(i, j, true)].reverse()) poly.push(onEdge(cx, cz + t))
      let rs = rel.get(c)
      if (!rs) {
        rs = new Float64Array(W1 * W1)
        for (let jj = 0; jj <= N; jj++) for (let ii = 0; ii <= N; ii++) rs[jj * W1 + ii] = reliefHeight(cx + ii * FINE_SAMPLE, cz + jj * FINE_SAMPLE)
      }
      const pts: FV[] = []
      for (let jj = 0; jj <= N; jj++) {
        for (let ii = 0; ii <= N; ii++) {
          const x = cx + ii * FINE_SAMPLE
          const z = cz + jj * FINE_SAMPLE
          pts.push(vtx(x, z, NaN, rs[jj * W1 + ii] + rl(x, z)))
        }
      }
      // 补点：0.5 m 候选里施工高差误差最大的内点；每补一点做一轮数据相关翻边（两三角取点平方差和变小才翻）
      const P = Math.round(step / FINE_PICK)
      const cand: FV[] = []
      for (let jj = 0; jj <= P; jj++) {
        for (let ii = 0; ii <= P; ii++) {
          const x = cx + ii * FINE_PICK
          const z = cz + jj * FINE_PICK
          const q = (ii * FINE_PICK) % FINE_SAMPLE === 0 && (jj * FINE_PICK) % FINE_SAMPLE === 0 ? pts[(jj * FINE_PICK) / FINE_SAMPLE * W1 + (ii * FINE_PICK) / FINE_SAMPLE] : undefined
          cand.push(q ?? vtx(x, z, NaN, S(x, z)))
        }
      }
      const P1 = P + 1
      // 有岩体的格沿粗格对角线 b–c（fx + fz = 1）切成两半各自剖分、翻边不翻对角线上的边：插值岩体在对角线上折，半格内是平面
      const diag = rock.some(v => v !== 0)
      const onDiag = (p: FV) => Math.abs(p.x - cx + p.z - cz - step) < 1e-6
      const fixed = diag ? (u: FV, v: FV) => onDiag(u) && onDiag(v) : undefined
      const tris = diag ? [...triangulate([...poly.slice(ic), ...poly.slice(0, ib + 1)], pts), ...triangulate(poly.slice(ib, ic + 1), pts)] : triangulate(poly, pts)
      // 格内台阶外框 / 台地环顶点（折线上的点）排在网格候选之后
      for (const v of crease.get(c) ?? []) {
        v.r += rl(v.x, v.z)
        cand.push(v)
      }
      const tread = cand.map(v => stairs.some(s => stairHeight(s, v.x, v.z) > -Infinity))
      flipOptimize(tris, cand, fixed)
      for (let added = 0; added < FINE_MAX_PTS_STAIR; added++) {
        let worst = -1
        let e = 0
        for (let q = 0; q < cand.length; q++) {
          const ii = q % P1
          const jj = (q - ii) / P1
          if (q < P1 * P1 && (ii === 0 || jj === 0 || ii === P || jj === P)) continue
          // 普通点补到 FINE_MAX_PTS 为止，踏面点补到 FINE_MAX_PTS_STAIR
          if (!tread[q] && added >= FINE_MAX_PTS) continue
          const v = Math.abs(cand[q].r - triRelief(tris, cand[q].x, cand[q].z)) - (tread[q] ? FINE_TOL_STAIR : FINE_TOL)
          if (v > e) {
            e = v
            worst = q
          }
        }
        if (worst < 0) break
        const p = cand[worst]
        p.y = yAt(p.x, p.z)
        insertPoint(tris, p)
        flipOptimize(tris, cand, fixed)
      }
      // 格边两平地点扇到坡上点跨过坡脚（形心施工高 0 但插值超差）时，补坡脚侧平地候选把对角线翻回坡脚
      if (!diag) {
        // 补点只在格内 0.25 m 取点真高超差总量变小时保留（268, −40 坡脚格补点反把 0.5 m 坡面拉进平地）
        const probe: [number, number, number][] = []
        const excess = () => probe.reduce((s, [x, z, y]) => s + Math.max(0, Math.abs(y - triHeight(tris, x, z)) - FINE_TOL), 0)
        let before = 0
        let snap: FT[] | undefined
        const added: FV[] = []
        const add = (p: FV) => {
          if (!snap) {
            for (let jj = 0; jj <= 16; jj++) for (let ii = 0; ii <= 16; ii++) probe.push([cx + ii * step / 16, cz + jj * step / 16, yAt(cx + ii * step / 16, cz + jj * step / 16)])
            before = excess()
            snap = tris.map(t => [...t] as FT)
          }
          p.y = yAt(p.x, p.z)
          insertPoint(tris, p)
          flipOptimize(tris, cand, fixed)
          added.push(p)
        }
        const innerFlat = (m: FV, q: number) => {
          const ii = q % P1
          const jj = (q - ii) / P1
          if (q < P1 * P1 && (ii === 0 || jj === 0 || ii === P || jj === P)) return false
          return Number.isNaN(m.y) && Math.abs(m.r) <= 1e-6 && !tris.some(t => t.some(v => Math.hypot(v.x - m.x, v.z - m.z) < 0.05))
        }
        const sameBorder = (a: FV, b: FV) =>
          (Math.abs(a.x - b.x) < 1e-6 && (Math.abs(a.x - cx) < 1e-6 || Math.abs(a.x - cx - step) < 1e-6)) ||
          (Math.abs(a.z - b.z) < 1e-6 && (Math.abs(a.z - cz) < 1e-6 || Math.abs(a.z - cz - step) < 1e-6))
        const picked: FV[] = []
        for (let pass = 0; pass < 2; pass++) {
          const hit = tris.find(t => {
            for (let e = 0; e < 3; e++) {
              const u = t[e]
              const v = t[(e + 1) % 3]
              const w = t[(e + 2) % 3]
              if (!sameBorder(u, v) || Math.abs(u.r) > 1e-6 || Math.abs(v.r) > 1e-6 || w.r / 3 <= FINE_TOL) continue
              if (Math.abs(S((u.x + v.x + w.x) / 3, (u.z + v.z + w.z) / 3)) <= 1e-6) return true
            }
            return false
          })
          if (!hit) break
          const mx = (hit[0].x + hit[1].x + hit[2].x) / 3
          const mz = (hit[0].z + hit[1].z + hit[2].z) / 3
          let best: FV | undefined
          let bd = 3 * FINE_PICK
          for (let q = 0; q < cand.length; q++) {
            if (!innerFlat(cand[q], q)) continue
            const d = Math.hypot(cand[q].x - mx, cand[q].z - mz)
            if (d < bd) {
              bd = d
              best = cand[q]
            }
          }
          if (!best) break
          add(best)
          picked.push(best)
        }
        // 新补坡脚点连出的平地弦若仍斜切凸坡角（弦中点施工高超差），在全平邻三角内补拐角平地点闭合坡脚
        for (const h of picked) {
          for (const t of [...tris]) {
            if (!tris.includes(t) || !t.includes(h) || !t.some(v => v.r > FINE_TOL)) continue
            const d = t.find(v => v !== h && Math.abs(v.r) <= 1e-6)
            if (!d || S((h.x + d.x) / 2, (h.z + d.z) / 2) <= FINE_TOL) continue
            const flat = tris.find(s => s !== t && s.includes(h) && s.includes(d) && s.every(v => Math.abs(v.r) <= 1e-6))
            if (!flat) continue
            const ex = (h.x + d.x) / 2
            const ez = (h.z + d.z) / 2
            let best: FV | undefined
            let bd = Infinity
            for (let q = 0; q < cand.length; q++) {
              const m = cand[q]
              if (!innerFlat(m, q)) continue
              const l = bary(flat[0], flat[1], flat[2], m.x, m.z)
              if (!l || l[0] < -1e-6 || l[1] < -1e-6 || l[2] < -1e-6) continue
              if (S((h.x + m.x) / 2, (h.z + m.z) / 2) > FINE_TOL || S((m.x + d.x) / 2, (m.z + d.z) / 2) > FINE_TOL) continue
              const dist = Math.hypot(m.x - ex, m.z - ez)
              if (dist < bd) {
                bd = dist
                best = m
              }
            }
            if (best) {
              add(best)
            }
          }
        }
        if (snap && excess() >= before) {
          tris.splice(0, tris.length, ...snap)
          for (const v of added) v.y = NaN
        }
      }
      const f = new Float32Array(tris.length * 9)
      tris.forEach((t, q) => {
        // 绕序同 4 m 格（a, c, b：xz 有向面积 < 0）
        const [p0, p1, p2] = (t[1].x - t[0].x) * (t[2].z - t[0].z) - (t[1].z - t[0].z) * (t[2].x - t[0].x) > 0 ? [t[0], t[2], t[1]] : t
        f.set([p0.x, p0.y, p0.z, p1.x, p1.y, p1.z, p2.x, p2.y, p2.z], q * 9)
      })
      out.set(c, f)
    }
  }
  return out
}

type FT = [FV, FV, FV]

/**
 * 细长三角惩罚系数（× 形状比，正三角 = 1）：取点落不进的细长三角平方差和恒 0，不加这项最优剖分 / 翻边会留扇形细条，
 * 细条斜穿台阶踏面时局部坡度 > 1（中国城西边门、梦幻水上台阶脚）。只在平方差和打平时起作用。
 */
const FINE_SLIVER = 1e-4

/** 三角代价：落在其内（含边）的取点施工高差与三角平面的平方差和 + 细长惩罚；退化三角 = Infinity。 */
function triCost(A: FV, B: FV, C: FV, pts: readonly FV[]): number {
  const area = (B.x - A.x) * (C.z - A.z) - (B.z - A.z) * (C.x - A.x)
  if (Math.abs(area) <= 1e-6) return Infinity
  const l2 = (B.x - A.x) ** 2 + (B.z - A.z) ** 2 + (C.x - B.x) ** 2 + (C.z - B.z) ** 2 + (A.x - C.x) ** 2 + (A.z - C.z) ** 2
  let v = (FINE_SLIVER * l2) / (2 * Math.sqrt(3) * Math.abs(area))
  for (const p of pts) {
    const l = bary(A, B, C, p.x, p.z)
    if (!l || l[0] < -1e-6 || l[1] < -1e-6 || l[2] < -1e-6) continue
    const d = p.r - (l[0] * A.r + l[1] * B.r + l[2] * C.r)
    v += d * d
  }
  return v
}

/** 凸多边形（边上可有共线点）最优三角剖分：总代价（triCost 之和）最小。 */
function triangulate(poly: readonly FV[], pts: readonly FV[]): FT[] {
  const n = poly.length
  const memo = new Map<number, number>()
  const cost = (a: number, b: number, c: number): number => {
    const key = (a * n + b) * n + c
    let v = memo.get(key)
    if (v === undefined) {
      v = triCost(poly[a], poly[b], poly[c], pts)
      memo.set(key, v)
    }
    return v
  }
  const best: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0))
  const cut: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(-1))
  for (let len = 2; len < n; len++) {
    for (let a = 0; a + len < n; a++) {
      const c = a + len
      let bv = Infinity
      let bj = -1
      for (let b = a + 1; b < c; b++) {
        const v = best[a][b] + best[b][c] + cost(a, b, c)
        if (v < bv) {
          bv = v
          bj = b
        }
      }
      best[a][c] = bv
      cut[a][c] = bj
    }
  }
  const out: FT[] = []
  const emit = (a: number, c: number) => {
    if (c - a < 2) return
    const b = cut[a][c]
    if (b < 0) return
    out.push([poly[a], poly[b], poly[c]])
    emit(a, b)
    emit(b, c)
  }
  emit(0, n - 1)
  return out
}

/** 剖分在 (x, z) 的插值真高（顶点 y；同 triRelief 取最内三角）。 */
function triHeight(tris: readonly FT[], x: number, z: number): number {
  let bestMin = -Infinity
  let y = 0
  for (const t of tris) {
    const l = bary(t[0], t[1], t[2], x, z)
    if (!l) continue
    const lo = Math.min(l[0], l[1], l[2])
    if (lo > bestMin) {
      bestMin = lo
      y = l[0] * t[0].y + l[1] * t[1].y + l[2] * t[2].y
    }
  }
  return y
}

function triRelief(tris: readonly FT[], x: number, z: number): number {
  let bestMin = -Infinity
  let y = 0
  for (const t of tris) {
    const l = bary(t[0], t[1], t[2], x, z)
    if (!l) continue
    const lo = Math.min(l[0], l[1], l[2])
    if (lo > bestMin) {
      bestMin = lo
      y = l[0] * t[0].r + l[1] * t[1].r + l[2] * t[2].r
      if (lo >= -1e-9) return y
    }
  }
  return y
}

/**
 * 数据相关翻边：共边两三角拼成严格凸四边形时，换对角线能让两三角 triCost 之和变小就翻；
 * 补点只会拆三角，格内折线（台阶侧缘、坡肩）斜穿时要靠翻边把对角线转到折线上。fixed(u, v) 为真的边不翻（岩体格的粗格对角线）。
 */
function flipOptimize(tris: FT[], pts: readonly FV[], fixed?: (u: FV, v: FV) => boolean): void {
  const side = (a: FV, b: FV, p: FV) => (b.x - a.x) * (p.z - a.z) - (b.z - a.z) * (p.x - a.x)
  for (let pass = 0; pass < 24; pass++) {
    let flipped = false
    for (let q = 0; q < tris.length; q++) {
      for (let e = 0; e < 3; e++) {
        const t = tris[q]
        const u = t[e]
        const v = t[(e + 1) % 3]
        const w = t[(e + 2) % 3]
        if (fixed?.(u, v)) continue
        const o = tris.findIndex((s, r) => r !== q && s.includes(u) && s.includes(v))
        if (o < 0) continue
        const s = tris[o]
        const x = s.find(m => m !== u && m !== v) as FV
        // 凸：u、v 分居对角线 w–x 两侧（严格）
        const su = side(w, x, u)
        const sv = side(w, x, v)
        if (!(su * sv < -1e-6)) continue
        const now = triCost(u, v, w, pts) + triCost(s[0], s[1], s[2], pts)
        const alt = triCost(w, u, x, pts) + triCost(w, x, v, pts)
        if (!(alt < now - 1e-6)) continue
        tris[q] = [w, u, x]
        tris[o] = [w, x, v]
        flipped = true
        break
      }
    }
    if (!flipped) return
  }
}

/** 内点插入：落在三角内拆 3；落在内部边上拆相邻两三角为 4（格边上的点不插，免得和邻格裂缝）。 */
function insertPoint(tris: FT[], p: FV): void {
  for (let q = 0; q < tris.length; q++) {
    const t = tris[q]
    const l = bary(t[0], t[1], t[2], p.x, p.z)
    if (!l || l[0] < -1e-6 || l[1] < -1e-6 || l[2] < -1e-6) continue
    const zero = l.findIndex(v => Math.abs(v) <= 1e-6)
    if (zero < 0) {
      tris.splice(q, 1, [t[0], t[1], p], [t[1], t[2], p], [t[2], t[0], p])
      return
    }
    // 在 zero 对边上：u–v 为该边
    const u = t[(zero + 1) % 3]
    const v = t[(zero + 2) % 3]
    const w = t[zero]
    const o = tris.findIndex((s, r) => r !== q && s.includes(u) && s.includes(v))
    if (o < 0) return
    const s = tris[o]
    const x = s.find(m => m !== u && m !== v) as FV
    const keep = [[w, u, p], [v, w, p], [u, x, p], [x, v, p]] as FT[]
    tris.splice(Math.max(q, o), 1)
    tris.splice(Math.min(q, o), 1)
    tris.push(...keep)
    return
  }
}

/** 加密格内取高（三角重心插值）。 */
function fineHeight(f: Float32Array, x: number, z: number): number {
  let bestMin = -Infinity
  let y = f[1]
  for (let q = 0; q < f.length; q += 9) {
    const ax = f[q], ay = f[q + 1], az = f[q + 2]
    const bx = f[q + 3], by = f[q + 4], bz = f[q + 5]
    const cx = f[q + 6], cy = f[q + 7], cz = f[q + 8]
    const det = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz)
    if (Math.abs(det) < 1e-9) continue
    const l1 = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / det
    const l2 = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / det
    const l3 = 1 - l1 - l2
    const lo = Math.min(l1, l2, l3)
    if (lo > bestMin) {
      bestMin = lo
      y = l1 * ay + l2 * by + l3 * cy
      if (lo >= -1e-6) return y
    }
  }
  return y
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
 * 三角剖分：a(i,j) b(i+1,j) c(i,j+1) d(i+1,j+1)，对角线 b–c：fx + fz ≤ 1 → (a, c, b)，否则 (b, c, d)；
 * 台边加密格按 `fine` 里同一组三角取高。
 */
export function groundHeight(x: number, z: number): number {
  const cell = cellOf(x, z)
  if (!cell) {
    const s = surfaceAt(x, z)
    return landHeight(x, z, s === 'water' ? 'park' : s)
  }
  const { land, fine } = terrainCache()
  const nx = GRID.nx
  const f = fine.size ? fine.get(cell.j * (nx - 1) + cell.i) : undefined
  if (f) return fineHeight(f, x, z)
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
 * groundHeight 是 4 m 网格（台边加密格为重剖分）三角插值，最低点落在网格点 / 三角边上，1 m 取点够用（台基 / 底座下探量 = 锚点高 − 这个）。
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

/**
 * 地面坡度（|∇h|，同一三角）。
 * 只看 4 m 网格、不看台边加密：可走坡度判的是自然起伏；台边陡坎由 reliefWallAt 解析判，
 * 加密后的窄三角会把 1 m 内的放坡读成几倍陡，误挡台阶两缘与坡肩。
 */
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
