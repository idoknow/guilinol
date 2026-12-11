/**
 * 飞艇冲浪拾珠的纯逻辑（无 three；单测 haul.test.mjs / v3-haul.test.mjs）。
 *
 * 坐标：航程弧长 s（米，从白槽落水点 K9 起）+ 横偏 lat（米，向右为正）。航线采样 Route 由 route.ts 按真实水道算好交来。
 * - 偏航：A / D 推船横移，有惯性、有上限（每个采样点按水域与木栏给左右上限），松手阻尼回中。
 * - 拾珠：船身扫过（|珠 − 船| ≤ SWEEP）记玩家；船身外一臂宽的船边带，同船 NPC 在珠子经过自己那排时按各自命中率捞一次，
 *   玩家按 F 捞自己那侧、自己那排附近的。全船 = 玩家 + NPC。
 * - 达标：全船 ≥ targetOf(n) 就在终点前开水门；成就 = 达标且自己 ≥ mineGoalOf(n)。
 *
 * V3 动作冲浪（全部可选、不传新参数时与 V2 逐位一致）：
 * - 珍珠三阶稀有度（normal / gold / relic）按序号定，计分与涡轮补气不同。
 * - 4 座涡流加速环 layoutRings（createHaul 传 rings 启用，默认无环）：船心过环且横向在半径内 → +300 × 倍率、连击 +1、涡轮 +38。
 * - 火山顶完美起航蓄力窗 DROP_WINDOW：窗内首次 grab() 按标尺锁定 perfect / good 起航（一次性）。
 * - 涡轮气槽 boost 0..100：W（ay > 0.35）点燃 boosting，每秒耗 34；激活时 ax ×1.3、扫珠 +0.22 m、得分 ×1.5。
 * - 连击 combo（3.8 s 保持）→ 倍率 min(5, 1 + ⌊combo/2⌋)；6 连击点燃 FEVER 5.2 s（得分 ×2、磁吸 +0.18 m），一波连击只燃一次。
 * - F 险捞：捞到记 clutch-grab 暴击 +200 × 倍率、补气 +16；空挥 wave-miss。秘宝：magnet 扫珠 +0.36 m、double 得分 ×2、turbo 满气出发。
 * - 事件队列 takeEvents()：splashdown / arch-open / ring-pass / perfect-drop / good-drop / turbo-start / fever-start / clutch-grab / wave-miss。
 */

export interface Route {
  /** 航程弧长（米，单调增）。 */
  readonly s: readonly number[]
  /** 各采样点的水道周期相位（秒，与 surfPose 的 phase 同口径，单调增）。 */
  readonly u: readonly number[]
  /** 船心向左 / 向右可偏的上限（米，≥ 0）。 */
  readonly capL: readonly number[]
  readonly capR: readonly number[]
  /** 珍珠心向左 / 向右可放的上限（米，≥ 0）。 */
  readonly edgeL: readonly number[]
  readonly edgeR: readonly number[]
  /** 航线中心（世界，园区 root 局部）与右向单位向量（xz）。 */
  readonly x: readonly number[]
  readonly y: readonly number[]
  readonly z: readonly number[]
  readonly rx: readonly number[]
  readonly rz: readonly number[]
  /** 水门所在弧长。 */
  readonly arch: number
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/** 二分：s 落在 [s[i], s[i+1]) 的 i 与插值权。 */
function locate(route: Route, s: number): [number, number] {
  const a = route.s
  const n = a.length
  if (s <= a[0]) return [0, 0]
  if (s >= a[n - 1]) return [n - 2, 1]
  let lo = 0
  let hi = n - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (a[mid] <= s) lo = mid
    else hi = mid
  }
  return [lo, (s - a[lo]) / Math.max(1e-9, a[hi] - a[lo])]
}

/** 按弧长插值某一列采样。 */
export function sample(route: Route, arr: readonly number[], s: number): number {
  const [i, w] = locate(route, s)
  return arr[i] + (arr[i + 1] - arr[i]) * w
}

/** 周期相位 → 弧长；不在航线上（还在码头 / 白槽里）返回 NaN，过了终点夹在末端。 */
export function sOfPhase(route: Route, u: number): number {
  const a = route.u
  const n = a.length
  if (!(u >= a[0])) return NaN
  if (u >= a[n - 1]) return route.s[n - 1]
  let lo = 0
  let hi = n - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (a[mid] <= u) lo = mid
    else hi = mid
  }
  const w = (u - a[lo]) / Math.max(1e-9, a[hi] - a[lo])
  return route.s[lo] + (route.s[hi] - route.s[lo]) * w
}

/** 珠 (s, lat) 的世界坐标（水面高另给）。 */
export function worldOf(route: Route, s: number, lat: number): [number, number] {
  return [sample(route, route.x, s) + sample(route, route.rx, s) * lat, sample(route, route.z, s) + sample(route, route.rz, s) * lat]
}

// ── 偏航 ────────────────────────────────────────────────────────────────

/** 手感：按住推 accel、拖 drag，横速上限 maxV；松手弹簧 spring + 阻尼 damp（近临界，约 2.5 s 回中）；侧倾 = 横速 × lean。 */
export const HELM = { accel: 7.5, drag: 1.2, maxV: 2.2, spring: 1.8, damp: 2.6, lean: 0.035, leanMax: 0.07 } as const

export interface Helm {
  lat: number
  v: number
}

/** 推进横偏（原地改 h）：ax ∈ [-1, 1] 右正；超出 [-capL, capR] 贴边并去掉朝外的速度。 */
export function stepHelm(h: Helm, ax: number, dt: number, capL: number, capR: number): Helm {
  let left = Math.max(0, dt)
  const push = Math.abs(ax) > 0.05
  while (left > 1e-6) {
    const d = Math.min(left, 1 / 60)
    left -= d
    const a = push ? clamp(ax, -1, 1) * HELM.accel - HELM.drag * h.v : -HELM.spring * h.lat - HELM.damp * h.v
    h.v = clamp(h.v + a * d, -HELM.maxV, HELM.maxV)
    h.lat += h.v * d
    if (h.lat > capR) {
      h.lat = capR
      if (h.v > 0) h.v = 0
    }
    if (h.lat < -capL) {
      h.lat = -capL
      if (h.v < 0) h.v = 0
    }
  }
  return h
}

/** 侧倾（弧度，绕船纵轴；向右横移时为正）。 */
export const leanOf = (h: Helm): number => clamp(h.v * HELM.lean, -HELM.leanMax, HELM.leanMax)

// ── 珍珠布局 ────────────────────────────────────────────────────────────

export const PEARL_R = 0.14
/** 固定种子：玩家与同船 NPC、每一班都是同一套布局。 */
export const SEED = 356355
/** 一串 per 颗、串内间距 pitch、串间留 gap；首串离可偏航起点 lead，末串离水门 tail。 */
export const LAYOUT = { per: 3, pitch: 1.4, gap: 2.2, lead: 2.5, tail: 3 } as const
/** 窄水道（珠子可放 ≤ 此值）里只摆贴栏的两侧道，中道留给第一串。 */
const NARROW = 1.3
const LANES = [-1, -0.5, 0.5, 1] as const

export interface Pearl {
  readonly s: number
  readonly lat: number
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** 两数散列到 [0, 1)（NPC 命中骰子、命中率）。 */
export function hash01(a: number, b: number): number {
  let h = (Math.imul((a ^ 0x9e3779b9) >>> 0, 0x85ebca6b) ^ Math.imul((b + 0x632be5ab) >>> 0, 0xc2b2ae35)) >>> 0
  h ^= h >>> 15
  h = Math.imul(h, 0x2c1b3c6d) >>> 0
  h ^= h >>> 12
  h = Math.imul(h, 0x297a2d39) >>> 0
  h ^= h >>> 15
  return (h >>> 0) / 4294967296
}

/** 可偏航的弧长段 [首个上限 > 0.05 处, 末个]。 */
export function steerSpan(route: Route): [number, number] {
  let a = NaN
  let b = NaN
  for (let i = 0; i < route.s.length; i++) {
    if (Math.max(route.capL[i], route.capR[i]) > 0.05) {
      if (Number.isNaN(a)) a = route.s[i]
      b = route.s[i]
    }
  }
  return [a, b]
}

/** 沿航线摆珠：一串三颗同道，首串走中道（白给，教会怎么拾），之后随机换道、不连着两串同道。 */
export function layoutPearls(route: Route, seed = SEED): Pearl[] {
  const [a] = steerSpan(route)
  const out: Pearl[] = []
  if (Number.isNaN(a)) return out
  const end = route.arch - LAYOUT.tail
  const rng = mulberry32(seed)
  let prev = 0
  let first = true
  for (let s = a + LAYOUT.lead; s + (LAYOUT.per - 1) * LAYOUT.pitch <= end; s += (LAYOUT.per - 1) * LAYOUT.pitch + LAYOUT.gap) {
    let f = 0
    if (!first) {
      const opts = LANES.filter(l => l !== prev)
      f = opts[Math.floor(rng() * opts.length) % opts.length]
    }
    for (let k = 0; k < LAYOUT.per; k++) {
      const sp = s + k * LAYOUT.pitch
      // 珠子不放到满舵也扫不到的地方
      const eL = Math.min(sample(route, route.edgeL, sp), sample(route, route.capL, sp) + HULL_HW)
      const eR = Math.min(sample(route, route.edgeR, sp), sample(route, route.capR, sp) + HULL_HW)
      let ff = f
      if (ff !== 0 && (ff < 0 ? eL : eR) <= NARROW) ff = Math.sign(ff)
      out.push({ s: sp, lat: ff >= 0 ? ff * eR : ff * eL })
    }
    prev = f
    first = false
  }
  return out
}

// ── V3：珍珠稀有度 ──────────────────────────────────────────────────────

export type PearlRarity = 'normal' | 'gold' | 'relic'

/** 第 8 / 14 颗（不足 15 颗时最后一颗）为遗珠；每串第 3 颗为金珠；其余普通。 */
export function pearlRarity(index: number, total = 18): PearlRarity {
  if (index === 8 || index === 14 || (total < 15 && index === total - 1)) return 'relic'
  return index % 3 === 2 ? 'gold' : 'normal'
}

export function pearlBaseScore(rarity: PearlRarity): number {
  return rarity === 'relic' ? 500 : rarity === 'gold' ? 250 : 100
}

/** 拾珠补涡轮气：普通 +14、金 +24、遗珠 +50。 */
const RARITY_BOOST: Readonly<Record<PearlRarity, number>> = { normal: 14, gold: 24, relic: 50 }

// ── V3：涡流加速环 ──────────────────────────────────────────────────────

export interface RingGate {
  readonly id: number
  readonly s: number
  readonly lat: number
  readonly radius: number
}

export const RING_N = 4
export const RING_R = 1.28

/** 可偏航起点 +4 m 到水门 −5 m 均匀 4 座（跨击水池与导流槽）；按种子确定性交替左右，窄水道贴中道 ±0.18。 */
export function layoutRings(route: Route, seed = SEED): RingGate[] {
  const [a] = steerSpan(route)
  if (Number.isNaN(a)) return []
  const lo = a + 4
  const hi = route.arch - 5
  if (!(hi > lo)) return []
  const start = hash01(seed, 0x51) < 0.5 ? -1 : 1
  const out: RingGate[] = []
  for (let i = 0; i < RING_N; i++) {
    const s = lo + ((hi - lo) * (i + 0.5)) / RING_N
    const capL = sample(route, route.capL, s)
    const capR = sample(route, route.capR, s)
    const side = start * (i % 2 === 0 ? 1 : -1)
    const k = 0.35 + 0.3 * hash01(seed, i)
    let lat = side < 0 ? -k * capL : k * capR
    if (Math.max(capL, capR) < 0.6) lat = side * Math.min(0.18, capL, capR)
    out.push({ id: i, s, lat, radius: RING_R })
  }
  return out
}

// ── V3：完美起航蓄力窗 ──────────────────────────────────────────────────

export const DROP_WINDOW = { u0: 25.2, u1: 28.0, sweet0: 0.38, sweet1: 0.62 } as const
const DROP_PERIOD = 1.15

/** 窗内三角波标尺 0..1（约 1.15 s 一个来回），窗外 null。 */
export function dropNeedle(u: number): number | null {
  if (!(u >= DROP_WINDOW.u0 && u <= DROP_WINDOW.u1)) return null
  const t = ((u - DROP_WINDOW.u0) / DROP_PERIOD) % 1
  return t < 0.5 ? t * 2 : 2 - t * 2
}

// ── V3：连击 / FEVER / 涡轮 ─────────────────────────────────────────────

export const COMBO_HOLD_S = 3.8
export const FEVER_COMBO = 6
export const FEVER_DUR_S = 5.2
/** 涡轮：点燃门槛 / 每秒耗气 / 激活时 ax 倍率、扫珠容差、得分倍率。 */
const BOOST_IGNITE = 12
const BOOST_DRAIN = 34
const TURBO_AX = 1.3
const TURBO_SWEEP = 0.22
const TURBO_SCORE = 1.5
const MAGNET_SWEEP = 0.36
const FEVER_SWEEP = 0.18
const WAVE_PULSE_S = 0.42

export type HaulEvent =
  | { readonly type: 'ring-pass'; readonly id: number; readonly combo: number; readonly points: number }
  | { readonly type: 'perfect-drop'; readonly points: number }
  | { readonly type: 'good-drop'; readonly points: number }
  | { readonly type: 'turbo-start' }
  | { readonly type: 'fever-start'; readonly combo: number }
  | { readonly type: 'clutch-grab'; readonly i: number; readonly rarity: PearlRarity; readonly combo: number; readonly points: number }
  | { readonly type: 'wave-miss' }
  | { readonly type: 'splashdown' }
  | { readonly type: 'arch-open' }

export interface HaulSummary {
  readonly score: number
  readonly maxCombo: number
  readonly perfectDrop: boolean
  readonly goodDrop: boolean
  readonly ringsPassed: number
  readonly totalRings: number
  readonly clutchGrabs: number
  readonly feverCount: number
  /** 全船一颗不剩。 */
  readonly fullClear: boolean
}

// ── 拾取与计数 ──────────────────────────────────────────────────────────

/** 船体半宽 / 半长（boats.ts drawSurfBoat：2.0 × 5.4）。 */
export const HULL_HW = 1.0
export const HULL_HL = 2.7
/** 船身扫珠：珠心在船舷内侧 0.04 m 以内。 */
export const SWEEP = HULL_HW + 0.04
/** 船边带：船舷外一臂宽。 */
export const ARM = 0.55
/** 玩家 F 捞：自己那排前后各 GRAB_ALONG 米内；冷却 GRAB_CD 秒。 */
export const GRAB_ALONG = 1.0
export const GRAB_CD = 0.4
/** 全船达标比例、成就要求的自己拾取比例（门槛按 18 颗手感定：11 颗开水门，自己 8 颗算满载而归）。 */
export const TARGET_K = 0.6
export const MINE_K = 0.42
/** 离水门多远开始喷（导流槽里船速约 5 m/s，先看见水拱再从底下穿过）、喷多久（秒）。过了水门才够数就不喷。 */
export const ARCH_LEAD = 12
export const ARCH_T = 3.6

export const targetOf = (n: number) => Math.ceil(n * TARGET_K)
export const mineGoalOf = (n: number) => Math.ceil(n * MINE_K)
/** 座位（seat.ts 口径：列 0..3 对应局部 x −0.67…+0.68，局部 +x 是左舷）→ 右偏量、纵向位置、哪一舷（+1 右舷）。 */
export const seatLat = (seat: number) => 0.67 - 0.45 * (((seat % 4) + 4) % 4)
export const seatRow = (seat: number) => 1.4 - 1.05 * Math.floor((((seat % 16) + 16) % 16) / 4)
export const seatSide = (seat: number) => (seatLat(seat) > 0 ? 1 : -1)
/** NPC 命中率 0.35–0.7（按座位与班次散列）。 */
export const crewRate = (seed: number, seat: number) => 0.35 + 0.35 * hash01(seed, seat)

export interface Crew {
  readonly seat: number
  readonly rate: number
}

export interface Pickup {
  readonly i: number
  readonly seat: number
  readonly me: boolean
  readonly T: number
}

export interface HaulResult {
  readonly n: number
  readonly total: number
  readonly mine: number
  readonly crew: number
  readonly target: number
  readonly reached: boolean
  readonly haul: boolean
}

export interface Haul {
  readonly route: Route
  readonly pearls: readonly Pearl[]
  readonly slot: number
  readonly crew: readonly Crew[]
  readonly helm: Helm
  /** 拾取先后（视图按它点灯、弹珠）。 */
  readonly log: readonly Pickup[]
  /** 珠子归谁：-1 还漂着，否则座号。 */
  readonly owner: readonly number[]
  readonly target: number
  readonly mineGoal: number
  /** 累计秒数。 */
  readonly T: number
  /** 船心弧长；不在航线上为 NaN。 */
  readonly s: number
  readonly on: boolean
  /** 最新相位（step 的 u）。 */
  readonly u: number
  readonly rings: readonly RingGate[]
  readonly ringPassed: readonly boolean[]
  readonly score: number
  readonly combo: number
  readonly maxCombo: number
  readonly comboTimer: number
  /** 涡轮气槽 0..100。 */
  readonly boost: number
  readonly boosting: boolean
  /** >0 表示 FEVER 星潮狂热激活中。 */
  readonly feverT: number
  /** 翡翠浪弧脉冲 0..1（grab 置 1，0.42 s 衰减到 0）。 */
  readonly wavePulse: number
  /** 起航窗标尺 0..1，窗外 null。 */
  readonly dropPhase: number | null
  readonly perfectDrop: boolean
  readonly goodDrop: boolean
  step(dt: number, u: number, ax: number, ay?: number): void
  /** 玩家 F：捞到返回 true（冷却中 / 够不着返回 false）；起航窗内首次按锁定起航结果。 */
  grab(): boolean
  total(): number
  mine(): number
  reached(): boolean
  /** 水门喷水进度 [0, 1)；没在喷返回 null。 */
  spray(): number | null
  /** 取出并清空本帧事件队列。 */
  takeEvents(): HaulEvent[]
  summary(): HaulSummary
  result(): HaulResult
}

export function createHaul(o: {
  route: Route
  slot: number
  crew?: readonly Crew[]
  pearls?: readonly Pearl[]
  seed?: number
  charms?: readonly ('magnet' | 'double' | 'turbo')[]
  craftScoreMult?: number
  rings?: readonly RingGate[]
}): Haul {
  const route = o.route
  const pearls = o.pearls ?? layoutPearls(route, o.seed ?? SEED)
  const slot = o.slot
  const crew = (o.crew ?? []).filter(c => c.seat !== slot)
  const dice = (o.seed ?? SEED) ^ 0x1f2e3d
  const owner = new Array<number>(pearls.length).fill(-1)
  const log: Pickup[] = []
  const helm: Helm = { lat: 0, v: 0 }
  const target = targetOf(pearls.length)
  const mineGoal = mineGoalOf(pearls.length)
  let T = 0
  let s = NaN
  let cd = 0
  let sprayT = -1
  let got = 0
  let mineN = 0

  // V3 动作冲浪状态
  const charms = o.charms ?? []
  const magnet = charms.includes('magnet')
  const double = charms.includes('double')
  const craftMult = o.craftScoreMult ?? 1
  // 加速环默认关闭：不传 rings 时与 V2 逐位一致（环的连击会点燃 FEVER 磁吸，改变拾珠判定）；V3 调用方传 layoutRings(route)
  const rings = o.rings ?? []
  const ringPassed = new Array<boolean>(rings.length).fill(false)
  const events: HaulEvent[] = []
  let score = 0
  let combo = 0
  let maxCombo = 0
  let comboTimer = 0
  let boost = charms.includes('turbo') ? 100 : 25
  let boosting = false
  let feverT = 0
  let feverCount = 0
  let feverReady = true
  let wavePulse = 0
  let clutchGrabs = 0
  let lastU = NaN
  let dropLocked = false
  let perfectDrop = false
  let goodDrop = false
  let archOpened = false

  const take = (i: number, seat: number) => {
    owner[i] = seat
    got++
    if (seat === slot) mineN++
    log.push({ i, seat, me: seat === slot, T })
  }

  const scoreMult = () =>
    Math.min(5, 1 + Math.floor(combo / 2)) * craftMult * (double ? 2 : 1) * (boosting ? TURBO_SCORE : 1) * (feverT > 0 ? 2 : 1)

  /** 玩家拾珠 / 穿环：连击 +1、保持窗重置；6 连击点燃 FEVER（一波连击只燃一次，连击断了才重新待命）。 */
  const bumpCombo = () => {
    combo++
    maxCombo = Math.max(maxCombo, combo)
    comboTimer = COMBO_HOLD_S
    if (combo >= FEVER_COMBO && feverReady && feverT <= 0) {
      feverT = FEVER_DUR_S
      feverCount++
      feverReady = false
      events.push({ type: 'fever-start', combo })
    }
  }

  const addBoost = (v: number) => {
    boost = clamp(boost + v, 0, 100)
  }

  /** 玩家拾珠：稀有度基础分 × 倍率，按稀有度补气。 */
  const takeMine = (i: number) => {
    take(i, slot)
    const rarity = pearlRarity(i, pearls.length)
    bumpCombo()
    score += pearlBaseScore(rarity) * scoreMult()
    addBoost(RARITY_BOOST[rarity])
  }

  const h: Haul = {
    route,
    pearls,
    slot,
    crew,
    helm,
    log,
    owner,
    target,
    mineGoal,
    get T() {
      return T
    },
    get s() {
      return s
    },
    get on() {
      return Number.isFinite(s)
    },
    get u() {
      return lastU
    },
    rings,
    ringPassed,
    get score() {
      return score
    },
    get combo() {
      return combo
    },
    get maxCombo() {
      return maxCombo
    },
    get comboTimer() {
      return comboTimer
    },
    get boost() {
      return boost
    },
    get boosting() {
      return boosting
    },
    get feverT() {
      return feverT
    },
    get wavePulse() {
      return wavePulse
    },
    get dropPhase() {
      return dropNeedle(lastU)
    },
    get perfectDrop() {
      return perfectDrop
    },
    get goodDrop() {
      return goodDrop
    },
    step(dt, u, ax, ay = 0) {
      T += dt
      cd = Math.max(0, cd - dt)
      lastU = u
      if (comboTimer > 0) {
        comboTimer = Math.max(0, comboTimer - dt)
        if (comboTimer === 0) {
          combo = 0
          feverReady = true
        }
      }
      feverT = Math.max(0, feverT - dt)
      wavePulse = Math.max(0, wavePulse - dt / WAVE_PULSE_S)
      const prev = s
      const sb = sOfPhase(route, u)
      const on = Number.isFinite(sb)
      if (on && !Number.isFinite(prev)) events.push({ type: 'splashdown' })
      // 涡轮：W（ay > 0.35）且气够（点燃 ≥12，点燃后烧到 0 才熄）
      const want = on && ay > 0.35 && (boosting ? boost > 0 : boost >= BOOST_IGNITE)
      if (want && !boosting) events.push({ type: 'turbo-start' })
      boosting = want
      if (boosting) boost = Math.max(0, boost - BOOST_DRAIN * dt)
      const capL = on ? sample(route, route.capL, sb) : 0
      const capR = on ? sample(route, route.capR, sb) : 0
      stepHelm(helm, on ? ax * (boosting ? TURBO_AX : 1) : 0, dt, capL, capR)
      s = sb
      if (!on) return
      const activeSteer = Math.abs(helm.lat) > 0.05 || Math.abs(helm.v) > 0.08
      const sweep = SWEEP + (boosting ? TURBO_SWEEP : 0) + (magnet ? MAGNET_SWEEP : 0) + (feverT > 0 && activeSteer ? FEVER_SWEEP : 0)
      // 船身扫：珠子进了船长、横向在船舷内
      for (let i = 0; i < pearls.length; i++) {
        if (owner[i] >= 0) continue
        const p = pearls[i]
        if (Math.abs(p.s - sb) <= HULL_HL + PEARL_R && Math.abs(p.lat - helm.lat) <= sweep) takeMine(i)
      }
      // NPC：珠子越过自己那排的一瞬，在自己那舷的船边带里就按命中率捞一次
      if (Number.isFinite(prev) && sb > prev) {
        for (const c of crew) {
          const row = seatRow(c.seat)
          const side = seatSide(c.seat)
          for (let i = 0; i < pearls.length; i++) {
            if (owner[i] >= 0) continue
            const p = pearls[i]
            if (!(p.s > prev + row && p.s <= sb + row)) continue
            const rel = (p.lat - helm.lat) * side
            if (rel > SWEEP && rel <= SWEEP + ARM && hash01(dice + c.seat * 977, i) < c.rate) take(i, c.seat)
          }
        }
      }
      // 加速环：船心过环（或首次进入环带）且横向在半径内
      for (let k = 0; k < rings.length; k++) {
        if (ringPassed[k]) continue
        const ring = rings[k]
        const crossed = Number.isFinite(prev) && prev < ring.s && sb >= ring.s
        const entered = Math.abs(sb - ring.s) <= 1.2 && (!Number.isFinite(prev) || Math.abs(prev - ring.s) > 1.2)
        if ((crossed || entered) && Math.abs(helm.lat - ring.lat) <= ring.radius) {
          ringPassed[k] = true
          bumpCombo()
          const points = 300 * scoreMult()
          score += points
          addBoost(38)
          events.push({ type: 'ring-pass', id: ring.id, combo, points })
        }
      }
      if (sprayT < 0 && got >= target && sb >= route.arch - ARCH_LEAD && sb <= route.arch) {
        sprayT = T
        if (!archOpened) {
          archOpened = true
          events.push({ type: 'arch-open' })
        }
      }
    },
    grab() {
      // 起航蓄力窗：窗内首次按锁定结果，不可重复触发
      const needle = dropNeedle(lastU)
      if (needle !== null && !dropLocked) {
        dropLocked = true
        if (needle >= DROP_WINDOW.sweet0 && needle <= DROP_WINDOW.sweet1) {
          perfectDrop = true
          score += 600
          combo = 2
          boost = 100
          events.push({ type: 'perfect-drop', points: 600 })
        } else {
          goodDrop = true
          score += 250
          combo = 1
          boost = 55
          events.push({ type: 'good-drop', points: 250 })
        }
        maxCombo = Math.max(maxCombo, combo)
        comboTimer = COMBO_HOLD_S
        return true
      }
      if (!Number.isFinite(s) || cd > 0) return false
      cd = GRAB_CD
      wavePulse = 1
      const row = s + seatRow(slot)
      const side = seatSide(slot)
      let best = -1
      let bestD = Infinity
      for (let i = 0; i < pearls.length; i++) {
        if (owner[i] >= 0) continue
        const p = pearls[i]
        const d = Math.abs(p.s - row)
        const rel = (p.lat - helm.lat) * side
        if (d <= GRAB_ALONG && rel > SWEEP - 1e-9 && rel <= SWEEP + ARM + 0.15 && d < bestD) {
          best = i
          bestD = d
        }
      }
      if (best < 0) {
        events.push({ type: 'wave-miss' })
        return false
      }
      takeMine(best)
      clutchGrabs++
      const points = 200 * scoreMult()
      score += points
      addBoost(16)
      events.push({ type: 'clutch-grab', i: best, rarity: pearlRarity(best, pearls.length), combo, points })
      return true
    },
    total: () => got,
    mine: () => mineN,
    reached: () => got >= target,
    spray() {
      if (sprayT < 0) return null
      const k = (T - sprayT) / ARCH_T
      return k < 1 ? k : null
    },
    takeEvents() {
      const out = events.slice()
      events.length = 0
      return out
    },
    summary(): HaulSummary {
      return {
        score,
        maxCombo,
        perfectDrop,
        goodDrop,
        ringsPassed: ringPassed.filter(Boolean).length,
        totalRings: rings.length,
        clutchGrabs,
        feverCount,
        fullClear: pearls.length > 0 && got >= pearls.length,
      }
    },
    result() {
      const reached = got >= target
      return { n: pearls.length, total: got, mine: mineN, crew: got - mineN, target, reached, haul: reached && mineN >= mineGoal }
    },
  }
  return h
}
