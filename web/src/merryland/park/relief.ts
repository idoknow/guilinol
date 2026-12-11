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

/** 同心台层（火山）：tiers 由外到内 [半径, 顶高]；每层边外 run 米收到下一层；crater 火山口；trail 登顶步道（锥台切口）。 */
export interface ReliefCone {
  readonly id: string
  readonly land: ReliefLand
  readonly name: string
  readonly x: number
  readonly z: number
  readonly tiers: readonly (readonly [number, number])[]
  readonly run: number
  readonly crater: { readonly r: number; readonly depth: number }
  readonly trail?: ReliefTrail
}

/**
 * 登顶步道（V2-E 第 6 步，TERRAIN-PLAN §20）：锥台切口。折线中线各段轴向、落 4 m 网格格心（x、z ≡ 2 mod 4），
 * 半宽 2.2 时两侧两列网格点都在步道面上（§3 第 6 条），4 m 网格整条采得到、步道面不走样。
 * 步道面高 = 沿线升程：起点 flat 米平段（园路口），之后 1 : RAMP_RUN，每个拐点前后 landing 米平台，升到顶层封顶；
 * 步道外 e 米处原地面夹在 [T − bank·e, T + bank·e]（挖方 / 填方同一个收坡），再外照旧是台层。
 */
export interface ReliefTrail {
  readonly id: string
  readonly line: readonly XZ[]
  readonly half: number
  readonly flat: number
  readonly landing: number
  readonly bank: number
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
    // 园路（x 86）西出，沿 z 110 平走 20 m 后起坡 → x 26 → z 78 → x 50 → z 94 从东侧进台顶观景台（末段伸进台面到 x 38）。
    // 整条 1:12 无障碍坡道（144 m，拐角 4 处平台），挖填收坡 1 : 0.5（bank 2），见 TERRAIN-PLAN §20
    trail: {
      id: 'pacific-volcano-trail',
      line: [[86, 110], [26, 110], [26, 78], [50, 78], [50, 94], [38, 94]],
      half: 2.2, flat: 20, landing: 2.2, bank: 2,
    },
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
    const g = trailGeo(c)
    if (g) out.push({ minX: g.minX, maxX: g.maxX, minZ: g.minZ, maxZ: g.maxZ })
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
    seg(at(t0, -s.half), at(stairEnd(s, -s.half, len), -s.half))
    seg(at(t0, s.half), at(stairEnd(s, s.half, len), s.half))
    seg(at(0, -s.half), at(0, s.half))
    if (stairEdgesOf(s).length) {
      // 顶端斜交台边：顶边沿台边逐道取
      const n = Math.max(1, Math.ceil((2 * s.half) / gap))
      for (let k = 0; k <= n; k++) {
        const l = -s.half + (2 * s.half * k) / n
        out.push(at(stairEnd(s, l, len), l))
      }
    } else seg(at(len, -s.half), at(len, s.half))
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
  let k = 1 - smooth(ROAD_HALF + RAMP_SIDE_IN, ROAD_HALF + RAMP_SIDE_OUT, roadDist(x, z, ROAD_HALF + RAMP_SIDE_OUT))
  // 中国城三拱正门前为宽阔仿古石板广场（宽 ±7.2 m），原来按单路宽 3 m 急收导致南北两肩坡度 > 1.2 触发空气墙；
  // 展宽正门西侧放坡过渡带，让三拱门前广场石板平顺衔接、消除坡肩空气墙。
  if (pb.pad.id === 'china-terrace' && x <= MLD_PARK.chinaGate.x + 0.5) {
    const dz = z - MLD_PARK.chinaGate.z
    // 北侧开阔广场（z < 186）宽缓收坡；南侧同样缓展至 z ≈ 197.4（配合西边门 foot 缓坡压顶），杜绝任何坡肩空气墙。
    if (dz < 0 && -dz < 12.5) {
      const kGate = 1 - smooth(4.5, 12.2, -dz)
      if (kGate > k) k = kGate
    } else if (dz >= 0 && dz < 10.3) {
      const kGate = 1 - smooth(2.6, 10.2, dz)
      if (kGate > k) k = kGate
    }
  }
  return WALL_RUN + (rampRun - WALL_RUN) * k
}

/** 台阶顶端对到顶层台地边的一段（台阶坐标：横偏 l0→l1 处沿轴里程 t0→t1）。 */
type StairEdge = readonly [l0: number, t0: number, l1: number, t1: number]

const stairEdges = new Map<string, readonly StairEdge[]>()

/**
 * 顶端斜交台地边的台阶（同顶高台地的环边斜穿踏步宽）：环边投到台阶坐标，按 id 缓存；顶端与台边对齐的台阶为空表。
 * 只认顶端 ±半宽内的环边，横向多算 1 m（padEdgeSegments 按半宽 + 0.6 m 查）。
 */
function stairEdgesOf(s: ReliefStair): readonly StairEdge[] {
  let out = stairEdges.get(s.id)
  if (out) return out
  const ax = s.b[0] - s.a[0]
  const az = s.b[1] - s.a[1]
  const len = Math.hypot(ax, az)
  const ux = ax / len
  const uz = az / len
  const proj = (q: XZ): [number, number] => {
    const rx = q[0] - s.a[0]
    const rz = q[1] - s.a[1]
    return [-rx * uz + rz * ux, rx * ux + rz * uz]
  }
  const list: StairEdge[] = []
  let oblique = false
  for (const p of RELIEF_PADS) {
    if (p.top !== s.top) continue
    for (let i = 0; i < p.ring.length; i++) {
      const [l0, t0] = proj(p.ring[i])
      const [l1, t1] = proj(p.ring[(i + 1) % p.ring.length])
      if (l0 === l1 || Math.max(l0, l1) < -s.half - 1 || Math.min(l0, l1) > s.half + 1) continue
      // 踏步宽内（含外扩 1 m）这段环边的里程都得落在顶端 ±半宽内，才算顶端那条台边
      const lo = Math.max(Math.min(l0, l1), -s.half - 1)
      const hi = Math.min(Math.max(l0, l1), s.half + 1)
      const tLo = t0 + ((t1 - t0) * (lo - l0)) / (l1 - l0)
      const tHi = t0 + ((t1 - t0) * (hi - l0)) / (l1 - l0)
      if (Math.abs(tLo - len) >= s.half || Math.abs(tHi - len) >= s.half) continue
      list.push([l0, t0, l1, t1])
      if (Math.abs(tLo - len) > 1e-6 || Math.abs(tHi - len) > 1e-6) oblique = true
    }
  }
  out = oblique ? list : []
  stairEdges.set(s.id, out)
  return out
}

/**
 * 横偏 side 处（有符号，同 stairHeight 的横向）台阶顶端的沿轴里程（m）：顶端对齐台边的台阶恒 = 跑长。
 * 梦幻大台阶顶 b 落在台边折角 (220, −36) 西 2 m，台边斜 17°：东半台边在 b 线之前（x 221 处早 0.73 m）、西半在之后（x 215 处晚 0.9 m）。
 * 原来踏面一律到 b 线才封顶——东半最后一段被台地挡墙坡（Δh / WALL_RUN = 1 : 1.25）顶出折角（走台阶东侧 5 m/s、30 fps 一帧升 0.131 m），
 * 西半顶外留一块往下凹的坡肩楔；现逐道把顶端对到台边，踏面坡度随之 0.35–0.43（各道仍是直坡，横向连续）。
 */
function stairEnd(s: ReliefStair, side: number, len: number): number {
  const list = stairEdgesOf(s)
  if (!list.length) return len
  let best: number | null = null
  let gap = Infinity
  // 没有台边区间盖住 side 时夹到横向最近的台边端点（不退回跑长，免得在折角纵线上切出踏面阶跃；现有台阶全宽都盖住）
  let near = Infinity
  let clampT = len
  for (const [l0, t0, l1, t1] of list) {
    if (Math.abs(side - l0) < near) { near = Math.abs(side - l0); clampT = t0 }
    if (Math.abs(side - l1) < near) { near = Math.abs(side - l1); clampT = t1 }
    if (side < Math.min(l0, l1) || side > Math.max(l0, l1)) continue
    const t = t0 + ((t1 - t0) * (side - l0)) / (l1 - l0)
    if (Math.abs(t - len) < gap) {
      gap = Math.abs(t - len)
      best = t
    }
  }
  return best ?? clampT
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
  const side = -rx * uz + rz * ux
  if (t < 0 || Math.abs(side) > s.half) return -Infinity
  const end = stairEnd(s, side, len)
  if (end === len) return t > 1 ? -Infinity : s.bottom + (s.top - s.bottom) * t
  const k = (t * len) / end
  return k > 1 ? -Infinity : s.bottom + (s.top - s.bottom) * k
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
    if (stairHeight(b.s, x, z) > -Infinity || inStairRect(b.s, x, z)) return true
  }
  return false
}

/** a–b 名义矩形（顶端没按斜台边逐道收）：限速区不随斜台边缩短，台顶斜边那侧跑下来照旧在名义顶端就收速。 */
function inStairRect(s: ReliefStair, x: number, z: number): boolean {
  const ax = s.b[0] - s.a[0]
  const az = s.b[1] - s.a[1]
  const len2 = ax * ax + az * az
  const rx = x - s.a[0]
  const rz = z - s.a[1]
  const t = (rx * ax + rz * az) / len2
  return t >= 0 && t <= 1 && Math.abs(-rx * az + rz * ax) <= s.half * Math.sqrt(len2)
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

// ── 火山登顶步道（锥台切口）与观景台 ─────────────────────────────────────

/** 步道两侧放坡最多抬 / 挖这么高（m，超出部分照旧是台层）：包围盒外扩 = 半宽 + 它 / bank。 */
const TRAIL_REACH_DH = 6

interface TrailSeg {
  readonly ax: number
  readonly az: number
  readonly ux: number
  readonly uz: number
  readonly len: number
  /** 段起点沿线里程。 */
  readonly s0: number
}

export interface TrailGeo {
  readonly cone: ReliefCone
  readonly trail: ReliefTrail
  readonly segs: readonly TrailSeg[]
  /** 不升的里程区间（起点平段 + 各拐角平台），升序。 */
  readonly flats: readonly (readonly [number, number])[]
  /** 全长（m）。 */
  readonly length: number
  /** 封顶高（= 顶层台面）。 */
  readonly top: number
  readonly minX: number
  readonly maxX: number
  readonly minZ: number
  readonly maxZ: number
}

const trailGeos = new Map<ReliefCone, TrailGeo>()

/** 步道几何缓存（无步道 null）。 */
export function trailGeo(c: ReliefCone): TrailGeo | null {
  const t = c.trail
  if (!t) return null
  const hit = trailGeos.get(c)
  if (hit) return hit
  const segs: TrailSeg[] = []
  let s = 0
  for (let i = 0; i + 1 < t.line.length; i++) {
    const [ax, az] = t.line[i]
    const [bx, bz] = t.line[i + 1]
    const len = Math.hypot(bx - ax, bz - az) || 1e-9
    segs.push({ ax, az, ux: (bx - ax) / len, uz: (bz - az) / len, len, s0: s })
    s += len
  }
  const flats: [number, number][] = [[0, t.flat]]
  for (let i = 1; i < segs.length; i++) flats.push([segs[i].s0 - t.landing, segs[i].s0 + t.landing])
  const reach = t.half + TRAIL_REACH_DH / t.bank
  const xs = t.line.map(p => p[0])
  const zs = t.line.map(p => p[1])
  const g: TrailGeo = {
    cone: c, trail: t, segs, flats, length: s, top: c.tiers[c.tiers.length - 1][1],
    minX: Math.min(...xs) - reach, maxX: Math.max(...xs) + reach, minZ: Math.min(...zs) - reach, maxZ: Math.max(...zs) + reach,
  }
  trailGeos.set(c, g)
  return g
}

/** 沿线里程 u 处的步道面施工高：平段 / 拐角平台不升，其余 1 : RAMP_RUN，到顶层封顶。 */
export function trailRise(g: TrailGeo, u: number): number {
  let climb = 0
  let prev = 0
  for (const [a, b] of g.flats) {
    if (u <= a) break
    // 短段平台区间重叠时不倒扣升程
    climb += Math.max(0, a - prev)
    prev = Math.max(prev, b)
    if (u <= b) return Math.min(g.top, climb / RAMP_RUN)
  }
  if (u > prev) climb += u - prev
  return Math.min(g.top, climb / RAMP_RUN)
}

/**
 * 到步道中线的「距离」d 与对应里程 s：步道面 = 每段一个矩形（横向 ±半宽；内部折点两头各外延半宽，拐角是方角，
 * 拐角外侧那个 4 m 网格点也落在拐角平台上），矩形内 d = 横向偏距，矩形外 d = 半宽 + 到矩形的距离。
 */
export function trailNearest(g: TrailGeo, x: number, z: number): { d: number; s: number } {
  let best = Infinity
  let bs = 0
  const last = g.segs.length - 1
  const h = g.trail.half
  for (let i = 0; i <= last; i++) {
    const q = g.segs[i]
    const rx = x - q.ax
    const rz = z - q.az
    const t = rx * q.ux + rz * q.uz
    const l = Math.abs(-rx * q.uz + rz * q.ux)
    const lo = i > 0 ? -h : 0
    const hi = i < last ? q.len + h : q.len
    const over = t < lo ? lo - t : t > hi ? t - hi : 0
    const d = over > 0 ? h + Math.hypot(over, Math.max(0, l - h)) : l
    if (d < best) {
      best = d
      bs = q.s0 + Math.max(0, Math.min(q.len, t))
    }
  }
  return { d: best, s: bs }
}

/**
 * 锥台 + 步道切口：步道半宽内 = 步道面；外 e 米夹在 [T − bank·e, T + bank·e]；包围盒外 = 原锥台。
 * 逐段求收坡上下界再取交集（不取「最近段」）：拐角内侧角平分线两边最近段会换，里程跳变让 T 阶跃（审查实测 ~9 cm 断崖）；
 * 每段的界都随位置连续变，交集也连续。坡道 1/RAMP_RUN ≪ bank，步道面上各段界都包得住本段 T，步道面高程不变。
 */
export function coneSurface(c: ReliefCone, x: number, z: number): number {
  const h0 = coneHeight(c, x, z)
  const g = trailGeo(c)
  if (!g || x < g.minX || x > g.maxX || z < g.minZ || z > g.maxZ) return h0
  let lo = -Infinity
  let hi = Infinity
  const last = g.segs.length - 1
  const h = g.trail.half
  for (let i = 0; i <= last; i++) {
    const q = g.segs[i]
    const rx = x - q.ax
    const rz = z - q.az
    const t = rx * q.ux + rz * q.uz
    const l = Math.abs(-rx * q.uz + rz * q.ux)
    const tLo = i > 0 ? -h : 0
    const tHi = i < last ? q.len + h : q.len
    const over = t < tLo ? tLo - t : t > tHi ? t - tHi : 0
    const d = over > 0 ? h + Math.hypot(over, Math.max(0, l - h)) : l
    const e = Math.max(0, d - h)
    const T = trailRise(g, q.s0 + Math.max(0, Math.min(q.len, t)))
    lo = Math.max(lo, T - g.trail.bank * e)
    hi = Math.min(hi, T + g.trail.bank * e)
  }
  const base = h0 > 0 ? h0 : 0
  return lo >= hi ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, base))
}

/** 压顶矮墙 / 碰撞盒一段（同 collision.ReliefWall）：a–b，(nx, nz) 指向墙外（落差 / 不可去的一侧）；run 碰撞盒外伸（缺省 WALL_RUN）；trimA/B、capA/B 仅渲染用。 */
export interface VolcanoWall {
  readonly a: XZ
  readonly b: XZ
  readonly nx: number
  readonly nz: number
  readonly pad: string
  readonly run?: number
  readonly trimA?: number
  readonly trimB?: number
  readonly capA?: boolean
  readonly capB?: boolean
}

/** 步道离锥心这么近起两侧上压顶矮墙（再外是园路口平段 + 低路堤，开敞）。 */
const TRAIL_WALL_FROM = 31
/** 观景台面：顶层台面高差不超过这么多（m）算台面（被步道挖方削掉的台沿不算）。 */
const DECK_TOL = 0.05
/** 步道 / 观景台矮墙的碰撞盒外伸（m）：两侧紧挨着台层 / 下一圈步道，不能照台地挡土墙那样外伸 WALL_RUN。 */
const RIM_RUN = 0.6
/**
 * 锥脚一圈碰撞盒外伸（m）：锥脚台沿起玄武岩矮墙（同步道 / 台沿矮墙，进 walls 网格），盒只伸到台沿外 0.3 m，
 * 人沿 1 : 1.5 陡坎爬到台沿下就贴着矮墙停住，看得见是什么挡的（原 1 m、不渲染 = 半坡空气墙，§21）。
 */
const FOOT_RUN = 0.3
/** 墙线取样步长（m）与一段碰撞 / 压顶最长（m）。 */
const WALL_SAMPLE = 0.1
const WALL_PIECE = 2
/**
 * 折点补角深度（m）= collision.RELIEF_WALL_INNER（压顶矮墙内侧面离边线；collision 引本文件，这里不能反引，单测守相等），
 * 伸出量封顶 VOLCANO_MITER_MAX。
 */
export const VOLCANO_MITER_DEPTH = 0.48
const VOLCANO_MITER_MAX = 1
/**
 * 外拐角（下一段往 −n 拐）渲染回缩参数（m）：矮墙外侧面离边线 = PARAPET_IN − PARAPET_T / 2 = 0.30 − 0.18 = 0.12，
 * 两段各沿自身方向回缩 VOLCANO_OUTER_OFFSET × tan(折角 / 2) − VOLCANO_OUTER_SEAM（90° 拐角缩 0.11），
 * 外侧面刚好在拐角对齐且留 1 cm 搭接，不再伸出十字头。
 */
const VOLCANO_OUTER_OFFSET = 0.12
const VOLCANO_OUTER_SEAM = 0.01
/** 自由端判定半径（m）：按补角前原始端点计，此距离内无其他火山条目端点则渲染封端盖。 */
const VOLCANO_FREE_END = 0.02

/**
 * §20 观景台投币望远镜（无字，两档均出）：台面上离锥心 r、方位角 deg（atan2(dz, dx)）。
 * 渲染进 walls 网格（landscape.buildScopes，0 新 DC），碰撞在 collision.reliefAll 登记；两边都读 volcanoScopes()。
 */
const VOLCANO_SCOPES: readonly { readonly r: number; readonly deg: number }[] = [
  { r: 6.1, deg: -168 },
  { r: 6.1, deg: -36 },
]

/** 望远镜落点 (x, z) 与朝外单位向量 (ux, uz)（镜筒朝外、目镜朝锥心）。 */
export function volcanoScopes(): readonly { readonly x: number; readonly z: number; readonly ux: number; readonly uz: number }[] {
  const out: { x: number; z: number; ux: number; uz: number }[] = []
  for (const c of RELIEF_CONES) {
    for (const s of VOLCANO_SCOPES) {
      const t = (s.deg * Math.PI) / 180
      const ux = Math.cos(t)
      const uz = Math.sin(t)
      out.push({ x: c.x + ux * s.r, z: c.z + uz * s.r, ux, uz })
    }
  }
  return out
}

/** 观景台面：顶层半径内、施工高差 ≈ 顶层台面、不在火山口里。 */
export function onVolcanoDeck(c: ReliefCone, x: number, z: number): boolean {
  const d = Math.hypot(x - c.x, z - c.z)
  const [r, top] = c.tiers[c.tiers.length - 1]
  return d <= r && d >= c.crater.r && coneSurface(c, x, z) >= top - DECK_TOL
}

/** 墙线拐过这么大角（rad）就断段（步道方角拐弯、台沿等高线与圆弧的接缝），圆弧上的逐点小折不断。 */
const WALL_BEND = 0.35

/** 折线在 b 点的转角（rad）。 */
function bend(a: XZ, b: XZ, c: XZ): number {
  const ux = b[0] - a[0]
  const uz = b[1] - a[1]
  const vx = c[0] - b[0]
  const vz = c[1] - b[1]
  return Math.abs(Math.atan2(ux * vz - uz * vx, ux * vx + uz * vz))
}

/** 闭合 / 开放折线按 keep 截成若干连续段（取样 WALL_SAMPLE），每段再按 WALL_PIECE 切块。 */
function clipPieces(pts: readonly XZ[], closed: boolean, keep: (p: XZ, nx: number, nz: number) => boolean, nrm: (a: XZ, b: XZ) => XZ): XZ[][] {
  const dense: XZ[] = []
  const ok: boolean[] = []
  const n = pts.length
  const m = closed ? n : n - 1
  for (let i = 0; i < m; i++) {
    const a = pts[i]
    const b = pts[(i + 1) % n]
    const [nx, nz] = nrm(a, b)
    const k = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / WALL_SAMPLE))
    for (let j = 0; j < k; j++) {
      const p: XZ = [a[0] + ((b[0] - a[0]) * j) / k, a[1] + ((b[1] - a[1]) * j) / k]
      dense.push(p)
      ok.push(keep(p, nx, nz))
    }
    if (!closed && i === m - 1) {
      dense.push(b)
      ok.push(keep(b, nx, nz))
    }
  }
  // 闭合线从一个丢弃点起算，免得首尾一段被切开
  let s0 = 0
  if (closed) {
    const f = ok.indexOf(false)
    if (f < 0) {
      dense.push(dense[0])
      ok.push(true)
    } else s0 = f
  }
  const runs: XZ[][] = []
  let cur: XZ[] = []
  const L = dense.length
  for (let j = 0; j < L; j++) {
    const k = (s0 + j) % L
    if (ok[k]) cur.push(dense[k])
    else if (cur.length) {
      runs.push(cur)
      cur = []
    }
  }
  if (cur.length) runs.push(cur)
  // 每段按弧长 WALL_PIECE 切块（折线拐点处也断开，块端点落在取样点上）
  const out: XZ[][] = []
  for (const r of runs) {
    if (r.length < 2) continue
    let piece: XZ[] = [r[0]]
    let acc = 0
    for (let j = 1; j < r.length; j++) {
      acc += Math.hypot(r[j][0] - r[j - 1][0], r[j][1] - r[j - 1][1])
      piece.push(r[j])
      const turn = j + 1 < r.length && bend(r[j - 1], r[j], r[j + 1]) > WALL_BEND
      if (acc >= WALL_PIECE - 1e-6 || j === r.length - 1 || turn) {
        out.push(piece)
        piece = [r[j]]
        acc = 0
      }
    }
  }
  return out
}

let volcanoWallCache: readonly VolcanoWall[] | null = null

/**
 * 火山碰撞 / 压顶矮墙条目（collision.reliefWalls 表尾，TERRAIN-PLAN §20）。可走区 A = 步道面（墙区起点以后）∪ 观景台面；
 * 候选墙线（步道面外轮廓、台沿等高线）上只留真在 A 边界上的点（里侧 0.25 m 在 A、外侧不在），交接处自然闭合、入口自然留开：
 * - `:trail` 步道两侧 + 末端（离锥心 TRAIL_WALL_FROM 内起，并进观景台处断开），盒外伸 RIM_RUN；
 * - `:deck` 观景台台沿（顶层台面边线，步道挖方削掉处跟着收进），盒外伸 RIM_RUN；
 * - `:crater` 火山口沿一圈（朝里，口内不可进）；
 * - `:foot` 锥脚（最外层台边）一圈，台沿起玄武岩矮墙（§21，原先只碰撞不渲染），步道经过处让给步道两侧墙。
 */
export function volcanoWalls(): readonly VolcanoWall[] {
  if (volcanoWallCache) return volcanoWallCache
  interface PendingWall {
    readonly a: XZ
    readonly b: XZ
    readonly rawA: XZ
    readonly rawB: XZ
    readonly nx: number
    readonly nz: number
    readonly pad: string
    readonly run: number | undefined
    readonly trimA: number
    readonly trimB: number
  }
  const pending: PendingWall[] = []
  const push = (pieces: XZ[][], pad: string, run: number | undefined, nrm: (a: XZ, b: XZ) => XZ) => {
    const ws: { a: XZ; b: XZ; nx: number; nz: number }[] = []
    for (const p of pieces) {
      const a = p[0]
      const b = p[p.length - 1]
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 0.15) continue
      const [nx, nz] = nrm(a, b)
      ws.push({ a, b, nx, nz })
    }
    // 折点处理：
    // - 往墙外侧（+n）拐（火山口一圈、步道内拐角）：矮墙内缩后张开楔口，两段各外伸 VOLCANO_MITER_DEPTH × tan(折角 / 2)；
    // - 往墙内侧（−n）拐（步道外拐角、台沿凸弧）：渲染各回缩 max(0, VOLCANO_OUTER_OFFSET × tan(折角 / 2) − VOLCANO_OUTER_SEAM)，碰撞盒 a/b 不动。
    const extA = ws.map(() => 0)
    const extB = ws.map(() => 0)
    const trimA = ws.map(() => 0)
    const trimB = ws.map(() => 0)
    for (let k = 0; k < ws.length; k++) {
      const u = ws[k]
      const j = (k + 1) % ws.length
      const v = ws[j]
      if (j === k || Math.hypot(u.b[0] - v.a[0], u.b[1] - v.a[1]) > 1e-9) continue
      const ul = Math.hypot(u.b[0] - u.a[0], u.b[1] - u.a[1])
      const vl = Math.hypot(v.b[0] - v.a[0], v.b[1] - v.a[1])
      const [ux, uz] = [(u.b[0] - u.a[0]) / ul, (u.b[1] - u.a[1]) / ul]
      const [vx, vz] = [(v.b[0] - v.a[0]) / vl, (v.b[1] - v.a[1]) / vl]
      const cos = Math.max(-1, Math.min(1, ux * vx + uz * vz))
      const ang = Math.acos(cos)
      const turn = vx * u.nx + vz * u.nz
      if (turn > 1e-6) {
        const e = Math.min(VOLCANO_MITER_MAX, VOLCANO_MITER_DEPTH * Math.tan(ang / 2))
        extB[k] = e
        extA[j] = e
      } else if (turn < -1e-6 && ang > 1e-6) {
        const tr = Math.min(VOLCANO_OUTER_OFFSET, Math.max(0, VOLCANO_OUTER_OFFSET * Math.tan(ang / 2) - VOLCANO_OUTER_SEAM))
        if (tr > 0) {
          trimB[k] = tr
          trimA[j] = tr
        }
      }
    }
    ws.forEach((w, k) => {
      const l = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1])
      const ux = (w.b[0] - w.a[0]) / l
      const uz = (w.b[1] - w.a[1]) / l
      const a: XZ = [w.a[0] - ux * extA[k], w.a[1] - uz * extA[k]]
      const b: XZ = [w.b[0] + ux * extB[k], w.b[1] + uz * extB[k]]
      pending.push({ a, b, rawA: w.a, rawB: w.b, nx: w.nx, nz: w.nz, pad, run, trimA: trimA[k], trimB: trimB[k] })
    })
  }
  const radialOf = (c: ReliefCone) => (a: XZ, b: XZ): XZ => {
    const mx = (a[0] + b[0]) / 2 - c.x
    const mz = (a[1] + b[1]) / 2 - c.z
    const l = Math.hypot(mx, mz) || 1
    return [mx / l, mz / l]
  }
  const ring = (c: ReliefCone, r: number, n: number): XZ[] => {
    const pts: XZ[] = []
    for (let k = 0; k < n; k++) {
      const t = (k / n) * Math.PI * 2
      pts.push([c.x + r * Math.cos(t), c.z + r * Math.sin(t)])
    }
    return pts
  }
  for (const c of RELIEF_CONES) {
    const g = trailGeo(c)
    const [deckR, top] = c.tiers[c.tiers.length - 1]
    const radial = radialOf(c)
    // 墙区起点里程：中线第一次进到离锥心 TRAIL_WALL_FROM 内
    let sWall = Infinity
    if (g) {
      for (let s = 0; s <= g.length; s += 0.5) {
        const p = trailPoint(g, s)
        if (Math.hypot(p[0] - c.x, p[1] - c.z) <= TRAIL_WALL_FROM) {
          sWall = s
          break
        }
      }
    }
    // tol：步道面边界取样带容差（折点取样恰落在半宽线上，浮点误差会随机丢掉拐角点，两段在拐角各断 0.1 m、补角 / 回缩都接不上）
    const inA = (x: number, z: number, tol: number) => {
      if (onVolcanoDeck(c, x, z)) return true
      if (!g) return false
      const q = trailNearest(g, x, z)
      return q.d <= g.trail.half + tol && q.s >= sWall
    }
    // 里侧取样从宽（外拐角点里侧正落在半宽线上）、外侧取样从严（内拐角点外侧正落在另一段半宽线上）：拐角点一律算墙线
    const edge = (p: XZ, nx: number, nz: number) => inA(p[0] - nx * 0.25, p[1] - nz * 0.25, 1e-6) && !inA(p[0] + nx * 0.25, p[1] + nz * 0.25, -1e-6)
    if (g && sWall < g.length) {
      // 步道面外轮廓（方角）：左沿 → 末端 → 右沿（逆向）；法向 = 行进方向右手（左沿朝左、右沿朝右、末端朝前）
      const L = offsetLine(g.trail.line, g.trail.half)
      const R = offsetLine(g.trail.line, -g.trail.half)
      const outline: XZ[] = [...L, ...R.slice().reverse()]
      const nrm = (a: XZ, b: XZ): XZ => {
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
        return [(b[1] - a[1]) / len, -(b[0] - a[0]) / len]
      }
      push(clipPieces(outline, false, edge, nrm), `${c.id}:trail`, RIM_RUN, nrm)
    }
    // 观景台台沿：每个方位从顶层半径往里找第一处仍是台面的点
    const N = 360
    const rim: XZ[] = []
    for (let k = 0; k < N; k++) {
      const t = (k / N) * Math.PI * 2
      const ux = Math.cos(t)
      const uz = Math.sin(t)
      const on = (r: number) => coneSurface(c, c.x + ux * r, c.z + uz * r) >= top - DECK_TOL
      let r = deckR
      while (r > c.crater.r + 1 && !on(r)) r -= 0.05
      // 二分到 mm：等高线连续，2 m 一段的弦不被锯齿折断
      if (r < deckR) {
        let hi = Math.min(deckR, r + 0.05)
        for (let it = 0; it < 12; it++) {
          const mid = (r + hi) / 2
          if (on(mid)) r = mid
          else hi = mid
        }
      }
      rim.push([c.x + ux * r, c.z + uz * r])
    }
    push(clipPieces(rim, true, edge, radial), `${c.id}:deck`, RIM_RUN, radial)
    const inward = (a: XZ, b: XZ): XZ => {
      const [x, z] = radial(a, b)
      return [-x, -z]
    }
    push(clipPieces(ring(c, c.crater.r, 72), true, () => true, inward), `${c.id}:crater`, undefined, inward)
    // 锥脚：步道面（含两侧墙盒）以外的弧段；端点压进步道墙盒外伸范围内，接缝不漏人
    const footKeep = (p: XZ) => !g || trailNearest(g, p[0], p[1]).d > g.trail.half + RIM_RUN / 2
    push(clipPieces(ring(c, c.tiers[0][0], 480), true, footKeep, radial), `${c.id}:foot`, FOOT_RUN, radial)
  }
  const freeEnd = (p: XZ, self: number): boolean => {
    for (let m = 0; m < pending.length; m++) {
      if (m === self) continue
      const q = pending[m]
      if (Math.hypot(p[0] - q.rawA[0], p[1] - q.rawA[1]) <= VOLCANO_FREE_END) return false
      if (Math.hypot(p[0] - q.rawB[0], p[1] - q.rawB[1]) <= VOLCANO_FREE_END) return false
    }
    return true
  }
  const out: VolcanoWall[] = []
  for (let k = 0; k < pending.length; k++) {
    const p = pending[k]
    out.push({
      a: p.a,
      b: p.b,
      nx: p.nx,
      nz: p.nz,
      pad: p.pad,
      ...(p.run === undefined ? {} : { run: p.run }),
      ...(p.trimA > 0 ? { trimA: p.trimA } : {}),
      ...(p.trimB > 0 ? { trimB: p.trimB } : {}),
      ...(freeEnd(p.rawA, k) ? { capA: true } : {}),
      ...(freeEnd(p.rawB, k) ? { capB: true } : {}),
    })
  }
  volcanoWallCache = out
  return out
}

/** 林地自然起伏在火山上压平：锥脚外 QUIET_FADE 米内渐入，步道两侧同样（台面 / 步道面就是施工高差本身，不再叠林地起伏）。 */
const QUIET_FADE = 6

/** 林地起伏系数 0..1（terrain.landHeight 乘到林地 fbm 上）：火山锥与登顶步道上 0，外沿 QUIET_FADE 米渐回 1。 */
export function reliefQuiet(x: number, z: number): number {
  let f = 1
  for (const c of RELIEF_CONES) {
    const r0 = c.tiers[0][0] + c.run
    const d = Math.hypot(x - c.x, z - c.z)
    if (d < r0 + QUIET_FADE) f = Math.min(f, smooth(r0, r0 + QUIET_FADE, d))
    const g = trailGeo(c)
    if (!g || x < g.minX || x > g.maxX || z < g.minZ || z > g.maxZ) continue
    const e = trailNearest(g, x, z).d - g.trail.half
    if (e < QUIET_FADE) f = Math.min(f, smooth(0, QUIET_FADE, e))
  }
  return f
}

/** 步道中线上里程 s 处的点。 */
export function trailPoint(g: TrailGeo, s: number): XZ {
  for (const q of g.segs) {
    if (s <= q.s0 + q.len) {
      const t = Math.max(0, s - q.s0)
      return [q.ax + q.ux * t, q.az + q.uz * t]
    }
  }
  const q = g.segs[g.segs.length - 1]
  return [q.ax + q.ux * q.len, q.az + q.uz * q.len]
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
    const side = -rx * uz + rz * ux
    const overSide = Math.max(0, Math.abs(side) - s.half)
    const overFoot = Math.max(0, -t - s.foot)
    const step = s.bottom + (s.top - s.bottom) * clamp01(t / len)
    // 中国城西边门：脚外与南肩取 max(step, 0.41 · 外距)（梯度 < RELIEF_MAX_SLOPE，台阶脚一圈可走）。
    // 北肩（朝正门中拱）自踏步脚起收成陡坎：0.41 缓坡会从 z 190.4 一路挖到 186，把中拱南半门洞和南石狮脚下掏成斜沟；
    // 陡坎段（x ≥ 121.5，stair-gait 台阶口单测点 (121.5, 190.0) 要 > 0.5 m）由门墩（x ≥ 124）与南石狮石基（x 121.43–123.37）挡住，缓陡过渡（x 121.3–121.6）大半压在狮座底下
    const isChinaPostern = s.id === 'china-west-postern'
    if (isChinaPostern) {
      const bankSide = side < 0 ? 0.41 + (STAIR_BANK - 0.41) * smooth(-1.7, -1.4, t) : 0.41
      // 脚外：踏步宽内顺台阶往西留 8 m 平道（排队出城走这条），两肩顺台阶方向 0.41 平坡；原四周锥面把脚压成坑、西侧鼓 1 m 土包
      cap = Math.min(cap, Math.max(step, Math.hypot(overSide * bankSide, Math.max(0, overFoot - 8) * 0.41)))
    } else {
      cap = Math.min(cap, step + (overSide + overFoot) * STAIR_BANK)
    }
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
    const v = coneSurface(c, x, z)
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

/** 火山口焦土沿口沿外扩过渡宽（米）：style/ground.ts 着色器判定严格止于 crater.r + CRATER_FADE。 */
export const CRATER_FADE = 0.35

/**
 * 火山口焦土权重（0..1）：口内 d ≤ r 为 1，口沿外 CRATER_FADE 内平滑过渡、外沿锁死；远景像素足迹 fw 大时过渡带只往里展宽。
 * style/ground.ts 的 GLSL mldCraterMix 同式（node 单测读不了 ground.ts，纯函数放这里）。
 */
export function craterMix(x: number, z: number, fw: number): number {
  const w = Math.max(CRATER_FADE, fw)
  let k = 0
  for (const c of RELIEF_CONES) {
    const d = Math.hypot(x - c.x, z - c.z)
    const edge = c.crater.r + CRATER_FADE
    const t = Math.min(1, Math.max(0, (d - (edge - w)) / w))
    const s = 1 - t * t * (3 - 2 * t)
    if (s > k) k = s
  }
  return k
}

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
