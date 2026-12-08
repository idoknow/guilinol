// IDOK-1212 — osmanthus (桂花) bus-stop decoration: the pure data/algorithm layer.
//
// No three.js, no DOM (the session-nonce helper guards sessionStorage/crypto the way
// bus-shelter-clearance.ts guards fetch). `bus-stops.ts` draws what this works out; node tests
// import this file directly. Rolls are stateless hashes: they never touch `simRandom.draws()`.
import {streamState} from '../sim/random'
import {SHIZIJIE_DECOR_EXCLUSION_POLY, pointInRelPoly, toShizijieRel} from '../shizijie-zone'
import {splitName} from './bus-stop-layout'

// ——— fixed stations (real coordinates from public/street-furniture/bus-stops.json) ———

export type FixedOsmanthusSpec = {
  /** Row index in bus-stops.json, for reference only; matching is by coordinate + name. */
  row: number
  station: string
  x: number
  z: number
  /** three rotation.y of the stop frame, baked from the json so cutouts need no parsed stop. */
  yaw: number
  mode: 'shelter' | 'pole'
  side: 1 | -1
  length: number
  offset: number
  front: number
  depth: number
  standeeAllowed: boolean
}

/** A row matches a fixed spec within this distance (m) plus the station's main name. */
export const FIXED_MATCH_RADIUS = 3.0

/**
 * The five osmanthus stations (12 rows). 桂林北站 keeps the standard 4.2 × 1.5 shelter; the other
 * shelter rows are compact (front −0.15, depth 1.10) so they fit the narrow verge. 桂林站 idx 144/145
 * stay poles under the guilin_station.glb canopy. Synthetic test rows never match: the names differ.
 */
export const FIXED_OSMANTHUS_STOPS: readonly FixedOsmanthusSpec[] = [
  {
    row: 0,
    station: '桂林北站',
    x: -144.92,
    z: -5745.97,
    yaw: 1.426,
    mode: 'shelter',
    side: 1,
    length: 4.2,
    offset: 2.6,
    front: -0.4,
    depth: 1.5,
    standeeAllowed: true,
  },
  {
    row: 1,
    station: '桂林北站',
    x: -111.9,
    z: -5713.8,
    yaw: 2.986,
    mode: 'shelter',
    side: 1,
    length: 4.2,
    offset: 2.6,
    front: -0.4,
    depth: 1.5,
    standeeAllowed: true,
  },
  {
    row: 72,
    station: '乐群路口',
    x: -824.5,
    z: -456.17,
    yaw: 1.416,
    mode: 'shelter',
    side: 1,
    length: 4.2,
    offset: 2.6,
    front: -0.15,
    depth: 1.1,
    standeeAllowed: false,
  },
  {
    row: 76,
    station: '乐群路口',
    x: -826.75,
    z: -310.16,
    yaw: -1.825,
    mode: 'shelter',
    side: -1,
    length: 4.2,
    offset: 2.6,
    front: -0.15,
    depth: 1.1,
    standeeAllowed: false,
  },
  {
    row: 77,
    station: '艺术馆',
    x: -1324.5,
    z: -271.62,
    yaw: 2.709,
    mode: 'shelter',
    side: -1,
    length: 4.2,
    offset: 2.6,
    front: -0.15,
    depth: 1.1,
    standeeAllowed: false,
  },
  {
    row: 78,
    station: '艺术馆',
    x: -1346.41,
    z: -257.77,
    yaw: -0.465,
    mode: 'shelter',
    side: -1,
    length: 4.2,
    offset: 2.6,
    front: -0.15,
    depth: 1.1,
    standeeAllowed: false,
  },
  {
    row: 81,
    station: '解放西路',
    x: -1076.34,
    z: -223.0,
    yaw: -0.198,
    mode: 'shelter',
    side: -1,
    length: 3.8,
    offset: 2.4,
    front: -0.15,
    depth: 1.1,
    standeeAllowed: false,
  },
  {
    row: 84,
    station: '解放西路',
    x: -1042.66,
    z: -186.31,
    yaw: -0.19,
    mode: 'shelter',
    side: 1,
    length: 3.2,
    offset: 2.1,
    front: -0.15,
    depth: 1.1,
    standeeAllowed: false,
  },
  {
    row: 137,
    station: '桂林站',
    x: -2067.24,
    z: 1653.49,
    yaw: -1.905,
    mode: 'shelter',
    side: 1,
    length: 4.2,
    offset: 2.6,
    front: -0.15,
    depth: 1.1,
    standeeAllowed: false,
  },
  {
    row: 139,
    station: '桂林站',
    x: -2050.91,
    z: 1684.28,
    yaw: 1.285,
    mode: 'shelter',
    side: 1,
    length: 4.2,
    offset: 2.6,
    front: -0.15,
    depth: 1.1,
    standeeAllowed: false,
  },
  {
    row: 144,
    station: '桂林站',
    x: -2040.38,
    z: 1765.02,
    yaw: -1.276,
    mode: 'pole',
    side: 1,
    length: 4.2,
    offset: 2.6,
    front: -0.4,
    depth: 1.5,
    standeeAllowed: false,
  },
  {
    row: 145,
    station: '桂林站',
    x: -2034.5,
    z: 1765.09,
    yaw: -1.567,
    mode: 'pole',
    side: 1,
    length: 4.2,
    offset: 2.6,
    front: -0.4,
    depth: 1.5,
    standeeAllowed: false,
  },
]

/** The fixed spec for a stop: nearest within 3.0 m whose station equals the name's main part, else null. */
export function matchFixedOsmanthusSpec(stop: {x: number; z: number; name: string}): FixedOsmanthusSpec | null {
  const main = splitName(stop.name).main
  if (!main) return null
  let best: FixedOsmanthusSpec | null = null,
    bestD2 = FIXED_MATCH_RADIUS * FIXED_MATCH_RADIUS
  for (const spec of FIXED_OSMANTHUS_STOPS) {
    if (spec.station !== main) continue
    const d2 = (stop.x - spec.x) ** 2 + (stop.z - spec.z) ** 2
    if (d2 <= bestD2) {
      best = spec
      bestD2 = d2
    }
  }
  return best
}

/**
 * 十字街(解放西路) idx 228/277 stand ~30 m west of the Shizijie precinct, OUTSIDE
 * SHIZIJIE_DECOR_EXCLUSION_POLY, so they keep their own stops; 十字街(解放东路) idx 297/320 and
 * 解放东路 idx 87/88 are INSIDE it (the landmark model carries its own shelters there).
 */
export function isShizijieWestSplitNote(name: string, x: number, z: number): boolean {
  if (!name.includes('解放西路') || splitName(name).main !== '十字街') return false
  const [rx, rz] = toShizijieRel(x, z)
  return !pointInRelPoly(rx, rz, SHIZIJIE_DECOR_EXCLUSION_POLY)
}

// ——— tiers ———

export type OsmanthusTier = 'fixed' | 'high' | 'medium' | 'low'
export const TIER_WEIGHTS: Record<OsmanthusTier, number> = {fixed: 1, high: 0.48, medium: 0.22, low: 0.08}

const HIGH_KEYWORDS = [
  '十字街',
  '中心广场',
  '正阳',
  '微笑堂',
  '万象城',
  '联达',
  '万达',
  '客世界',
  '两江四湖',
  '日月双塔',
  '象山',
  '漓江桥',
  '解放桥',
  '汽车总站',
  '客运',
  '桂林西站',
  '琴潭',
  '三里店',
  '阳桥',
  '南门桥',
  '东西巷',
  '王城',
  '伏波山',
  '叠彩山',
  '七星公园',
  '穿山',
  '榕湖',
  '杉湖',
  '木龙湖',
  '甲天下',
  '体育中心',
  '芦笛岩',
  '香江饭店',
  '机场',
  '火车',
  '高铁',
]

/** High-tier spatial anchors (world x, z, radius m): cores the names alone would miss. */
const HIGH_ANCHORS: readonly (readonly [number, number, number])[] = [
  [-880, -170, 300], // 十字街 / 正阳步行街
  [-630, 30, 300], // 中心广场
  [-950, -40, 300], // 微笑堂 / 阳桥一带
  [-1170, 1080, 280], // 象山公园
  [-980, 630, 280], // 两江四湖 / 榕杉湖
  [1400, 1850, 300], // 三里店广场
  [-3438, 2266, 260], // 琴潭汽车客运站
  [-2450, 2602, 260], // 联达广场
]

const MEDIUM_KEYWORDS = [
  '中山中路',
  '中山南路',
  '中山北路',
  '解放东路',
  '解放西路',
  '滨江路',
  '七星路',
  '穿山路',
  '上海路',
  '翠竹路',
  '翊武路',
  '观漪桥',
  '凤北',
  '东镇',
  '信义',
  '西凤',
  '环城',
  '漓江路',
  '辅星',
  '建干',
  '普陀',
  '六合',
  '五里店',
  '崇信',
  '民主路',
  '文明路',
  '安新',
  '西城',
  '临桂大道',
  '公园北路',
  '金山广场',
  '北极广场',
  '群众路口',
  '商贸城',
  '观音阁',
  '九岗岭',
  '西门',
  '桂林理工',
  '广西师大',
  '桂林医',
  '九二四',
  '人民医院',
  '花园村',
  '彭家岭',
]

/** Medium-tier arterial corridor bands (world polyline, half-width m) for unnamed/off-name stops. */
const MEDIUM_CORRIDORS: readonly {polyline: readonly (readonly [number, number])[]; halfWidth: number}[] = [
  {
    polyline: [
      [-640, -880],
      [-760, -815],
      [-880, -160],
      [-1020, 250],
      [-1250, 550],
      [-1600, 890],
      [-1920, 1450],
      [-2060, 1775],
      [-2090, 3100],
    ],
    halfWidth: 50,
  }, // 中山路纵轴
  {
    polyline: [
      [-300, -5],
      [-875, -170],
      [-1260, -242],
      [-1470, -340],
    ],
    halfWidth: 40,
  }, // 解放东西路
  {
    polyline: [
      [-430, 1905],
      [1210, 1900],
    ],
    halfWidth: 45,
  }, // 漓江路
  {
    polyline: [
      [-2210, 1925],
      [-720, 1920],
    ],
    halfWidth: 45,
  }, // 上海路
  {
    polyline: [
      [720, 965],
      [1210, 1540],
    ],
    halfWidth: 40,
  }, // 七星路
  {
    polyline: [
      [160, 145],
      [-70, 710],
      [-335, 1325],
      [-135, 2505],
    ],
    halfWidth: 40,
  }, // 穿山路
]

function distToPolyline(x: number, z: number, polyline: readonly (readonly [number, number])[]): number {
  let best = Infinity
  for (let i = 1; i < polyline.length; i++) {
    const [ax, az] = polyline[i - 1],
      [bx, bz] = polyline[i]
    const dx = bx - ax,
      dz = bz - az
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)))
    best = Math.min(best, Math.hypot(x - ax - t * dx, z - az - t * dz))
  }
  return best
}

export type OsmanthusStopInput = {
  x: number
  z: number
  name: string
  key?: string
  shelter?: boolean
  shelterCompact?: boolean
  osmanthusFixed?: FixedOsmanthusSpec
}

/** fixed (1.0) > high (0.48) > medium (0.22) > low (0.08); keywords first, then spatial anchors/bands. */
export function classifyOsmanthusTier(stop: OsmanthusStopInput): OsmanthusTier {
  if (stop.osmanthusFixed ?? matchFixedOsmanthusSpec(stop)) return 'fixed'
  const name = stop.name
  for (const word of HIGH_KEYWORDS) if (name.includes(word)) return 'high'
  for (const [ax, az, r] of HIGH_ANCHORS) if ((stop.x - ax) ** 2 + (stop.z - az) ** 2 <= r * r) return 'high'
  for (const word of MEDIUM_KEYWORDS) if (name.includes(word)) return 'medium'
  for (const corridor of MEDIUM_CORRIDORS)
    if (distToPolyline(stop.x, stop.z, corridor.polyline) <= corridor.halfWidth) return 'medium'
  return 'low'
}

// ——— deterministic rolls ———

/**
 * Stateless FNV-1a + splitmix32 finaliser (the `streamState` mix from sim/random.ts) mapped to [0, 1).
 * Same seed + group key always gives the same roll; nothing is drawn from `simRandom`, so replay
 * draw counts stay untouched.
 */
export function hashStopRoll(seed: number, groupKey: string): number {
  return streamState(seed >>> 0, groupKey) / 4294967296
}

/** Same-name stops (paired platforms) share one roll; unnamed stops roll on their own key. */
export function osmanthusGroupKey(stop: {name: string; key?: string}): string {
  const main = splitName(stop.name).main
  return main ? `station:${main}` : `stop:${stop.key ?? ''}`
}

// ——— session config ———

export type OsmanthusMode = 'auto' | 'all' | 'off'
export type OsmanthusConfig = {mode: OsmanthusMode; seed: number}

/** Stable base seed for `?verify` runs and replays without a recorded seed. */
export const OSMANTHUS_VERIFY_SEED = 20261207

function seedFromParam(value: string): number {
  if (/^-?\d+$/.test(value)) return Number(value) >>> 0
  return streamState(0, value)
}

/**
 * Seed priority: `?osmanthusSeed=` > `?replay=` (the recorded sim seed) > `?perfSeed=` > `?verify`
 * (20261207) > normal play: local date YYYYMMDD mixed with a per-session nonce.
 */
export function resolveOsmanthusConfig(
  opts: {search?: string; nowMs?: number; simSeed?: number; sessionNonce?: number} = {},
): OsmanthusConfig {
  const search = opts.search ?? (typeof location !== 'undefined' ? location.search : '')
  const params = new URLSearchParams(search)
  const flag = params.get('osmanthus')
  const mode: OsmanthusMode =
    flag === 'all' || flag === '1' || flag === 'force' || flag === 'true'
      ? 'all'
      : flag === 'off' || flag === '0' || flag === 'false'
        ? 'off'
        : 'auto'
  const explicit = params.get('osmanthusSeed')
  let seed: number
  if (explicit !== null) seed = seedFromParam(explicit)
  else if (params.has('replay')) seed = (opts.simSeed ?? OSMANTHUS_VERIFY_SEED) >>> 0
  else if (params.has('perfSeed')) seed = seedFromParam(params.get('perfSeed') ?? '')
  else if (params.has('verify')) seed = OSMANTHUS_VERIFY_SEED
  else {
    const day = new Date(opts.nowMs ?? Date.now())
    const dateNum = day.getFullYear() * 10000 + (day.getMonth() + 1) * 100 + day.getDate()
    seed = (Math.imul(dateNum, 0x9e3779b1) ^ ((opts.sessionNonce ?? 0) >>> 0)) >>> 0
  }
  return {mode, seed}
}

/** Per-session nonce from sessionStorage + crypto (never an unseeded RNG); falls back to the clock outside browsers. */
export function osmanthusSessionNonce(): number {
  try {
    if (typeof sessionStorage !== 'undefined') {
      const hit = sessionStorage.getItem('glol.osmanthus.seed')
      if (hit && /^\d+$/.test(hit)) return Number(hit) >>> 0
      const buf = new Uint32Array(1)
      globalThis.crypto?.getRandomValues?.(buf)
      const nonce = buf[0] || Date.now() >>> 0
      sessionStorage.setItem('glol.osmanthus.seed', String(nonce))
      return nonce
    }
  } catch {
    /* private mode / storage disabled */
  }
  return Date.now() >>> 0
}

export type OsmanthusEvaluation = {
  active: boolean
  tier: OsmanthusTier
  weight: number
  kind: 'shelter' | 'pole'
  standeeAllowed: boolean
}

/** Whether this stop wears osmanthus decor this session, and what may be drawn on it. */
export function evaluateOsmanthusStop(stop: OsmanthusStopInput, config: OsmanthusConfig): OsmanthusEvaluation {
  const fixed = stop.osmanthusFixed ?? matchFixedOsmanthusSpec(stop)
  const tier = classifyOsmanthusTier(stop)
  const weight = TIER_WEIGHTS[tier]
  const kind: 'shelter' | 'pole' = fixed ? fixed.mode : stop.shelter ? 'shelter' : 'pole'
  const active =
    config.mode === 'off'
      ? false
      : config.mode === 'all' || tier === 'fixed'
        ? true
        : hashStopRoll(config.seed, osmanthusGroupKey(stop)) < weight
  const standeeAllowed = fixed ? fixed.standeeAllowed : kind === 'shelter' && !stop.shelterCompact
  return {active, tier, weight, kind, standeeAllowed}
}

// ——— fixed compact shelter bay cutouts (divider/hedge/guardrail avoidance) ———

/** Along-kerb margin added to half the shelter length; the bay opening is length + 1.6 m. */
export const CUTOUT_ALONG_MARGIN = 0.8
/** Half-width of the bay across the verge (m): covers hedge, fence and guardrail offsets. */
export const CUTOUT_HALF_OUT = 1.2

export type ShelterBayCutout = {
  key: string
  row: number
  x: number
  z: number
  tx: number
  tz: number
  nx: number
  nz: number
  halfAlong: number
  halfOut: number
}

/**
 * Clearance rectangles around the 8 compact fixed shelters (idx 72, 76, 77, 78, 81, 84, 137, 139),
 * centred on the shelter plan centre in world x, z. The two standard 桂林北站 shelters need no cutout.
 */
export const FIXED_SHELTER_CUTOUTS: readonly ShelterBayCutout[] = FIXED_OSMANTHUS_STOPS.filter(
  spec => spec.mode === 'shelter' && spec.depth < 1.5,
).map(spec => {
  const nx = Math.sin(spec.yaw),
    nz = Math.cos(spec.yaw)
  const tx = nz,
    tz = -nx
  const along = spec.side * spec.offset,
    out = spec.front - spec.depth / 2
  return {
    key: `${spec.x.toFixed(2)},${spec.z.toFixed(2)}`,
    row: spec.row,
    x: spec.x + along * tx + out * nx,
    z: spec.z + along * tz + out * nz,
    tx,
    tz,
    nx,
    nz,
    halfAlong: spec.length / 2 + CUTOUT_ALONG_MARGIN,
    halfOut: CUTOUT_HALF_OUT,
  }
})

/** Parameter interval [t0, t1] of segment A→B inside the cutout rectangle, or null. */
function cutoutIntervalOnSegment(
  c: ShelterBayCutout,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): [number, number] | null {
  const dx = bx - ax,
    dz = bz - az
  const a0 = (ax - c.x) * c.tx + (az - c.z) * c.tz
  const b0 = (ax - c.x) * c.nx + (az - c.z) * c.nz
  const da = dx * c.tx + dz * c.tz
  const db = dx * c.nx + dz * c.nz
  let t0 = 0,
    t1 = 1
  for (const [p, d, h] of [
    [a0, da, c.halfAlong],
    [b0, db, c.halfOut],
  ] as const) {
    if (Math.abs(d) < 1e-9) {
      if (Math.abs(p) > h) return null
      continue
    }
    let lo = (-h - p) / d,
      hi = (h - p) / d
    if (lo > hi) {
      const swap = lo
      lo = hi
      hi = swap
    }
    t0 = Math.max(t0, lo)
    t1 = Math.min(t1, hi)
    if (t0 >= t1) return null
  }
  return [t0, t1]
}

/**
 * Cuts the fixed shelter bays out of a verge segment (chunk-local x, z; `origin` converts to world).
 * Returns the remaining pieces in local coordinates; slivers under 0.25 m are dropped. This is how
 * emitRoadDividers opens the bays: the chains break there, so every verge emitter stays clear.
 */
export function clipSegmentAroundFixedShelterBays(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  ox = 0,
  oz = 0,
): [number, number, number, number][] {
  const spans: [number, number][] = []
  for (const c of FIXED_SHELTER_CUTOUTS) {
    const hit = cutoutIntervalOnSegment(c, ax + ox, az + oz, bx + ox, bz + oz)
    if (hit) spans.push(hit)
  }
  if (!spans.length) return [[ax, az, bx, bz]]
  spans.sort((p, q) => p[0] - q[0])
  const dx = bx - ax,
    dz = bz - az
  const pieces: [number, number, number, number][] = []
  const push = (t0: number, t1: number) => {
    if ((t1 - t0) * Math.hypot(dx, dz) < 0.25) return
    pieces.push([ax + t0 * dx, az + t0 * dz, ax + t1 * dx, az + t1 * dz])
  }
  let cursor = 0
  for (const [s0, s1] of spans) {
    if (s0 > cursor) push(cursor, s0)
    cursor = Math.max(cursor, s1)
  }
  if (cursor < 1) push(cursor, 1)
  return pieces
}

/** Merged chainage intervals of the fixed shelter bays projected onto a divider chain (local coords + origin). */
export function collectShelterBayCutoutsOnChain(
  chain: {legs: readonly {start: {x: number; z: number}; end: {x: number; z: number}; length: number}[]},
  origin: readonly [number, number] = [0, 0],
): {s0: number; s1: number}[] {
  const spans: [number, number][] = []
  let s = 0
  for (const leg of chain.legs) {
    for (const c of FIXED_SHELTER_CUTOUTS) {
      const hit = cutoutIntervalOnSegment(
        c,
        leg.start.x + origin[0],
        leg.start.z + origin[1],
        leg.end.x + origin[0],
        leg.end.z + origin[1],
      )
      if (hit) spans.push([s + hit[0] * leg.length, s + hit[1] * leg.length])
    }
    s += leg.length
  }
  spans.sort((p, q) => p[0] - q[0])
  const out: {s0: number; s1: number}[] = []
  for (const [s0, s1] of spans) {
    const last = out[out.length - 1]
    if (last && s0 <= last.s1 + 1e-6) last.s1 = Math.max(last.s1, s1)
    else out.push({s0, s1})
  }
  return out
}

/**
 * Conservative overlap of an oriented barrier/box (centre x, z; half length along unit t; half width
 * across) with any fixed shelter bay, tested on the bay's own axes. Used by buildRoadBarriers.
 */
export function hitsFixedShelterBay(
  x: number,
  z: number,
  halfLen: number,
  tx: number,
  tz: number,
  halfWidth = 0,
): boolean {
  for (const c of FIXED_SHELTER_CUTOUTS) {
    const dx = x - c.x,
      dz = z - c.z
    const a = Math.abs(dx * c.tx + dz * c.tz),
      b = Math.abs(dx * c.nx + dz * c.nz)
    const da = Math.abs(tx * c.tx + tz * c.tz),
      db = Math.abs(tx * c.nx + tz * c.nz)
    if (a <= c.halfAlong + halfLen * da && b <= c.halfOut + halfLen * db + halfWidth) return true
  }
  return false
}
