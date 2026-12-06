// @frame survey
/**
 * IDOK-644 V2-E · 施工地形（纯函数，零 THREE / DOM）：片区台地、园路坡道、台阶、火山台层。
 *
 * 只描述「人修出来的」高差：台地顶面绝对平（项目、排队、站台都落在台面上），台地边是挡土墙（4 m 网格一格内收完），
 * 园路穿台地边的地方自动放成 ≤ 1:12 的坡道（坡道两侧仍是挡土墙），陡处另给台阶（1:2，地面着色器画踏步）。
 * 自然起伏（林丘、峡谷岩体、曼佗罗坡、林地微起伏）仍在 terrain.ts，这里只叠加。
 *
 * 唯一出口：`reliefHeight(x, z)`（terrain.landHeight 叠加）与 `reliefMark(x, z)`（地面着色器挡土墙 / 踏步 / 火山岩着色掩码）。
 * 方案与各片区高差见 web/src/merryland/TERRAIN-PLAN.md。
 */
import { MLD_DECKS, MLD_PARK } from '../contract.ts'
import { PLAN } from './plan.ts'
import { distToPolyline, distToRing, insideRing, ringBounds, type Ring, type XZ } from './survey.ts'

/** 园路坡道最大坡度 1 : RAMP_RUN。 */
export const RAMP_RUN = 12
/** 挡土墙收高水平宽（= 地形网格一格，台地边对齐网格线时恰好一格立面）。 */
export const WALL_RUN = 4
/** 台阶坡度（踏步 0.15 / 0.30 m）。 */
export const STAIR_RUN = 2
/** 园路半宽（同 style/ground.ts ROAD_HALF）。 */
const ROAD_HALF = 2.4
/** 坡道两侧从「全坡道」过渡到「挡土墙」的横向距离（路缘外）。 */
const RAMP_SIDE_IN = 1.2
const RAMP_SIDE_OUT = 4.2
/** 城台南缘退进城墙内侧的距离（城墙脚落原地坪，墙外紧贴停车场环路）。 */
const CITY_WALL_INSET = 4.5

export type ReliefLand = 'china' | 'west' | 'dream' | 'pirate' | 'pacific' | 'europe' | 'mantuoluo' | 'gate'

/** 台地：多边形内顶面 = top；边外按 WALL_RUN 收到 base（园路处按 RAMP_RUN 放坡）。 */
export interface ReliefPad {
  readonly id: string
  readonly land: ReliefLand
  readonly name: string
  readonly ring: Ring
  readonly top: number
  readonly base: number
}

/** 台阶 / 直坡道：a（下端中点）→ b（上端中点），半宽 half，线性升 bottom → top。kind = 'ramp' 为 ≤ 1:12 无障碍坡道。 */
export interface ReliefStair {
  readonly id: string
  readonly kind?: 'stair' | 'ramp'
  readonly land: ReliefLand
  readonly a: XZ
  readonly b: XZ
  readonly half: number
  readonly bottom: number
  readonly top: number
  /** 台阶脚外这么远（米）连同整跑踏步宽内，台阶压过台地放坡（坡道坡肩让出台阶脚，两侧按 STAIR_BANK 收成陡坎）。 */
  readonly foot?: number
}

/** foot 台阶让出的坡肩坎坡度（高 / 水平）：> collision.RELIEF_MAX_SLOPE，坎高 ≥ 0.5 m 处仍是墙。 */
const STAIR_BANK = 2

/** 同心台层（火山）：tiers 由外到内 [半径, 顶高]；每层边外 run 米收到下一层；crater 火山口。 */
export interface ReliefCone {
  readonly id: string
  readonly land: ReliefLand
  readonly name: string
  readonly x: number
  readonly z: number
  readonly tiers: readonly (readonly [number, number])[]
  readonly run: number
  readonly crater: { readonly r: number; readonly depth: number }
}

const rect = (x0: number, z0: number, x1: number, z1: number): Ring => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]]

/** 折线向左（行进方向左手）平移 off 米（逐段平移、相邻段取交点）。 */
function offsetLine(line: readonly XZ[], off: number): XZ[] {
  const n = line.length
  const nrm = (i: number): XZ => {
    const dx = line[i + 1][0] - line[i][0]
    const dz = line[i + 1][1] - line[i][1]
    const l = Math.hypot(dx, dz) || 1
    return [dz / l, -dx / l]
  }
  const out: XZ[] = []
  for (let i = 0; i < n; i++) {
    const a = i > 0 ? nrm(i - 1) : nrm(0)
    const b = i < n - 1 ? nrm(i) : nrm(n - 2)
    let mx = a[0] + b[0]
    let mz = a[1] + b[1]
    const ml = Math.hypot(mx, mz) || 1
    mx /= ml
    mz /= ml
    const cos = Math.max(0.5, mx * b[0] + mz * b[1])
    out.push([line[i][0] + (mx * off) / cos, line[i][1] + (mz * off) / cos])
  }
  return out
}

/**
 * 中国城城台：西缘 = 西城墙 x = 128（城门坐在台口，门外园路放坡上来）；南缘退进南城墙内 CITY_WALL_INSET
 * （墙外就是停车场环路，没地方放坡，城墙脚落原地坪、墙里收台）；北面临翡翠湾（台边即驳岸），东北接西部区。
 *
 * 北缘画在湾心水面上（z = CHINA_BAY_EDGE_Z）：湾南岸 / 湾东头的岸线水侧网格点在台内（取台顶高，驳岸顶 = 台面），
 * 放坡脚（WALL_RUN）收在湾心水里，到不了湾北岸（岸线 z ≈ 144–146.6）——北岸陆地和北岸岸线水侧网格点都不抬，
 * 渲染地面与 groundHeight 同读这一份 4 m 网格。湾东北角 (192, 152) → (196, 148) 斜收上岸接东北角陆上挡墙。
 */
const CHINA_BAY_EDGE_Z = 152

function chinaRing(): Ring {
  const x = MLD_PARK.chinaWallX
  const wall = offsetLine(MLD_PARK.cityWall, CITY_WALL_INSET)
  const south = wall.filter(p => p[0] > x + 2)
  // 东南角让开停车场环路 r11 斜段（≥ 7 m）
  return [[x, CHINA_BAY_EDGE_Z], [192, CHINA_BAY_EDGE_Z], [196, 148], [204, 124], [296, 124], [296, 176], ...[...south].reverse(), [x, south[0][1]]]
}

export const RELIEF_PADS: readonly ReliefPad[] = [
  { id: 'china-terrace', land: 'china', name: '中国城城台', ring: chinaRing(), top: 2.0, base: 0 },
  {
    id: 'dream-terrace', land: 'dream', name: '梦幻高地',
    ring: [[156, -108], [262.6, -108], [262.6, -37.9], [244, -33], [220, -36], [200, -42], [184, -48], [164, -52], [156, -52]],
    top: 3.2, base: 0,
    // 南缘 (244, -33)：墙脚让开台下梦幻之旅占地（≥ 0.8 m）
  },
  // 东缘 x = 241 让开魔法工厂占地；南缘 z = -58.5 让开城堡排队迷宫；
  // 西缘 x = 220 = 城堡西墙（城堡西侧石基兼挡墙）：墙脚带（216–220）让开惊声尖叫东架脚 / 后上客台（4 m 网格点 216 落台下面）
  { id: 'dream-castle', land: 'dream', name: '城堡台', ring: rect(220, -80, 241, -58.5), top: 4.4, base: 3.2 },
  // 北缘 z = 24 退出灵湖东岸（再往北只剩 4–8 m 宽的临湖窄条，抬起来就成一道干沟）
  { id: 'europe-terrace', land: 'europe', name: '欧洲山城台', ring: rect(-76, 24, -32, 44), top: 3.2, base: 0 },
]

export const RELIEF_STAIRS: readonly ReliefStair[] = [
  // 梦幻高地南缘 → 西部小镇：大台阶（让开轰天雷排队迷宫与梦幻之旅；旁边 r12 园路即坡道）
  { id: 'dream-grand', land: 'dream', a: [218, -28.4], b: [218, -36.6], half: 3, bottom: 0, top: 3.2 },
  // 中国城西门南侧边门（门墩 z 190.2 与南城楼 z 193.2 之间）：城台 → 城外，神马影院排队从这里出城进城外迷宫。
  // 脚伸到 x 123：x 124 还在西门坡道南肩上（0.44 m），台阶脚要落平地。北半跑与脚外压着西门坡道南肩（高 ~1 m），
  // foot 2 m：踏步宽内、脚外 2 m 台阶优先，坡肩收成北侧陡坎，整宽 2.6 m 都能下到城外
  { id: 'china-west-postern', land: 'china', a: [123, 191.7], b: [128, 191.7], half: 1.3, bottom: 0, top: 2.0, foot: 2 },
  // 梦幻高地东缘 → 台下水世界前坪（东缘外 4 m 墙脚到水世界西墙之间的平地）：水世界入口支路从这一跑下。半宽 3.2：z −48 / −44 两排网格点都在台阶上；支路端 = 台阶脚，前坪留给排队
  { id: 'dream-water', land: 'dream', a: [269.2, -47], b: [262.6, -47], half: 3.2, bottom: 0, top: 3.2 },
  // 城堡台：台地面 → 城堡正门前庭。居中对正门（入口 229 / 出口 228 / 城堡支路 226.7 都从这一跑上下），半宽 4.5 容得下排队、出口两道
  { id: 'dream-castle', land: 'dream', a: [228.5, -54.9], b: [228.5, -58.5], half: 4.5, bottom: 3.2, top: 4.4 },
  // 欧洲山城台东缘 → 台下平地（往北 20 m 即卡丁车场）。半宽 4.2：z 28 / 32 / 36 三排网格点都在台阶上，整跑等宽（3.5 时只采到 z 32 一排，成楔形）
  { id: 'europe-stair', land: 'europe', a: [-25.6, 32], b: [-32, 32], half: 4.2, bottom: 0, top: 3.2 },
  // 欧洲山城台没有园路穿过：南缘补一条 1:12 无障碍直坡道（台阶旁的坡道）。半宽 2.2：x −40 / −36 两列网格点在坡面上（< 2 m 时 4 m 网格采不到，坡道整条消失、台边剩 3.3 m 陡坎）
  { id: 'europe-ramp', kind: 'ramp', land: 'europe', a: [-38, 82.6], b: [-38, 44], half: 2.2, bottom: 0, top: 3.2 },
]

export const RELIEF_CONES: readonly ReliefCone[] = [
  {
    id: 'pacific-volcano', land: 'pacific', name: '火山坡', x: 38, z: 88,
    tiers: [[24, 2.0], [18, 4.0], [12.5, 6.0], [7.5, 8.4]], run: 3, crater: { r: 3.6, depth: 1.8 },
  },
]

// ── 缓存 ────────────────────────────────────────────────────────────────

interface PadBox {
  readonly pad: ReliefPad
  readonly reach: number
  /** 园路与台地边的交点（坡道口）：只在这些口子附近放坡，平行路过的园路不抬。 */
  readonly gates: readonly XZ[]
  readonly minX: number
  readonly maxX: number
  readonly minZ: number
  readonly maxZ: number
}

let padBoxes: readonly PadBox[] | null = null
function boxes(): readonly PadBox[] {
  if (padBoxes) return padBoxes
  padBoxes = RELIEF_PADS.map(pad => {
    const b = ringBounds(pad.ring)
    const reach = (pad.top - pad.base) * RAMP_RUN + 1
    return { pad, reach, gates: crossings(pad.ring), minX: b.minX - reach, maxX: b.maxX + reach, minZ: b.minZ - reach, maxZ: b.maxZ + reach }
  })
  return padBoxes
}

/** 施工高差影响范围（包围盒：台地含放坡、台阶 / 坡道含半宽、火山含外缘）：盒外 reliefHeight 恒 0（terrain 台边加密先过这个）。 */
export function reliefExtents(): readonly { minX: number; maxX: number; minZ: number; maxZ: number }[] {
  const out = boxes().map(b => ({ minX: b.minX, maxX: b.maxX, minZ: b.minZ, maxZ: b.maxZ }))
  for (const s of RELIEF_STAIRS) {
    const r = s.half + 0.5
    out.push({ minX: Math.min(s.a[0], s.b[0]) - r, maxX: Math.max(s.a[0], s.b[0]) + r, minZ: Math.min(s.a[1], s.b[1]) - r, maxZ: Math.max(s.a[1], s.b[1]) + r })
  }
  for (const c of RELIEF_CONES) {
    const r = c.tiers[0][0] + c.run + 0.5
    out.push({ minX: c.x - r, maxX: c.x + r, minZ: c.z - r, maxZ: c.z + r })
  }
  return out
}

/**
 * 施工高差的格内折线取点（台阶 / 坡道外框四边含脚外延伸、台地环顶点），每 gap 米一点：
 * terrain 台边加密补点候选——这些折线落在 0.5 m 取点之间时，补点能直接落在折线上。
 */
export function reliefCreasePoints(gap = 0.5): XZ[] {
  const out: XZ[] = []
  const seg = (p: XZ, q: XZ) => {
    const n = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / gap))
    for (let k = 0; k <= n; k++) out.push([p[0] + ((q[0] - p[0]) * k) / n, p[1] + ((q[1] - p[1]) * k) / n])
  }
  for (const s of RELIEF_STAIRS) {
    const len = Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1])
    const ux = (s.b[0] - s.a[0]) / len
    const uz = (s.b[1] - s.a[1]) / len
    const at = (t: number, l: number): XZ => [s.a[0] + ux * t - uz * l, s.a[1] + uz * t + ux * l]
    const t0 = -(s.foot ?? 0)
    seg(at(t0, -s.half), at(len, -s.half))
    seg(at(t0, s.half), at(len, s.half))
    seg(at(0, -s.half), at(0, s.half))
    seg(at(len, -s.half), at(len, s.half))
    if (t0 < 0) seg(at(t0, -s.half), at(t0, s.half))
  }
  for (const p of RELIEF_PADS) for (const v of p.ring) out.push([v[0], v[1]])
  return out
}

/** 园路折线与环的交点。 */
export function crossings(ring: Ring): XZ[] {
  const out: XZ[] = []
  for (const l of PLAN.internalRoads) {
    for (let i = 0; i + 1 < l.length; i++) {
      const [px, pz] = l[i]
      const [qx, qz] = l[i + 1]
      for (let j = 0, k = ring.length - 1; j < ring.length; k = j++) {
        const [ax, az] = ring[k]
        const [bx, bz] = ring[j]
        const dx = qx - px
        const dz = qz - pz
        const ex = bx - ax
        const ez = bz - az
        const den = dx * ez - dz * ex
        if (Math.abs(den) < 1e-9) continue
        const t = ((ax - px) * ez - (az - pz) * ex) / den
        const u = ((ax - px) * dz - (az - pz) * dx) / den
        if (t >= 0 && t <= 1 && u >= 0 && u <= 1) out.push([px + dx * t, pz + dz * t])
      }
    }
  }
  return out
}

let bridgeEnds: readonly XZ[] | null = null
function ends(): readonly XZ[] {
  if (bridgeEnds) return bridgeEnds
  const out: XZ[] = []
  for (const d of MLD_DECKS) if (d.kind === 'line') out.push(d.axis[0], d.axis[d.axis.length - 1])
  bridgeEnds = out
  return out
}

/** 到最近园路中线的距离（cap 内）。 */
function roadDist(x: number, z: number, cap: number): number {
  let d = cap
  for (const l of PLAN.internalRoads) {
    d = Math.min(d, distToPolyline(l, x, z, d))
    if (d <= 0) break
  }
  return d
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v
}

function smooth(e0: number, e1: number, v: number): number {
  const t = clamp01((v - e0) / (e1 - e0))
  return t * t * (3 - 2 * t)
}

// ── 单件高程（不覆盖处返回 −∞） ──────────────────────────────────────────

/** 台地：内 top；外 d 米处 top − (top − base)·d / run，run 在路上放到 RAMP_RUN·Δh、离路渐回 WALL_RUN。 */
export function padHeight(b: PadBox | ReliefPad, x: number, z: number): number {
  const pb = 'pad' in b ? b : boxes().find(q => q.pad === b)
  if (!pb) return -Infinity
  if (x < pb.minX || x > pb.maxX || z < pb.minZ || z > pb.maxZ) return -Infinity
  const p = pb.pad
  if (insideRing(p.ring, x, z)) return p.top
  const d = distToRing(p.ring, x, z, pb.reach)
  if (d >= pb.reach) return -Infinity
  const run = padRun(pb, x, z, d)
  if (d >= run) return -Infinity
  return p.top - (p.top - p.base) * (d / run)
}

/** 环外 d 米处的放坡长度：挡墙 WALL_RUN，路口坡舌 RAMP_RUN·Δh，两者之间按离路距离渐变。 */
function padRun(pb: PadBox, x: number, z: number, d: number): number {
  const rampRun = (pb.pad.top - pb.pad.base) * RAMP_RUN
  if (d >= rampRun || !pb.gates.length) return WALL_RUN
  let dg = Infinity
  for (const [gx, gz] of pb.gates) dg = Math.min(dg, Math.hypot(x - gx, z - gz))
  if (dg >= rampRun + ROAD_HALF + RAMP_SIDE_OUT) return WALL_RUN
  const k = 1 - smooth(ROAD_HALF + RAMP_SIDE_IN, ROAD_HALF + RAMP_SIDE_OUT, roadDist(x, z, ROAD_HALF + RAMP_SIDE_OUT))
  return WALL_RUN + (rampRun - WALL_RUN) * k
}

export function stairHeight(s: ReliefStair, x: number, z: number): number {
  const ax = s.b[0] - s.a[0]
  const az = s.b[1] - s.a[1]
  const len = Math.hypot(ax, az)
  const ux = ax / len
  const uz = az / len
  const rx = x - s.a[0]
  const rz = z - s.a[1]
  const t = (rx * ux + rz * uz) / len
  const lat = Math.abs(-rx * uz + rz * ux)
  if (t < 0 || t > 1 || lat > s.half) return -Infinity
  return s.bottom + (s.top - s.bottom) * t
}

let stairBoxes: { readonly s: ReliefStair; readonly x0: number; readonly x1: number; readonly z0: number; readonly z1: number }[] | null = null

/** 点在台阶踏步上（坡道不算）：主角跑步限速、NPC 台阶步速（`life/gait-rules.ts`）用；先过包围盒，人流逐帧调也便宜。 */
export function onStair(x: number, z: number): boolean {
  stairBoxes ??= RELIEF_STAIRS.filter(s => s.kind !== 'ramp').map(s => ({
    s,
    x0: Math.min(s.a[0], s.b[0]) - s.half,
    x1: Math.max(s.a[0], s.b[0]) + s.half,
    z0: Math.min(s.a[1], s.b[1]) - s.half,
    z1: Math.max(s.a[1], s.b[1]) + s.half,
  }))
  for (const b of stairBoxes) {
    if (x < b.x0 || x > b.x1 || z < b.z0 || z > b.z1) continue
    if (stairHeight(b.s, x, z) > -Infinity) return true
  }
  return false
}

/** 台阶 / 坡道口外这么远（米）内算「口」：台面坡肩楔（台阶顶与台地边线没对齐处）不当墙。 */
export const STAIR_APRON_M = 1.5
/** 口内施工高与该端踏步高差不超过该值（米，= 一步能迈上的高度）才算口；更高 = 真坡肩 / 挡墙（中国城西边门台阶脚南侧）。 */
export const STAIR_APRON_DH = 0.6

/**
 * 点在台阶 / 坡道两端口外 STAIR_APRON_M 内、横向在踏步宽内，且施工高 h 与该端高差 ≤ STAIR_APRON_DH：
 * collision.reliefWallAt 不把这里当墙面（梦幻大台阶顶西侧原有 1.4 m 宽坡肩楔，人走台阶西侧上到顶被空气墙卡住）。
 */
export function onStairApron(x: number, z: number, h: number): boolean {
  for (const s of RELIEF_STAIRS) {
    const ax = s.b[0] - s.a[0]
    const az = s.b[1] - s.a[1]
    const len = Math.hypot(ax, az)
    const ux = ax / len
    const uz = az / len
    const rx = x - s.a[0]
    const rz = z - s.a[1]
    const t = rx * ux + rz * uz
    if (Math.abs(-rx * uz + rz * ux) > s.half) continue
    if (t > len && t <= len + STAIR_APRON_M && Math.abs(h - s.top) <= STAIR_APRON_DH) return true
    if (t < 0 && t >= -STAIR_APRON_M && Math.abs(h - s.bottom) <= STAIR_APRON_DH) return true
  }
  return false
}

export function coneHeight(c: ReliefCone, x: number, z: number): number {
  const d = Math.hypot(x - c.x, z - c.z)
  const outer = c.tiers[0][0] + c.run
  if (d >= outer) return -Infinity
  let h = -Infinity
  let below = 0
  for (const [r, top] of c.tiers) {
    if (d <= r) h = Math.max(h, top)
    else if (d < r + c.run) h = Math.max(h, top - (top - below) * ((d - r) / c.run))
    below = top
  }
  if (d < c.crater.r) h -= c.crater.depth * smooth(c.crater.r, c.crater.r * 0.45, d)
  return h
}

/** 到最近桥头（桥面两端）的距离。 */
export function bridgeEndDist(x: number, z: number): number {
  let d = Infinity
  for (const [ex, ez] of ends()) d = Math.min(d, Math.hypot(x - ex, z - ez))
  return d
}

/**
 * 带 foot 的台阶对台地放坡的压顶：踏步宽内、脚外 foot 米到顶端，台地高不超过该处踏步高（脚外 = bottom）；
 * 出这块后按 STAIR_BANK 抬回去（坡肩收成陡坎）。不受影响处 +∞。
 */
function stairCap(x: number, z: number): number {
  let cap = Infinity
  for (const s of RELIEF_STAIRS) {
    if (!s.foot) continue
    const ax = s.b[0] - s.a[0]
    const az = s.b[1] - s.a[1]
    const len = Math.hypot(ax, az)
    const ux = ax / len
    const uz = az / len
    const rx = x - s.a[0]
    const rz = z - s.a[1]
    const t = rx * ux + rz * uz
    if (t > len) continue
    const over = Math.max(0, Math.abs(-rx * uz + rz * ux) - s.half) + Math.max(0, -t - s.foot)
    const step = s.bottom + (s.top - s.bottom) * clamp01(t / len)
    cap = Math.min(cap, step + over * STAIR_BANK)
  }
  return cap
}

/** 施工高差（m，≥ 0），叠加到 terrain.landHeight。 */
export function reliefHeight(x: number, z: number): number {
  let h = 0
  for (const b of boxes()) {
    const v = padHeight(b, x, z)
    if (v > h) h = v
  }
  h = Math.min(h, stairCap(x, z))
  for (const s of RELIEF_STAIRS) {
    const v = stairHeight(s, x, z)
    if (v > h) h = v
  }
  for (const c of RELIEF_CONES) {
    const v = coneHeight(c, x, z)
    if (v > h) h = v
  }
  return h > 0 ? h : 0
}

/**
 * 墙带 / 坡舌掩码外扩（m）：只盖真放坡的地方（环外 d < 放坡长度）再多 1.5 m，
 * 让跨墙脚的 zone 图格（移动档一格 1.7 m，半对角 1.2 m）也取到墙带，墙脚一排毛石不被切。
 * 之前按整块包络（Δh·12 + 1 m）标，梦幻高地外 39 m 平地全是 1，玩法 / 迷宫没法拿它避墙带。
 */
const MARK_SKIRT = 1.5

/** 地面着色掩码：0 普通地表 / 1 挡土墙 · 坡道带 / 2 火山岩台层带 / 3 台阶（有无铺装都画踏步）。 */
export function reliefMark(x: number, z: number): 0 | 1 | 2 | 3 {
  for (const c of RELIEF_CONES) {
    const d = Math.hypot(x - c.x, z - c.z)
    if (d < c.tiers[0][0] + c.run + 0.5) return 2
  }
  for (const s of RELIEF_STAIRS) if (stairHeight(s, x, z) > -Infinity) return s.kind === 'ramp' ? 1 : 3
  for (const b of boxes()) {
    if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ) continue
    const d = distToRing(b.pad.ring, x, z, b.reach)
    if (insideRing(b.pad.ring, x, z) ? d < 1.2 : d < b.reach && d < padRun(b, x, z, d) + MARK_SKIRT) return 1
  }
  return 0
}

/** 台地边线（挡土墙顶，压顶 / 栏杆用）：逐边按 ≤ 2 m 切段，去掉坡道口与台阶口。 */
export function padEdgeSegments(): { a: XZ; b: XZ; pad: string }[] {
  const out: { a: XZ; b: XZ; pad: string }[] = []
  for (const p of RELIEF_PADS) {
    const r = p.ring
    for (let i = 0; i < r.length; i++) {
      const [ax, az] = r[i]
      const [bx, bz] = r[(i + 1) % r.length]
      const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 2))
      for (let k = 0; k < n; k++) {
        const a: XZ = [ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n]
        const b: XZ = [ax + ((bx - ax) * (k + 1)) / n, az + ((bz - az) * (k + 1)) / n]
        const mx = (a[0] + b[0]) / 2
        const mz = (a[1] + b[1]) / 2
        if (roadDist(mx, mz, ROAD_HALF + RAMP_SIDE_OUT) < ROAD_HALF + RAMP_SIDE_OUT) continue
        if (RELIEF_STAIRS.some(s => stairHeight({ ...s, half: s.half + 0.6 }, mx, mz) > -Infinity || Math.hypot(mx - s.b[0], mz - s.b[1]) < s.half + 0.6)) continue
        if (bridgeEndDist(mx, mz) < 5) continue
        out.push({ a, b, pad: p.id })
      }
    }
  }
  return out
}
