// @frame survey
/**
 * 园区步行碰撞（纯函数，零 THREE / DOM）——v2 真实测绘版：
 * - 陆地 = 东陆地 ∪ 西半岛 ∪ 停车场 ∪ 曼佗罗园可走岸段（OSM 闭合多边形），水面 = 灵湖外轮廓 / 峡谷河道 / 月老阁内湖；
 * - 岸线留 SHORE_CLEAR 余量（脚不踩进条石驳岸外沿），坡度 > MAX_SLOPE 的崖壁 / 峡谷岩体不可上；
 * - 5 座实桥 + 4 条浮桥 + 海盗平台是「桥面」：桥面上任意可走；架高桥面两侧是栏杆（只能从桥头上下，不会落水 / 跌落）；
 * - 门楼 / 闸机 / 围墙 / 建筑 / 树干等圆与有向矩形障碍（16 m 均匀网格空间哈希加速）。
 * 第三人称控制器每帧只调 resolveMove + floorAt；同一份 groundHeight 也驱动地形网格，脚底与地面逐三角一致。
 */
import {
  MLD_DECKS,
  MLD_OBSTACLES,
  axisPoint,
  MLD_PAD_EXTRA,
  MLD_PARK,
  MLD_PLAYER,
} from './contract.ts'
import type {
  MldDeck,
  MldLineDeck,
  MldObstacle,
  MldXZ,
  MldZoneId,
} from './contract.ts'
import { PLAN, PLAN_ENABLED, zoneOfPlan } from './park/plan.ts'
import { RAMP_RUN, RELIEF_PADS, WALL_RUN, onStairApron, padEdgeSegments, reliefHeight, reliefMark, volcanoScopes, volcanoWalls } from './park/relief.ts'
import { shoreParapetWalls } from './park/shore-kind.ts'
import { insideRing, ringBounds, type XZ } from './park/survey.ts'
import { HILL, groundHeight, groundSlope, inParkRings, isWaterAt } from './park/terrain.ts'

/** 脚底离水陆岸线的最小余量（米，另加人体半径）。 */
export const SHORE_CLEAR = 0.9
/** 可走最大坡度（|∇h|）。 */
export const MAX_SLOPE = 0.85
/** 桥面比桥下地面高出该值即视为「架高」：两侧有栏杆。 */
const ELEVATED = 0.6
/** 单步允许的最大落差（另加水平位移 × MAX_SLOPE）。 */
const STEP_UP = 0.6

// ── 桥面 ─────────────────────────────────────────────────────────────────

export interface DeckHit {
  readonly deck: MldDeck
  /** 线形桥面：沿轴里程（米）；矩形桥面恒为 0。 */
  readonly s: number
  /** 到桥轴的横向距离。 */
  readonly lat: number
  /** 脚底高度（相对园区地面）。 */
  readonly y: number
}

/** 点在线形桥面轴上的投影（首段可向前外推 s < 0，末段可向后外推 s > L）；sl = 带号横距（左法向 (-dz, dx) 为正，同 bridges.ts frame）。 */
export function projectAxis(deck: MldLineDeck, x: number, z: number): { s: number; lat: number; sl: number } {
  const a = deck.axis
  let best = { s: 0, lat: Infinity, sl: 0 }
  let acc = 0
  for (let i = 1; i < a.length; i++) {
    const ax = a[i - 1][0]
    const az = a[i - 1][1]
    const dx = a[i][0] - ax
    const dz = a[i][1] - az
    const len = Math.hypot(dx, dz)
    if (len < 1e-6) continue
    let t = ((x - ax) * dx + (z - az) * dz) / (len * len)
    const lo = i === 1 ? -Infinity : 0
    const hi = i === a.length - 1 ? Infinity : 1
    t = Math.min(hi, Math.max(lo, t))
    const ox = x - (ax + dx * t)
    const oz = z - (az + dz * t)
    const lat = Math.hypot(ox, oz)
    if (lat < best.lat) best = { s: acc + t * len, lat, sl: (dx * oz - dz * ox) / len }
    acc += len
  }
  return best
}

const endGround = new Map<string, readonly [number, number]>()

function deckEnds(deck: MldLineDeck): readonly [number, number] {
  let e = endGround.get(deck.id)
  if (!e) {
    const a = deck.axis[0]
    const b = deck.axis[deck.axis.length - 1]
    e = [groundHeight(a[0], a[1]), groundHeight(b[0], b[1])]
    endGround.set(deck.id, e)
  }
  return e
}

/** 下沉引桥陆上段面高比陆端地面高出（米）：压过驳岸压顶（顶 +0.04）。 */
const SUNK_LAND_LIFT = 0.06
const landRun = new Map<string, number>()

/**
 * 下沉引桥（桥面低于陆端地面：浮桥跳板）陆上段长：s = 0 沿轴到岸线（第一处水面），封顶 rampStart − 1.2。
 * 陆上段贴地平铺、下坡只在水面上：原从陆端起就下坡，陆上 3 m 跳板埋进草地和驳岸，人走上去脚陷地下 0.3 m。
 */
function landRunOf(deck: MldLineDeck): number {
  let r = landRun.get(deck.id)
  if (r === undefined) {
    r = 0
    for (let s = 0; s < deck.rampStart; s += 0.1) {
      const p = axisPoint(deck, s)
      if (isWaterAt(p.x, p.z)) break
      r = s
    }
    r = Math.max(0, Math.min(r, deck.rampStart - 1.2))
    landRun.set(deck.id, r)
  }
  return r
}

/** 下沉引桥陆上段长（桥面折点，bridges 分段用）；非下沉引桥为 0。 */
export function deckLandRun(deck: MldLineDeck): number {
  return deck.rampStart > 0 && deck.deckY < deckEnds(deck)[0] ? landRunOf(deck) : 0
}

/** 线形桥面里程 s 处的桥面高（两端引桥 / 石阶线性升到桥面；下沉引桥陆上段贴地、入水再下坡）。bridges.ts 建模用同一函数。 */
export function deckFloor(deck: MldLineDeck, s: number): number {
  const [g0, g1] = deckEnds(deck)
  if (deck.rampStart > 0 && s < deck.rampStart) {
    if (deck.deckY < g0) {
      const l = landRunOf(deck)
      const top = g0 + SUNK_LAND_LIFT
      return s <= l ? top : top + (deck.deckY - top) * ((s - l) / (deck.rampStart - l))
    }
    return g0 + (deck.deckY - g0) * Math.max(0, s / deck.rampStart)
  }
  if (deck.rampEnd > 0 && s > deck.length - deck.rampEnd) return g1 + (deck.deckY - g1) * Math.max(0, (deck.length - s) / deck.rampEnd)
  return deck.deckY
}

const endTilt = new Map<string, readonly [number, number, number, number]>()

/**
 * 两端地面横坡（每米，[起端左, 起端右, 末端左, 末端右]，左 = 左法向一侧）：桥头落在斜坡上时端头地面左右不等高
 * （翡翠湾桥南端压在中国城西门 1 : 12 坡尾，outerHalf 两侧差 0.41 m），平的引坡端头会一边埋进铺装、一边悬空。
 */
function deckTilts(deck: MldLineDeck): readonly [number, number, number, number] {
  let e = endTilt.get(deck.id)
  if (!e) {
    const o = deck.outerHalf
    const ax = deck.axis
    const side = (p: readonly [number, number], q: readonly [number, number], sign: number): [number, number] => {
      const len = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1
      const nx = (-(q[1] - p[1]) / len) * sign
      const nz = ((q[0] - p[0]) / len) * sign
      const gc = groundHeight(p[0], p[1])
      const lim = (v: number) => Math.max(-0.25, Math.min(0.25, v))
      return [lim((groundHeight(p[0] + nx * o, p[1] + nz * o) - gc) / o), lim((gc - groundHeight(p[0] - nx * o, p[1] - nz * o)) / o)]
    }
    const n = ax.length - 1
    // 末端切向取倒数第二点 → 末点，与里程方向一致（左法向同号）
    const [l1, r1] = side(ax[n], ax[n - 1], -1)
    e = [...side(ax[0], ax[1], 1), l1, r1]
    endTilt.set(deck.id, e)
  }
  return e
}

/**
 * 线形桥面 (s, 带号横距 lat) 处的面高：deckFloor + 引坡段横向随地面（端头左右贴两侧地面，到坡顶线性收平，平跨不变）。
 * 脚底（deckAt）与 bridges.ts 桥面板 / 栏杆同源。
 */
export function deckSurface(deck: MldLineDeck, s: number, lat: number): number {
  const y = deckFloor(deck, s)
  if (!lat) return y
  const [l0, r0, l1, r1] = deckTilts(deck)
  if (deck.rampStart > 0 && s < deck.rampStart) return y + (lat > 0 ? l0 : r0) * lat * (1 - Math.max(0, s / deck.rampStart))
  if (deck.rampEnd > 0 && s > deck.length - deck.rampEnd) return y + (lat > 0 ? l1 : r1) * lat * (1 - Math.max(0, (deck.length - s) / deck.rampEnd))
  return y
}

/** 当前点所在桥面（可走宽度内，s ∈ [0, L]）；多块重叠取最高。 */
export function deckAt(x: number, z: number): DeckHit | null {
  let hit: DeckHit | null = null
  for (const d of MLD_DECKS) {
    if (d.kind === 'line') {
      const p = projectAxis(d, x, z)
      if (p.lat > d.halfWidth || p.s < 0 || p.s > d.length) continue
      const y = deckSurface(d, p.s, p.sl)
      if (!hit || y > hit.y) hit = { deck: d, s: p.s, lat: p.lat, y }
    } else {
      const c = Math.cos(d.rot)
      const s = Math.sin(d.rot)
      const dx = x - d.x
      const dz = z - d.z
      const lx = dx * c - dz * s
      const lz = dx * s + dz * c
      if (Math.abs(lx) > d.hw || Math.abs(lz) > d.hd) continue
      if (!hit || d.deckY > hit.y) hit = { deck: d, s: 0, lat: Math.max(Math.abs(lx) / d.hw, Math.abs(lz) / d.hd), y: d.deckY }
    }
  }
  return hit
}

/** 桥头接地小广场：免岸线余量（仍需在园区陆地、不在水里）。 */
function onPad(x: number, z: number): boolean {
  for (const d of MLD_DECKS) {
    if (d.kind !== 'line') continue
    const r = d.halfWidth + MLD_PAD_EXTRA
    const a = d.axis[0]
    const b = d.axis[d.axis.length - 1]
    if (d.padStart && Math.hypot(x - a[0], z - a[1]) <= r) return true
    if (d.padEnd && Math.hypot(x - b[0], z - b[1]) <= r) return true
  }
  return false
}

/** 在哪座实桥上（桥面可走宽度内）：返回桥 id，否则 null。 */
export function onBridge(x: number, z: number): string | null {
  const h = deckAt(x, z)
  return h && h.deck.kind === 'line' && h.deck.bridge ? h.deck.id : null
}

/** 水面（不可走）：灵湖 / 河道 / 内湖里且不在桥面上。 */
export function isWater(x: number, z: number): boolean {
  return isWaterAt(x, z) && !deckAt(x, z)
}

/** 脚底高度（相对园区地面）：桥面取桥面高，其余取地形网格。 */
export function floorAt(x: number, z: number): number {
  const h = deckAt(x, z)
  return h ? h.y : groundHeight(x, z)
}

function elevated(h: DeckHit, x: number, z: number): boolean {
  return h.y - groundHeight(x, z) > ELEVATED
}

// ── 障碍（16 m 均匀网格哈希） ────────────────────────────────────────────

/** 构建期生成的附加障碍（树干等），与静态表一起参与碰撞。 */
export type MldExtraObstacles = readonly MldObstacle[]

/** 均匀网格边长（米）。 */
const OB_CELL = 16
/** 建格预膨胀余量（米）：覆盖常规人物半径，单格 O(1) 命中；r 超限时自动扩格查询保证与暴力一致。 */
const OB_MARGIN = 1.6
/** extra 数量不超过该阈值时直接线性扫描，避免临时 Map 开销；超过则按数组引用 WeakMap 缓存 16 m 网格。 */
const EXTRA_GRID_MIN = 16

interface ObstacleGrid {
  readonly n: number
  readonly first: MldObstacle | undefined
  readonly last: MldObstacle | undefined
  readonly minI: number
  readonly maxI: number
  readonly minJ: number
  readonly maxJ: number
  readonly cells: Map<number, number[]>
}

const EMPTY_IDX: readonly number[] = []
const extraGridCache = new WeakMap<readonly MldObstacle[], ObstacleGrid>()
let staticGridCache: ObstacleGrid | null = null

const cellKey = (i: number, j: number): number => (i + 32768) * 65536 + (j + 32768)

function buildObstacleGrid(list: readonly MldObstacle[]): ObstacleGrid {
  const cells = new Map<number, number[]>()
  let minI = Infinity
  let maxI = -Infinity
  let minJ = Infinity
  let maxJ = -Infinity

  for (let idx = 0; idx < list.length; idx++) {
    const o = list[idx]
    let hx: number
    let hz: number
    if (o.kind === 'circle') {
      hx = o.r
      hz = o.r
    } else {
      const c = Math.abs(Math.cos(o.rot))
      const s = Math.abs(Math.sin(o.rot))
      hx = o.hw * c + o.hd * s
      hz = o.hw * s + o.hd * c
    }
    const i0 = Math.floor((o.x - hx - OB_MARGIN) / OB_CELL)
    const i1 = Math.floor((o.x + hx + OB_MARGIN) / OB_CELL)
    const j0 = Math.floor((o.z - hz - OB_MARGIN) / OB_CELL)
    const j1 = Math.floor((o.z + hz + OB_MARGIN) / OB_CELL)
    if (i0 < minI) minI = i0
    if (i1 > maxI) maxI = i1
    if (j0 < minJ) minJ = j0
    if (j1 > maxJ) maxJ = j1
    // 按原始 idx 升序插入，保证每格内索引天然有序且无重复。
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const k = cellKey(i, j)
        let bucket = cells.get(k)
        if (!bucket) cells.set(k, (bucket = []))
        bucket.push(idx)
      }
    }
  }

  return {
    n: list.length,
    first: list[0],
    last: list[list.length - 1],
    minI,
    maxI,
    minJ,
    maxJ,
    cells,
  }
}

function getStaticGrid(): ObstacleGrid {
  if (!staticGridCache) staticGridCache = buildObstacleGrid(MLD_OBSTACLES)
  return staticGridCache
}

function getExtraGrid(list: readonly MldObstacle[]): ObstacleGrid | null {
  if (list.length <= EXTRA_GRID_MIN) return null
  const cached = extraGridCache.get(list)
  if (cached && cached.n === list.length && cached.first === list[0] && cached.last === list[list.length - 1]) {
    return cached
  }
  const built = buildObstacleGrid(list)
  extraGridCache.set(list, built)
  return built
}

// ── V2-E 台地挡土墙（压顶段 = 盒障碍；landscape 压顶矮墙同一张表） ─────────

/** 一段挡土墙：a–b 在台地边线上，(nx, nz) 指向台外（墙脚方向）；trimA/B、capA/B 仅渲染用，碰撞不读。 */
export interface ReliefWall {
  readonly a: XZ
  readonly b: XZ
  readonly nx: number
  readonly nz: number
  readonly pad: string
  /** 碰撞盒从边线往墙外伸多远（缺省 WALL_RUN = 挡土墙坡脚）；两侧紧挨可走面的矮墙（火山步道 / 观景台）用短的。 */
  readonly run?: number
  readonly trimA?: number
  readonly trimB?: number
  readonly capA?: boolean
  readonly capB?: boolean
}

/** 压顶矮墙内侧面离台地边线（m，= landscape PARAPET_IN + PARAPET_T / 2）：盒障碍从这里起往台外盖满整条墙坡。 */
export const RELIEF_WALL_INNER = 0.48
/** 压顶矮墙高 / 厚（米）：内侧面贴 RELIEF_WALL_INNER；landscape 渲染、player 镜头落点同一组值。 */
export const RELIEF_PARAPET_H = 0.62
export const RELIEF_PARAPET_T = 0.36
/** 施工高差（不含自然起伏）坡度超过该值即「墙面」：坡道口两肩、拐角楔、临水墙段都靠它挡（1:12 坡道 0.083、台阶另算）。 */
export const RELIEF_MAX_SLOPE = 0.45
/** 施工高差低于该值的坡肩（坡道舌尖两侧的脚踝高土埂）不算墙。 */
const RELIEF_LOW = 0.5
/** §20 观景台投币望远镜静态碰撞圆：圆心沿镜筒朝外偏 0.10 m、半径 0.36 m，包住立柱 + 镜头箱 + 前伸镜筒 + 目镜。 */
const VOLCANO_SCOPE_SHIFT = 0.1
const VOLCANO_SCOPE_R = 0.36

let reliefWallCache: readonly ReliefWall[] | null = null
let reliefObstacleCache: readonly MldObstacle[] | null = null
let reliefAllCache: readonly MldObstacle[] | null = null
let reliefGridCache: ObstacleGrid | null = null

function insideStatic(x: number, z: number, r: number): boolean {
  const cand = queryGrid(getStaticGrid(), x, z, r)
  for (let i = 0; i < cand.length; i++) if (obstaclePush(MLD_OBSTACLES[cand[i]], x, z, r)) return true
  return false
}

/**
 * 外拐角回缩 / 补角上限参数（同 relief.ts VOLCANO_OUTER_OFFSET / VOLCANO_OUTER_SEAM / VOLCANO_MITER_MAX）。
 * 接头容差比火山（VOLCANO_FREE_END 0.02）宽到 0.05：临水矮墙链与台地边在城台东北角差 2.4 cm 对不齐，按 0.02 会在拐角里补两片假端盖。
 */
const WALL_OUTER_OFFSET = 0.12
const WALL_OUTER_SEAM = 0.01
const WALL_FREE_END = 0.05
const WALL_MITER_MAX = 1
/** 火山条目前缀：已在 relief.volcanoWalls 内算好 trim / cap，保持原对象不动。 */
const VOLCANO_PAD_PREFIX = 'pacific-volcano'

/** 点 p 到线段 a–b 的最短距离。 */
function distPointSeg(px: number, pz: number, a: XZ, b: XZ): number {
  const dx = b[0] - a[0]
  const dz = b[1] - a[1]
  const l2 = dx * dx + dz * dz
  if (l2 <= 1e-12) return Math.hypot(px - a[0], pz - a[1])
  const t = Math.max(0, Math.min(1, ((px - a[0]) * dx + (pz - a[1]) * dz) / l2))
  return Math.hypot(px - (a[0] + dx * t), pz - (a[1] + dz * t))
}

/**
 * 判两端点是否由同一原始折点往墙外拐（内拐角）各补角伸长得到：
 * (ux, uz) 沿 i 段指向 pi，(vx, vz) 沿 j 段离开 pj；先按 RELIEF_WALL_INNER * tan(ang / 2)
 * （封顶 WALL_MITER_MAX，同 relief.ts）反推原始折点，再沿 (u + v) 对称拟合伸长量兜底。
 */
function isMiterInnerCorner(
  pi: XZ,
  ux: number,
  uz: number,
  nxi: number,
  nzi: number,
  lenI: number,
  pj: XZ,
  vx: number,
  vz: number,
  nxj: number,
  nzj: number,
  lenJ: number,
): boolean {
  const turnI = vx * nxi + vz * nzi
  const turnJ = -ux * nxj - uz * nzj
  if (turnI <= 1e-6 || turnJ <= 1e-6) return false
  const cos = Math.max(-1, Math.min(1, ux * vx + uz * vz))
  const ang = Math.acos(cos)
  if (ang <= 1e-6) return false
  const eRaw = RELIEF_WALL_INNER * Math.tan(ang / 2)
  const eCap = Math.min(WALL_MITER_MAX, eRaw)
  if (Math.hypot(pi[0] - ux * eCap - (pj[0] + vx * eCap), pi[1] - uz * eCap - (pj[1] + vz * eCap)) <= WALL_FREE_END) {
    return true
  }
  const wx = ux + vx
  const wz = uz + vz
  const w2 = wx * wx + wz * wz
  if (w2 <= 1e-4) return false
  const eFit = ((pi[0] - pj[0]) * wx + (pi[1] - pj[1]) * wz) / w2
  if (eFit <= 0 || eFit > eRaw + WALL_FREE_END) return false
  if (eFit > Math.max(WALL_MITER_MAX, Math.min(lenI, lenJ)) + WALL_FREE_END) return false
  return Math.hypot(pi[0] - ux * eFit - (pj[0] + vx * eFit), pi[1] - uz * eFit - (pj[1] + vz * eFit)) <= WALL_FREE_END
}

/** 为非火山条目补算自由端端盖（capA/B）与外拐角回缩（trimA/B）；顺序、条数、碰撞几何及火山条目引用不变。 */
function applyNonVolcanoCapsAndTrims(walls: ReliefWall[]): void {
  interface WallMeta {
    readonly idx: number
    readonly w: ReliefWall
    readonly len: number
    readonly ux: number
    readonly uz: number
    readonly minX: number
    readonly maxX: number
    readonly minZ: number
    readonly maxZ: number
    connA: boolean
    connB: boolean
    trimA: number
    trimB: number
  }
  const items: WallMeta[] = []
  for (let idx = 0; idx < walls.length; idx++) {
    const w = walls[idx]!
    if (w.pad.startsWith(VOLCANO_PAD_PREFIX)) continue
    const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1])
    if (len <= 1e-9) continue
    items.push({
      idx,
      w,
      len,
      ux: (w.b[0] - w.a[0]) / len,
      uz: (w.b[1] - w.a[1]) / len,
      minX: Math.min(w.a[0], w.b[0]),
      maxX: Math.max(w.a[0], w.b[0]),
      minZ: Math.min(w.a[1], w.b[1]),
      maxZ: Math.max(w.a[1], w.b[1]),
      connA: false,
      connB: false,
      trimA: 0,
      trimB: 0,
    })
  }
  // 补角内拐角两端距恒 ≤ 2 * RELIEF_WALL_INNER * sin(ang / 2) ≤ 0.96 m，外扩 1 m 粗筛无损
  const reach = 2 * RELIEF_WALL_INNER + WALL_FREE_END + 0.02
  for (let i = 0; i < items.length; i++) {
    const a = items[i]!
    for (let j = i + 1; j < items.length; j++) {
      const b = items[j]!
      if (a.maxX + reach < b.minX || b.maxX + reach < a.minX || a.maxZ + reach < b.minZ || b.maxZ + reach < a.minZ) {
        continue
      }
      for (let ei = 0; ei < 2; ei++) {
        const pi = ei === 0 ? a.w.a : a.w.b
        const sI = ei === 0 ? -1 : 1
        const ux = a.ux * sI
        const uz = a.uz * sI
        for (let ej = 0; ej < 2; ej++) {
          const pj = ej === 0 ? b.w.a : b.w.b
          const sJ = ej === 0 ? 1 : -1
          const vx = b.ux * sJ
          const vz = b.uz * sJ
          const d = Math.hypot(pi[0] - pj[0], pi[1] - pj[1])
          if (d <= WALL_FREE_END) {
            if (ei === 0) a.connA = true
            else a.connB = true
            if (ej === 0) b.connA = true
            else b.connB = true
            const turnI = vx * a.w.nx + vz * a.w.nz
            const turnJ = -ux * b.w.nx - uz * b.w.nz
            if (turnI < -1e-6 && turnJ < -1e-6) {
              const cos = Math.max(-1, Math.min(1, ux * vx + uz * vz))
              const ang = Math.acos(cos)
              if (ang > 1e-6) {
                const tr = Math.min(WALL_OUTER_OFFSET, Math.max(0, WALL_OUTER_OFFSET * Math.tan(ang / 2) - WALL_OUTER_SEAM))
                if (tr > 0) {
                  if (ei === 0) a.trimA = Math.max(a.trimA, tr)
                  else a.trimB = Math.max(a.trimB, tr)
                  if (ej === 0) b.trimA = Math.max(b.trimA, tr)
                  else b.trimB = Math.max(b.trimB, tr)
                }
              }
            }
          } else if (isMiterInnerCorner(pi, ux, uz, a.w.nx, a.w.nz, a.len, pj, vx, vz, b.w.nx, b.w.nz, b.len)) {
            if (ei === 0) a.connA = true
            else a.connB = true
            if (ej === 0) b.connA = true
            else b.connB = true
          }
        }
      }
      if (!a.connA && distPointSeg(a.w.a[0], a.w.a[1], b.w.a, b.w.b) <= WALL_FREE_END) a.connA = true
      if (!a.connB && distPointSeg(a.w.b[0], a.w.b[1], b.w.a, b.w.b) <= WALL_FREE_END) a.connB = true
      if (!b.connA && distPointSeg(b.w.a[0], b.w.a[1], a.w.a, a.w.b) <= WALL_FREE_END) b.connA = true
      if (!b.connB && distPointSeg(b.w.b[0], b.w.b[1], a.w.a, a.w.b) <= WALL_FREE_END) b.connB = true
    }
  }
  for (const m of items) {
    const w = m.w
    walls[m.idx] = {
      ...w,
      ...(m.trimA > 0 ? { trimA: m.trimA } : {}),
      ...(m.trimB > 0 ? { trimB: m.trimB } : {}),
      ...(!m.connA ? { capA: true } : {}),
      ...(!m.connB ? { capB: true } : {}),
    }
  }
}

/**
 * 台地挡土墙段（压顶矮墙渲染与碰撞同源）：padEdgeSegments（已留坡道口 / 台阶口 / 桥头）再去掉
 * 临水、骑在城墙 / 建筑上、落差 < 0.8 m 的段；再接火山登顶条目（relief.volcanoWalls）；
 * 末尾接城台临水矮墙条目（shore-kind.shoreParapetWalls，下水口子已留开口）。
 */
export function reliefWalls(): readonly ReliefWall[] {
  if (reliefWallCache) return reliefWallCache
  const out: ReliefWall[] = []
  for (const seg of padEdgeSegments()) {
    const pad = RELIEF_PADS.find(p => p.id === seg.pad)
    if (!pad) continue
    const [ax, az] = seg.a
    const [bx, bz] = seg.b
    const len = Math.hypot(bx - ax, bz - az)
    if (len < 0.2) continue
    let nx = -(bz - az) / len
    let nz = (bx - ax) / len
    const mx = (ax + bx) / 2
    const mz = (az + bz) / 2
    if (insideRing(pad.ring, mx + nx * 0.5, mz + nz * 0.5)) {
      nx = -nx
      nz = -nz
    }
    if (isWaterAt(mx, mz) || isWaterAt(mx + nx * 3, mz + nz * 3)) continue
    if (insideStatic(mx, mz, 0.8)) continue
    if (groundHeight(mx - nx * 0.3, mz - nz * 0.3) - groundHeight(mx + nx * 5, mz + nz * 5) < 0.8) continue
    out.push({ a: seg.a, b: seg.b, nx, nz, pad: seg.pad })
  }
  // 火山登顶（TERRAIN-PLAN §20）：步道两侧、观景台台沿、火山口沿、锥脚一圈（步道口留开）；排在临水矮墙前（临水条目保持表尾）
  for (const w of volcanoWalls()) out.push(w)
  for (const w of shoreParapetWalls()) out.push(w)
  applyNonVolcanoCapsAndTrims(out)
  reliefWallCache = out
  return out
}

/** 每段挡土墙一个有向盒：沿边 hw = 半段长 + 0.05（相邻段搭接、拐角不漏），横向从压顶内侧盖到墙脚（run，缺省 WALL_RUN）。 */
export function reliefObstacles(): readonly MldObstacle[] {
  if (reliefObstacleCache) return reliefObstacleCache
  reliefObstacleCache = reliefWalls().map(w => {
    const run = w.run ?? WALL_RUN
    const off = (run - RELIEF_WALL_INNER) / 2
    const hd = (run + RELIEF_WALL_INNER) / 2
    const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1])
    const ux = (w.b[0] - w.a[0]) / len
    const uz = (w.b[1] - w.a[1]) / len
    return {
      kind: 'box' as const,
      x: (w.a[0] + w.b[0]) / 2 + w.nx * off,
      z: (w.a[1] + w.b[1]) / 2 + w.nz * off,
      hw: len / 2 + 0.05,
      hd,
      rot: Math.atan2(-uz, ux),
      label: `relief-wall:${w.pad}`,
    }
  })
  return reliefObstacleCache
}

/** 全部地形静态障碍 = reliefObstacles（与 reliefWalls 一一对应）+ 火山观景台投币望远镜圆。 */
export function reliefAll(): readonly MldObstacle[] {
  if (reliefAllCache) return reliefAllCache
  reliefAllCache = [
    ...reliefObstacles(),
    ...volcanoScopes().map(s => ({
      kind: 'circle' as const,
      x: s.x + s.ux * VOLCANO_SCOPE_SHIFT,
      z: s.z + s.uz * VOLCANO_SCOPE_SHIFT,
      r: VOLCANO_SCOPE_R,
      label: 'pacific-volcano-scope',
    })),
  ]
  return reliefAllCache
}

function getReliefGrid(): ObstacleGrid {
  if (!reliefGridCache) reliefGridCache = buildObstacleGrid(reliefAll())
  return reliefGridCache
}

let reliefBoundsCache: readonly { minX: number; maxX: number; minZ: number; maxZ: number }[] | null = null
function reliefBounds(): readonly { minX: number; maxX: number; minZ: number; maxZ: number }[] {
  if (reliefBoundsCache) return reliefBoundsCache
  reliefBoundsCache = RELIEF_PADS.map(p => {
    const b = ringBounds(p.ring)
    const reach = (p.top - p.base) * RAMP_RUN + 1
    return { minX: b.minX - reach, maxX: b.maxX + reach, minZ: b.minZ - reach, maxZ: b.maxZ + reach }
  })
  return reliefBoundsCache
}

/**
 * 施工高差的墙面（挡土墙坡、坡道口两肩、拐角楔）：只看 reliefHeight（自然起伏不算），台阶与火山台层不算。
 * 盒障碍挡住整段墙；这里兜住没压顶的地方（坡道肩、临水墙段），寻路 / 排队规划走 walkable 同一判据。
 */
export function reliefWallAt(x: number, z: number): boolean {
  let near = false
  for (const b of reliefBounds()) {
    if (x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ) {
      near = true
      break
    }
  }
  if (!near || reliefMark(x, z) !== 1) return false
  const h0 = reliefHeight(x, z)
  if (h0 < RELIEF_LOW || onStairApron(x, z, h0)) return false
  const h = 0.25
  const gx = reliefHeight(x + h, z) - reliefHeight(x - h, z)
  const gz = reliefHeight(x, z + h) - reliefHeight(x, z - h)
  return Math.hypot(gx, gz) / (2 * h) > RELIEF_MAX_SLOPE
}

function cellIndices(grid: ObstacleGrid, cx: number, cz: number): readonly number[] {
  if (cx < grid.minI || cx > grid.maxI || cz < grid.minJ || cz > grid.maxJ) return EMPTY_IDX
  return grid.cells.get(cellKey(cx, cz)) ?? EMPTY_IDX
}

function rangeIndices(grid: ObstacleGrid, x: number, z: number, r: number): readonly number[] {
  const pad = r - OB_MARGIN
  const i0 = Math.max(grid.minI, Math.floor((x - pad) / OB_CELL))
  const i1 = Math.min(grid.maxI, Math.floor((x + pad) / OB_CELL))
  const j0 = Math.max(grid.minJ, Math.floor((z - pad) / OB_CELL))
  const j1 = Math.min(grid.maxJ, Math.floor((z + pad) / OB_CELL))
  if (i0 > i1 || j0 > j1) return EMPTY_IDX
  if (i0 === i1 && j0 === j1) return grid.cells.get(cellKey(i0, j0)) ?? EMPTY_IDX
  const seen = new Set<number>()
  for (let j = j0; j <= j1; j++) {
    for (let i = i0; i <= i1; i++) {
      const bucket = grid.cells.get(cellKey(i, j))
      if (!bucket) continue
      for (let k = 0; k < bucket.length; k++) seen.add(bucket[k])
    }
  }
  if (seen.size === 0) return EMPTY_IDX
  return [...seen].sort((a, b) => a - b)
}

function queryGrid(grid: ObstacleGrid, x: number, z: number, r: number): readonly number[] {
  if (r <= OB_MARGIN) return cellIndices(grid, Math.floor(x / OB_CELL), Math.floor(z / OB_CELL))
  return rangeIndices(grid, x, z, r)
}

function obstaclePush(o: MldObstacle, x: number, z: number, r: number): MldXZ | null {
  if (o.kind === 'circle') {
    const dx = x - o.x
    const dz = z - o.z
    const d = Math.hypot(dx, dz)
    const min = o.r + r
    if (d >= min) return null
    if (d < 1e-6) return { x: o.x + min, z: o.z }
    return { x: o.x + (dx / d) * min, z: o.z + (dz / d) * min }
  }
  const c = Math.cos(o.rot)
  const s = Math.sin(o.rot)
  const dx = x - o.x
  const dz = z - o.z
  // 世界 → 局部（rotation.y 的逆）。
  const lx = dx * c - dz * s
  const lz = dx * s + dz * c
  const qx = Math.min(o.hw, Math.max(-o.hw, lx))
  const qz = Math.min(o.hd, Math.max(-o.hd, lz))
  let nx: number
  let nz: number
  const ox = lx - qx
  const oz = lz - qz
  const d = Math.hypot(ox, oz)
  if (d > 1e-6) {
    if (d >= r) return null
    nx = qx + (ox / d) * r
    nz = qz + (oz / d) * r
  } else {
    // 圆心已在盒内：沿穿透最浅的轴推出去。
    const px = o.hw - Math.abs(lx)
    const pz = o.hd - Math.abs(lz)
    if (px < pz) {
      nx = Math.sign(lx || 1) * (o.hw + r)
      nz = lz
    } else {
      nx = lx
      nz = Math.sign(lz || 1) * (o.hd + r)
    }
  }
  // 局部 → 世界。
  return { x: o.x + nx * c + nz * s, z: o.z - nx * s + nz * c }
}

/**
 * 单轮推出某障碍表：若推出导致跨过 16 m 网格边界，则切换新格并从 lastIdx 之后续扫，
 * 保证推进轨迹与全表顺序暴力扫描逐位一致。
 */
function pushOutList(
  list: readonly MldObstacle[],
  grid: ObstacleGrid | null,
  x: number,
  z: number,
  r: number,
): MldXZ {
  let px = x
  let pz = z
  if (!list.length) return { x: px, z: pz }
  if (!grid) {
    for (let i = 0; i < list.length; i++) {
      const hit = obstaclePush(list[i], px, pz, r)
      if (hit) {
        px = hit.x
        pz = hit.z
      }
    }
    return { x: px, z: pz }
  }

  let lastIdx = -1
  let cx = Math.floor(px / OB_CELL)
  let cz = Math.floor(pz / OB_CELL)
  let cand = r <= OB_MARGIN ? cellIndices(grid, cx, cz) : rangeIndices(grid, px, pz, r)
  let pos = 0

  while (pos < cand.length) {
    const idx = cand[pos++]
    if (idx <= lastIdx) continue
    lastIdx = idx
    const hit = obstaclePush(list[idx], px, pz, r)
    if (!hit) continue
    px = hit.x
    pz = hit.z
    if (r <= OB_MARGIN) {
      const ncx = Math.floor(px / OB_CELL)
      const ncz = Math.floor(pz / OB_CELL)
      if (ncx !== cx || ncz !== cz) {
        cx = ncx
        cz = ncz
        cand = cellIndices(grid, cx, cz)
        pos = 0
      }
    } else {
      cand = rangeIndices(grid, px, pz, r)
      pos = 0
    }
  }
  return { x: px, z: pz }
}

/** 推出所有障碍（两轮足够处理两个相邻障碍的夹角）。 */
export function pushOutObstacles(x: number, z: number, r: number = MLD_PLAYER.radius, extra: MldExtraObstacles = []): MldXZ {
  const staticGrid = getStaticGrid()
  const extraGrid = extra.length ? getExtraGrid(extra) : null
  let px = x
  let pz = z
  for (let pass = 0; pass < 2; pass++) {
    const p1 = pushOutList(MLD_OBSTACLES, staticGrid, px, pz, r)
    px = p1.x
    pz = p1.z
    const pr = pushOutList(reliefAll(), getReliefGrid(), px, pz, r)
    px = pr.x
    pz = pr.z
    if (extra.length) {
      const p2 = pushOutList(extra, extraGrid, px, pz, r)
      px = p2.x
      pz = p2.z
    }
  }
  return { x: px, z: pz }
}

export function insideObstacle(x: number, z: number, r = 0, extra: MldExtraObstacles = []): string | null {
  const staticCand = queryGrid(getStaticGrid(), x, z, r)
  for (let i = 0; i < staticCand.length; i++) {
    const o = MLD_OBSTACLES[staticCand[i]]
    if (obstaclePush(o, x, z, r)) return o.label
  }
  const relief = reliefAll()
  const reliefCand = queryGrid(getReliefGrid(), x, z, r)
  for (let i = 0; i < reliefCand.length; i++) {
    const o = relief[reliefCand[i]]
    if (obstaclePush(o, x, z, r)) return o.label
  }
  if (!extra.length) return null
  const extraGrid = getExtraGrid(extra)
  if (!extraGrid) {
    for (let i = 0; i < extra.length; i++) {
      const o = extra[i]
      if (obstaclePush(o, x, z, r)) return o.label
    }
    return null
  }
  const extraCand = queryGrid(extraGrid, x, z, r)
  for (let i = 0; i < extraCand.length; i++) {
    const o = extra[extraCand[i]]
    if (obstaclePush(o, x, z, r)) return o.label
  }
  return null
}

// ── 可站 / 移动 ─────────────────────────────────────────────────────────

const RING8: readonly (readonly [number, number])[] = [
  [1, 0], [-1, 0], [0, 1], [0, -1], [0.7071, 0.7071], [-0.7071, 0.7071], [0.7071, -0.7071], [-0.7071, -0.7071],
]

function landOk(x: number, z: number): boolean {
  return inParkRings(x, z) && !isWaterAt(x, z)
}

/**
 * 实桥栏带：可走宽外到外沿 + r（沿轴 s ∈ [0, L] 两端再外扩）立着栏杆望柱和桥面板边（翡翠湾望柱从桥头 s = 0 立到桥尾），地上的人不能贴着引坡走进去
 * （只挡 resolveStep 走入、已在带里可走出；不进 walkable，迷宫 / 围合规划的净空查询不变）
 * （P 单 3ecd：翡翠湾桥北桥头，人站地面 0、横距 2.22，引坡面 0.6 m，半身穿栏）。
 */
function bridgeFlank(x: number, z: number, r: number): boolean {
  for (const d of MLD_DECKS) {
    if (d.kind !== 'line' || !d.bridge) continue
    const p = projectAxis(d, x, z)
    // 两端各外扩 r + 0.2：桥头望柱须弥座宽 0.36 m 立在 s = 0 / L，人身不贴进柱身
    if (p.s > -r - 0.2 && p.s < d.length + r + 0.2 && p.lat > d.halfWidth && p.lat < d.outerHalf + r) return true
  }
  return false
}

/**
 * 可以站：
 * - 桥面（可走宽度内）：只要不在障碍里；
 * - 桥头小广场：在园区陆地、不在水里、不在障碍里；
 * - 其余：脚底周围一圈（SHORE_CLEAR + r）都在园区陆地且不是水，坡度不超限，不在障碍里。
 */
export function walkable(x: number, z: number, r: number = MLD_PLAYER.radius, extra: MldExtraObstacles = []): boolean {
  if (insideObstacle(x, z, r * 0.92, extra)) return false
  if (deckAt(x, z)) return true
  if (!landOk(x, z)) return false
  if (reliefWallAt(x, z)) return false
  if (onPad(x, z)) return true
  const c = SHORE_CLEAR + r
  for (const [ox, oz] of RING8) if (!landOk(x + ox * c, z + oz * c)) return false
  return groundSlope(x, z) <= MAX_SLOPE
}

/** 栏杆：在架高桥面上只能留在同一组桥面；也不能从侧面跨进架高桥面。 */
function railOk(from: MldXZ, to: MldXZ): boolean {
  const a = deckAt(from.x, from.z)
  const b = deckAt(to.x, to.z)
  if (a && elevated(a, from.x, from.z) && (!b || b.deck.group !== a.deck.group)) return false
  if (b && elevated(b, to.x, to.z) && !(a && a.deck.group === b.deck.group)) return false
  return true
}

/** 一次移动最多这么长一步（0.12 m 薄栏 + 玩家直径 0.7 m：跑步 9 m/s × 0.1 s = 0.9 m 一步会穿栏）。 */
export const MOVE_SUBSTEP_M = 0.3

/**
 * 单向闸（IDOK-644 出口闸）：线段 a–b，只许沿 (fx, fz) 穿过；反向穿越被挡。零厚度，不参与推出。
 */
export interface MldOneWay {
  readonly a: readonly [number, number]
  readonly b: readonly [number, number]
  readonly fx: number
  readonly fz: number
  readonly label: string
}

/** from → to 是否反向穿过某道单向闸（落在闸线上也算穿过）；给 margin > 0 时提前在闸杆外侧 margin 米处拦截（体积碰撞防穿杆）。 */
export function oneWayBlocks(from: MldXZ, to: MldXZ, gates: readonly MldOneWay[], margin = 0): boolean {
  return oneWayHit(from, to, gates, margin) !== null
}

/** 命中反向阻挡的单向闸（用于体积截停、沿闸滑行与三辊闸卡滞抖动反馈）。 */
export function oneWayHit(from: MldXZ, to: MldXZ, gates: readonly MldOneWay[], margin = 0): MldOneWay | null {
  for (const g of gates) {
    const d0 = (from.x - g.a[0]) * g.fx + (from.z - g.a[1]) * g.fz
    const d1 = (to.x - g.a[0]) * g.fx + (to.z - g.a[1]) * g.fz
    // 允许出站（d1 >= d0）；仅当从外侧（d0 >= margin - 0.08，且位于外半空间 d0 >= -0.02）向内越过 margin 平面时拦截
    if (!(d1 < d0 - 1e-6 && d0 >= margin - 0.08 && d1 < margin)) continue
    // 穿越点（或贴杆投影点）在闸杆范围内（两端按 margin 外扩，防斜角擦边钻入）？
    const denom = d0 - d1
    const t = denom > 1e-9 ? Math.max(0, Math.min(1, (d0 - margin) / denom)) : 0
    const px = from.x + (to.x - from.x) * t
    const pz = from.z + (to.z - from.z) * t
    const ux = g.b[0] - g.a[0]
    const uz = g.b[1] - g.a[1]
    const L2 = ux * ux + uz * uz
    if (L2 <= 1e-12) continue
    const L = Math.sqrt(L2)
    const proj = ((px - g.a[0]) * ux + (pz - g.a[1]) * uz) / L
    if (proj >= -margin * 0.6 && proj <= L + margin * 0.6) return g
  }
  return null
}

/**
 * 一步移动：先把目标点推出障碍（贴墙滑行），落点若仍不可站（下水 / 出界 / 翻栏杆 / 爬崖），
 * 依次退回只走 x、只走 z，最后原地不动。保证返回值总是可站的（起点可站的前提下）。
 * 长于 MOVE_SUBSTEP_M 的移动拆成小步逐步推（防穿薄栏）；给了单向闸则按玩家半径在闸杆外侧实心截停并允许沿闸滑行。
 */
export function resolveMove(
  from: MldXZ,
  to: MldXZ,
  r: number = MLD_PLAYER.radius,
  extra: MldExtraObstacles = [],
  oneWay: readonly MldOneWay[] = [],
  onOneWayBlock?: (gate: MldOneWay) => void,
): MldXZ {
  const dx = to.x - from.x
  const dz = to.z - from.z
  const n = Math.max(1, Math.ceil(Math.hypot(dx, dz) / MOVE_SUBSTEP_M))
  const gateMargin = Math.min(r * 0.9, 0.32)
  let cur: MldXZ = { x: from.x, z: from.z }
  for (let k = 0; k < n; k++) {
    const stepTo = { x: cur.x + dx / n, z: cur.z + dz / n }
    const next = resolveStep(cur, stepTo, r, extra)
    if (oneWay.length) {
      const hit = oneWayHit(cur, next, oneWay, gateMargin)
      if (hit) {
        onOneWayBlock?.(hit)
        // 沿闸杆切向滑行：去掉反向穿入分量，保留平行闸杆的移动分量，手感自然且严防穿入
        const sx = stepTo.x - cur.x
        const sz = stepTo.z - cur.z
        const inward = sx * hit.fx + sz * hit.fz
        if (inward < 0) {
          const slideTo = { x: cur.x + sx - hit.fx * inward, z: cur.z + sz - hit.fz * inward }
          const slid = resolveStep(cur, slideTo, r, extra)
          if (!oneWayHit(cur, slid, oneWay, gateMargin)) {
            cur = slid
            continue
          }
        }
        break
      }
    }
    cur = next
  }
  return cur
}

function resolveStep(from: MldXZ, to: MldXZ, r: number, extra: MldExtraObstacles): MldXZ {
  const y0 = floorAt(from.x, from.z)
  const tryAt = (x: number, z: number): MldXZ | null => {
    const p = pushOutObstacles(x, z, r, extra)
    const step = Math.hypot(p.x - from.x, p.z - from.z)
    // 推出不应把人推远过一步：防止被推进另一块障碍后弹飞。
    if (step > Math.hypot(x - from.x, z - from.z) + r * 2 + 0.05) return null
    if (!walkable(p.x, p.z, r, extra)) return null
    if (!railOk(from, p)) return null
    if (!deckAt(p.x, p.z) && bridgeFlank(p.x, p.z, r * 0.92) && !bridgeFlank(from.x, from.z, r * 0.92)) return null
    if (Math.abs(floorAt(p.x, p.z) - y0) > STEP_UP + step * MAX_SLOPE) return null
    return p
  }
  return tryAt(to.x, to.z) ?? tryAt(to.x, from.z) ?? tryAt(from.x, to.z) ?? { x: from.x, z: from.z }
}

/** 从任意点找最近的可站点（传送 / 探针兜底）：沿螺旋向外搜。 */
export function nearestWalkable(x: number, z: number, r: number = MLD_PLAYER.radius, extra: MldExtraObstacles = []): MldXZ {
  if (walkable(x, z, r, extra)) return { x, z }
  for (let ring = 1; ring <= 60; ring++) {
    const rad = ring * 0.75
    const n = Math.max(8, Math.round(ring * 6))
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2
      const px = x + Math.cos(a) * rad
      const pz = z + Math.sin(a) * rad
      if (walkable(px, pz, r, extra)) return { x: px, z: pz }
    }
  }
  return { x: MLD_PARK.arrival.x, z: MLD_PARK.arrival.z }
}

// ── 片区 ─────────────────────────────────────────────────────────────────

/** 项目认领区：单个 queue:* / flow:* 障碍组的 2D 凸包（逆时针顶点）。 */
export interface ZoneClaim {
  readonly label: string
  readonly zone: MldZoneId
  readonly hull: readonly XZ[]
  readonly minX: number
  readonly maxX: number
  readonly minZ: number
  readonly maxZ: number
  readonly area: number
}

/** 项目认领区空间哈希粗格边长（米）。 */
const CLAIM_CELL = 8
const INV_CLAIM_CELL = 1 / CLAIM_CELL
/** 凸包与粗格边界的浮点容差（米），避免恰好落在边 / 顶点的牌坊与闸口被舍入误拒。 */
const CLAIM_EPS = 1e-7
/**
 * 认领区外扩（米）：凸包外这么近也算该项目（取最近的凸包），盖住排队口牌坊前那一截园路 / 草边。
 * 旋转木马排队口外 1.2 m 的 (145.9, 107.6)（china.swing PLAN 里老板圈的「秋千牌坊一带」）原来落回 Voronoi 判成南太平洋区。
 */
const CLAIM_PAD = 3
/** 外接正八边形切点偏移系数（tan(π/8) = √2 − 1）。 */
const OCT_TAN = Math.SQRT2 - 1

const CLAIM_ZONE_LIST: readonly MldZoneId[] = [
  'gate',
  'china',
  'west',
  'dream',
  'pirate',
  'pacific',
  'europe',
  'mantuoluo',
  'bridge',
]
const CLAIM_ZONES: ReadonlySet<string> = new Set<string>(CLAIM_ZONE_LIST)

interface ClaimGrid {
  readonly n: number
  readonly first: ZoneClaim | undefined
  readonly last: ZoneClaim | undefined
  readonly minI: number
  readonly maxI: number
  readonly minJ: number
  readonly maxJ: number
  readonly cells: Map<number, number[]>
}

interface BoundClaimsCache {
  readonly extra: readonly MldObstacle[]
  readonly n: number
  readonly first: MldObstacle | undefined
  readonly last: MldObstacle | undefined
  readonly claims: readonly ZoneClaim[]
  readonly grid: ClaimGrid | null
}

const claimGridCache = new WeakMap<readonly ZoneClaim[], ClaimGrid>()
let boundExtra: readonly MldObstacle[] | null = null
let boundClaimsCache: BoundClaimsCache | null = null
/** 认领区生效开关：园区同步构建期间关着（装饰求解 / 围栏 / 撒树等构建期 zoneAt 照旧走规划口径，不换解），建完的下一个微任务才开。 */
let claimsArmed = false

function parseClaimZone(label: string): MldZoneId | null {
  let rest: string
  if (label.startsWith('queue:')) rest = label.slice(6)
  else if (label.startsWith('flow:')) rest = label.slice(5)
  else return null
  const dot = rest.indexOf('.')
  if (dot <= 0) return null
  const prefix = rest.slice(0, dot)
  return CLAIM_ZONES.has(prefix) ? (prefix as MldZoneId) : null
}

function collectObstaclePoints(o: MldObstacle, out: XZ[]): void {
  if (o.kind === 'circle') {
    const r = o.r
    if (r <= 0) return
    const t = r * OCT_TAN
    out.push(
      [o.x + r, o.z + t],
      [o.x + r, o.z - t],
      [o.x - r, o.z + t],
      [o.x - r, o.z - t],
      [o.x + t, o.z + r],
      [o.x - t, o.z + r],
      [o.x + t, o.z - r],
      [o.x - t, o.z - r],
    )
    return
  }
  // 旋转约定同 obstaclePush / wallBox：局部 +x = (cos rot, -sin rot)，局部 +z = (sin rot, cos rot)。
  const c = Math.cos(o.rot)
  const s = Math.sin(o.rot)
  const ux = o.hw * c
  const uz = -o.hw * s
  const vx = o.hd * s
  const vz = o.hd * c
  out.push(
    [o.x + ux + vx, o.z + uz + vz],
    [o.x + ux - vx, o.z + uz - vz],
    [o.x - ux + vx, o.z - uz + vz],
    [o.x - ux - vx, o.z - uz - vz],
  )
}

function cross2(o: XZ, a: XZ, b: XZ): number {
  return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
}

/** Andrew 单调链求 2D 凸包（逆时针，去重并剔除共线冗余点）。 */
function convexHull(raw: readonly XZ[]): XZ[] {
  if (raw.length <= 1) return raw.slice()
  const pts = raw.slice().sort((a, b) => (a[0] !== b[0] ? a[0] - b[0] : a[1] - b[1]))
  const uniq: XZ[] = []
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!
    const prev = uniq[uniq.length - 1]
    if (!prev || Math.abs(p[0] - prev[0]) > 1e-9 || Math.abs(p[1] - prev[1]) > 1e-9) {
      uniq.push(p)
    }
  }
  if (uniq.length <= 2) return uniq
  const lower: XZ[] = []
  for (let i = 0; i < uniq.length; i++) {
    const p = uniq[i]!
    while (lower.length >= 2 && cross2(lower[lower.length - 2]!, lower[lower.length - 1]!, p) <= 0) {
      lower.pop()
    }
    lower.push(p)
  }
  const upper: XZ[] = []
  for (let i = uniq.length - 1; i >= 0; i--) {
    const p = uniq[i]!
    while (upper.length >= 2 && cross2(upper[upper.length - 2]!, upper[upper.length - 1]!, p) <= 0) {
      upper.pop()
    }
    upper.push(p)
  }
  lower.pop()
  upper.pop()
  for (let i = 0; i < upper.length; i++) lower.push(upper[i]!)
  return lower
}

function polygonArea(hull: readonly XZ[]): number {
  let sum = 0
  const n = hull.length
  for (let i = 0; i < n; i++) {
    const a = hull[i]!
    const b = hull[(i + 1) % n]!
    sum += a[0] * b[1] - a[1] * b[0]
  }
  return Math.abs(sum) * 0.5
}

function pointInConvexHull(hull: readonly XZ[], x: number, z: number): boolean {
  const n = hull.length
  if (n < 3) return false
  for (let i = 0; i < n; i++) {
    const a = hull[i]!
    const b = hull[(i + 1) % n]!
    if ((b[0] - a[0]) * (z - a[1]) - (b[1] - a[1]) * (x - a[0]) < -1e-9) return false
  }
  return true
}

/**
 * 提取项目认领区：按完整 label 分组收集 queue:* / flow:* 障碍角点（盒 4 角、圆外接 8 点），
 * 求凸包并附 bbox 与面积；项目 id 点前缀不是合法片区的组丢弃。
 */
export function zoneClaims(extra: readonly MldObstacle[]): ZoneClaim[] {
  const groups = new Map<string, { readonly zone: MldZoneId; readonly pts: XZ[] }>()
  for (let i = 0; i < extra.length; i++) {
    const o = extra[i]!
    const zone = parseClaimZone(o.label)
    if (!zone) continue
    let g = groups.get(o.label)
    if (!g) {
      g = { zone, pts: [] }
      groups.set(o.label, g)
    }
    collectObstaclePoints(o, g.pts)
  }
  const out: ZoneClaim[] = []
  for (const [label, g] of groups) {
    const hull = convexHull(g.pts)
    if (hull.length < 3) continue
    const area = polygonArea(hull)
    if (area <= 1e-9) continue
    let minX = Infinity
    let maxX = -Infinity
    let minZ = Infinity
    let maxZ = -Infinity
    for (let i = 0; i < hull.length; i++) {
      const p = hull[i]!
      if (p[0] < minX) minX = p[0]
      if (p[0] > maxX) maxX = p[0]
      if (p[1] < minZ) minZ = p[1]
      if (p[1] > maxZ) maxZ = p[1]
    }
    out.push({ label, zone: g.zone, hull, minX, maxX, minZ, maxZ, area })
  }
  return out
}

function buildClaimGrid(claims: readonly ZoneClaim[]): ClaimGrid {
  const cells = new Map<number, number[]>()
  let minI = Infinity
  let maxI = -Infinity
  let minJ = Infinity
  let maxJ = -Infinity

  for (let idx = 0; idx < claims.length; idx++) {
    const c = claims[idx]!
    const i0 = Math.floor((c.minX - CLAIM_PAD - CLAIM_EPS) * INV_CLAIM_CELL)
    const i1 = Math.floor((c.maxX + CLAIM_PAD + CLAIM_EPS) * INV_CLAIM_CELL)
    const j0 = Math.floor((c.minZ - CLAIM_PAD - CLAIM_EPS) * INV_CLAIM_CELL)
    const j1 = Math.floor((c.maxZ + CLAIM_PAD + CLAIM_EPS) * INV_CLAIM_CELL)
    if (i0 < minI) minI = i0
    if (i1 > maxI) maxI = i1
    if (j0 < minJ) minJ = j0
    if (j1 > maxJ) maxJ = j1
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const k = cellKey(i, j)
        let bucket = cells.get(k)
        if (!bucket) cells.set(k, (bucket = []))
        bucket.push(idx)
      }
    }
  }
  // 每格内按面积升序预排，首个命中的凸包即面积最小者。
  for (const bucket of cells.values()) {
    if (bucket.length > 1) {
      bucket.sort((a, b) => claims[a]!.area - claims[b]!.area || a - b)
    }
  }

  return {
    n: claims.length,
    first: claims[0],
    last: claims[claims.length - 1],
    minI,
    maxI,
    minJ,
    maxJ,
    cells,
  }
}

function getClaimGrid(claims: readonly ZoneClaim[]): ClaimGrid | null {
  if (!claims.length) return null
  const cached = claimGridCache.get(claims)
  if (cached && cached.n === claims.length && cached.first === claims[0] && cached.last === claims[claims.length - 1]) {
    return cached
  }
  const built = buildClaimGrid(claims)
  claimGridCache.set(claims, built)
  return built
}

function queryClaimGrid(claims: readonly ZoneClaim[], grid: ClaimGrid, x: number, z: number): MldZoneId | null {
  const ci = Math.floor(x * INV_CLAIM_CELL)
  const cj = Math.floor(z * INV_CLAIM_CELL)
  if (ci < grid.minI || ci > grid.maxI || cj < grid.minJ || cj > grid.maxJ) return null
  const bucket = grid.cells.get(cellKey(ci, cj))
  if (!bucket) return null
  const pad = CLAIM_PAD + CLAIM_EPS
  let near: MldZoneId | null = null
  let nearD = Infinity
  for (let k = 0; k < bucket.length; k++) {
    const c = claims[bucket[k]!]!
    if (x < c.minX - pad || x > c.maxX + pad || z < c.minZ - pad || z > c.maxZ + pad) continue
    if (pointInConvexHull(c.hull, x, z)) return c.zone
    // 桶按面积升序：严格小于才换，等距时面积小的先到先得
    const d = hullDistance(c.hull, x, z)
    if (d <= pad && d < nearD) {
      nearD = d
      near = c.zone
    }
  }
  return near
}

/** 凸包外一点到凸包边界的最短距离（米）。 */
function hullDistance(hull: readonly XZ[], x: number, z: number): number {
  let best = Infinity
  const n = hull.length
  for (let i = 0; i < n; i++) {
    const a = hull[i]!
    const b = hull[(i + 1) % n]!
    const dx = b[0] - a[0]
    const dz = b[1] - a[1]
    const l2 = dx * dx + dz * dz
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / l2)) : 0
    const d = Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t)
    if (d < best) best = d
  }
  return best
}

/**
 * 查点所在项目认领区：落入多个凸包时取面积最小者；都不在但离某凸包 ≤ CLAIM_PAD 时取最近的凸包；
 * 都不沾返回 null（8 m 粗格 O(1) 预筛）。
 */
export function claimZoneAt(x: number, z: number, claims: readonly ZoneClaim[]): MldZoneId | null {
  const grid = getClaimGrid(claims)
  if (!grid) return null
  return queryClaimGrid(claims, grid, x, z)
}

/**
 * 绑定运行时活障碍表（如园区构建 b.extra）；表内容变动时惰性重建认领区索引，传 null 解绑。
 * afterBuild：在同步构建开头绑定时传，认领区等本轮同步代码跑完（下一个微任务）才生效——
 * createPark 全程同步，构建期所有 zoneAt（dress/solve、perimeter-plan、placing、ground 路面色等）结果与改前逐位相同，只有运行时 HUD / 背景乐换口径。
 */
export function bindZoneClaims(extra: readonly MldObstacle[] | null, opt?: { readonly afterBuild?: boolean }): void {
  boundExtra = extra
  boundClaimsCache = null
  claimsArmed = !opt?.afterBuild
  if (extra && opt?.afterBuild) {
    queueMicrotask(() => {
      if (boundExtra === extra) claimsArmed = true
    })
  }
}

function getBoundClaims(): BoundClaimsCache | null {
  const list = boundExtra
  if (!list || !claimsArmed) return null
  const cached = boundClaimsCache
  if (
    cached &&
    cached.extra === list &&
    cached.n === list.length &&
    cached.first === list[0] &&
    cached.last === list[list.length - 1]
  ) {
    return cached
  }
  const claims = zoneClaims(list)
  const grid = getClaimGrid(claims)
  const built: BoundClaimsCache = {
    extra: list,
    n: list.length,
    first: list[0],
    last: list[list.length - 1],
    claims,
    grid,
  }
  boundClaimsCache = built
  return built
}

function planLandZoneAt(x: number, z: number): MldZoneId {
  // 规划系：下面那串矩形是测绘系坐标，新总图下不成立，水面 / 岛也按最近片区种子归区。
  if (PLAN_ENABLED) return zoneOfPlan(x, z, { anyGround: true }) ?? 'gate'
  if ((x < -60 && z < -125) || (z < -215 && x < 60)) return 'mantuoluo'
  if (insideRing(PLAN.parkingLot, x, z) || (x > 40 && x < MLD_PARK.chinaWallX && z > 162) || z > 222) return 'gate'
  if ((z < -118 && x > 60) || Math.hypot(x - HILL.x, z - HILL.z) < 44) return 'dream'
  if (x > 238 && z > -130 && z < 85) return 'west'
  if ((z > 62 && x > 118) || (z > 95 && x > -45 && x < 118)) return 'china'
  if (x >= 8 && x < 118 && z < -42) return 'pirate'
  if (x >= 30 && z <= 62) return 'pacific'
  return 'europe'
}

/**
 * 地块片区（按地块判定，顺序即优先级）：
 * 桥面 → 规划系 Voronoi 陆地片区（PLAN_ENABLED 时）→ 恒等测绘系阈值回退：
 * 曼佗罗园（西北岸 / 北湾）→ 正门广场 · 停车场 → 梦幻世界（中央林丘 + 东陆地北部）→ 美国西部（峡谷带）
 * → 欢乐中国城（东陆地南部 + 翡翠湾）→ 海盗村（西半岛东北）→ 南太平洋（双内湾）→ 欧洲区（西半岛其余）。
 * 园路定区、铺装、撒树沿用此口径，避免被项目排队 / 围合改变底图。
 */
export function planZoneAt(x: number, z: number): MldZoneId {
  if (onBridge(x, z)) return 'bridge'
  return planLandZoneAt(x, z)
}

/**
 * HUD 顶部片区名（顺序即优先级）：
 * 1. 桥面优先（跨水实桥始终显示桥区）；
 * 2. 项目认领区（已绑定 extra 时，压缩布局下避免跨区排队迷宫 / 围合被 Voronoi 判给邻区；凸包外 CLAIM_PAD 内取最近项目）；
 * 3. planZoneAt 回退（认领区外与未绑定时保持规划 / 测绘口径）。
 */
export function zoneAt(x: number, z: number): MldZoneId {
  if (onBridge(x, z)) return 'bridge'
  const bound = getBoundClaims()
  if (bound && bound.grid) {
    const hit = queryClaimGrid(bound.claims, bound.grid, x, z)
    if (hit) return hit
  }
  return planLandZoneAt(x, z)
}
