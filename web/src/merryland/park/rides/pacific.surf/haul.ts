/**
 * 飞艇冲浪 V2 拾珠的纯逻辑（无 three；单测 haul.test.mjs）。
 *
 * 坐标：航程弧长 s（米，从白槽落水点 K9 起）+ 横偏 lat（米，向右为正）。航线采样 Route 由 route.ts 按真实水道算好交来。
 * - 偏航：A / D 推船横移，有惯性、有上限（每个采样点按水域与木栏给左右上限），松手阻尼回中。
 * - 拾珠：船身扫过（|珠 − 船| ≤ SWEEP）记玩家；船身外一臂宽的船边带，同船 NPC 在珠子经过自己那排时按各自命中率捞一次，
 *   玩家按 F 捞自己那侧、自己那排附近的。全船 = 玩家 + NPC。
 * - 达标：全船 ≥ targetOf(n) 就在终点前开水门；成就 = 达标且自己 ≥ mineGoalOf(n)。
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
  step(dt: number, u: number, ax: number): void
  /** 玩家 F：捞到返回 true（冷却中 / 够不着返回 false）。 */
  grab(): boolean
  total(): number
  mine(): number
  reached(): boolean
  /** 水门喷水进度 [0, 1)；没在喷返回 null。 */
  spray(): number | null
  result(): HaulResult
}

export function createHaul(o: { route: Route; slot: number; crew?: readonly Crew[]; pearls?: readonly Pearl[]; seed?: number }): Haul {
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

  const take = (i: number, seat: number) => {
    owner[i] = seat
    got++
    if (seat === slot) mineN++
    log.push({ i, seat, me: seat === slot, T })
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
    step(dt, u, ax) {
      T += dt
      cd = Math.max(0, cd - dt)
      const prev = s
      const sb = sOfPhase(route, u)
      const on = Number.isFinite(sb)
      const capL = on ? sample(route, route.capL, sb) : 0
      const capR = on ? sample(route, route.capR, sb) : 0
      stepHelm(helm, on ? ax : 0, dt, capL, capR)
      s = sb
      if (!on) return
      // 船身扫：珠子进了船长、横向在船舷内
      for (let i = 0; i < pearls.length; i++) {
        if (owner[i] >= 0) continue
        const p = pearls[i]
        if (Math.abs(p.s - sb) <= HULL_HL + PEARL_R && Math.abs(p.lat - helm.lat) <= SWEEP) take(i, slot)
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
      if (sprayT < 0 && got >= target && sb >= route.arch - ARCH_LEAD && sb <= route.arch) sprayT = T
    },
    grab() {
      if (!Number.isFinite(s) || cd > 0) return false
      cd = GRAB_CD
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
      if (best < 0) return false
      take(best, slot)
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
    result() {
      const reached = got >= target
      return { n: pearls.length, total: got, mine: mineN, crew: got - mineN, target, reached, haul: reached && mineN >= mineGoal }
    },
  }
  return h
}
