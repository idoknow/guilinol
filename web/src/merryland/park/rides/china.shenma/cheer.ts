/**
 * 神马影院 `china.shenma` V2 喝彩：纯逻辑（无 three，node 可测；shenma.test.mjs 守着）。
 *
 * - 节拍：演出段（框架 ride 段 rideT 秒，40 s）里落座后到散场前排 CHEER_N 个喝彩点，前疏后密，种子固定；玩家与 NPC 同一套时间表。
 * - 预告：银幕下沿一排灯在上一个判定窗关上后开始逐盏亮，最后一盏亮的那一刻就是喝彩点。
 * - 判定：喝彩点前 WIN_EARLY / 后 WIN_LATE 内按 F 算合拍；窗外按不算、不扣分，只锁 MASH_LOCK_S（锁内再按续锁，连按刷不中）。
 * - 全场：每个喝彩点窗关时结算 NPC（同场每个有 NPC 的座位一份），各自底子命中率 + 被玩家带动（玩家喊得准，邻座跟得准）。
 * - 结尾：全场合拍率分四档，决定结尾神马彩蛋大小；自己 ≥ 80% 且全场 ≥ 70% 记成就「最佳观众」。
 */

export const CHEER_SEED = 0x5e1a
export const CHEER_N = 12
/** 第一个 / 最后一个喝彩点（ride 段 rideT 秒）：最慢一座 ~9.5 s 坐好，最早一座 ~32 s 起身散场。 */
export const CHEER_T0 = 11.2
export const CHEER_T1 = 29.6
export const WIN_EARLY = 0.26
export const WIN_LATE = 0.32
export const MASH_LOCK_S = 0.35
/** 预告灯最长走多久（稀的地方走满，密的地方从上一窗关到点）。 */
export const LEAD_MAX_S = 1.5
/** NPC 观众上限（48 座减玩家）。 */
export const NPC_MAX = 47
/** 结尾彩蛋：最后一个窗关后多久开始。 */
export const FINALE_GAP_S = 0.5
/** 成就门槛。 */
export const AWARD_SELF = 0.8
export const AWARD_HOUSE = 0.7
export const ACH_ID = 'merryland.shenma.cheer'

function mulberry(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** 三个整数 → [0, 1) 稳定散列（NPC × 喝彩点）。 */
export function hash01(seed: number, a: number, b: number): number {
  let h = (seed ^ Math.imul(a + 1, 0x9e3779b1) ^ Math.imul(b + 7, 0x85ebca77)) >>> 0
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d) >>> 0
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b) >>> 0
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

/** 喝彩点（rideT 秒，升序）：间隔从 2.3 s 收到 1.1 s（±12% 抖），首尾钉在 T0 / T1，取 0.05 s 整。 */
export function cheerBeats(seed = CHEER_SEED, n = CHEER_N, t0 = CHEER_T0, t1 = CHEER_T1): number[] {
  if (n <= 1) return [t0]
  const r = mulberry(seed)
  const gaps: number[] = []
  for (let i = 0; i < n - 1; i++) gaps.push((2.3 + (1.1 - 2.3) * (i / Math.max(1, n - 2))) * (0.88 + 0.24 * r()))
  const k = (t1 - t0) / gaps.reduce((s, g) => s + g, 0)
  const out = [t0]
  for (const g of gaps) out.push(out[out.length - 1] + g * k)
  return out.map(t => Math.round(t * 20) / 20)
}

/** 第 i 个喝彩点的预告时长：上一窗关上到点，最长 LEAD_MAX_S。 */
export function leadOf(beats: readonly number[], i: number): number {
  const prev = i > 0 ? beats[i - 1] + WIN_LATE : -Infinity
  return Math.max(0.3, Math.min(LEAD_MAX_S, beats[i] - prev))
}

export interface LampPhase {
  /** 正在预告 / 判定的喝彩点（-1 = 都过了）。 */
  readonly i: number
  /** 亮了几盏（0..lamps）。 */
  readonly lit: number
  /** 判定窗开着。 */
  readonly open: boolean
}

/** rideT = t 时预告灯的状态（lamps 盏）。 */
export function lampPhase(beats: readonly number[], t: number, lamps: number): LampPhase {
  for (let i = 0; i < beats.length; i++) {
    if (t > beats[i] + WIN_LATE) continue
    const lead = leadOf(beats, i)
    const u = (t - (beats[i] - lead)) / lead
    const lit = u <= 0 ? 0 : u >= 1 ? lamps : Math.min(lamps, Math.floor(u * lamps) + 1)
    return { i, lit, open: t >= beats[i] - WIN_EARLY }
  }
  return { i: -1, lit: 0, open: false }
}

/** NPC j 的底子命中率（0.45–0.80）。 */
export function npcBase(j: number, seed = CHEER_SEED): number {
  return 0.45 + 0.35 * hash01(seed, j, 997)
}

/** NPC j 在第 i 个喝彩点合没合拍：底子 + 带动（玩家到此为止的准头 pr，0.5 不带不拖）。 */
export function npcHit(j: number, i: number, pr: number, seed = CHEER_SEED): boolean {
  const p = Math.min(0.97, Math.max(0.15, npcBase(j, seed) + 0.45 * (pr - 0.5)))
  return hash01(seed, j, i) < p
}

/** 结尾彩蛋档位：0 无 / 1 神马跃出绕一圈 / 2 放大 + 化浮云 / 3 再大 + 全排灯跑马。 */
export function finaleTier(house: number): 0 | 1 | 2 | 3 {
  return house >= 0.8 ? 3 : house >= 0.65 ? 2 : house >= 0.45 ? 1 : 0
}

/** 最佳观众：自己命中率与全场合拍率都过线。 */
export function cheerAward(hits: number, n: number, house: number): boolean {
  return n > 0 && hits / n >= AWARD_SELF - 1e-9 && house >= AWARD_HOUSE - 1e-9
}

/** 结尾神马放大倍数 / 浮云倍数 / 飞行秒数（按档）。 */
export const FINALE = [
  { horse: 0, cloud: 0, flyS: 0 },
  { horse: 1.0, cloud: 0, flyS: 3.6 },
  { horse: 1.35, cloud: 1.7, flyS: 1.6 },
  { horse: 1.7, cloud: 2.4, flyS: 1.8 },
] as const
/** 2 / 3 档飞到哪儿化云（flyAt 进度）：出银幕往观众前上方 ~3 m，坐着就看得见（0.5 是后排头顶，看不到）。 */
export const FINALE_APEX = 0.2
/** 化浮云后飘多久（含收）。 */
export const FINALE_CLOUD_S = 3.2

/**
 * 结尾第 tau 秒：fly = 片中飞行进度（喂 layout.flyAt；1 档绕满一圈回银幕，2 / 3 档飞到 FINALE_APEX 停住化云），
 * poofT = 化云后的秒数（喂 layout.poof；null = 还没化），done = 演完。
 */
export function finaleAt(tier: number, tau: number): { fly: number | null; poofT: number | null; done: boolean } {
  const f = FINALE[tier] ?? FINALE[0]
  if (!(tau >= 0) || f.horse === 0) return { fly: null, poofT: null, done: true }
  if (tier === 1) return tau <= f.flyS ? { fly: tau / f.flyS, poofT: null, done: false } : { fly: null, poofT: null, done: true }
  if (tau <= f.flyS) return { fly: (tau / f.flyS) * FINALE_APEX, poofT: null, done: false }
  const p = tau - f.flyS
  return p <= FINALE_CLOUD_S ? { fly: FINALE_APEX, poofT: p, done: false } : { fly: null, poofT: null, done: true }
}

/** 化云后浮云收起（0..1）：飘到最后 0.8 s 收成一点。 */
export function cloudFade(p: number): number {
  const u = Math.min(1, Math.max(0, (FINALE_CLOUD_S - p) / 0.8))
  return u * u * (3 - 2 * u)
}

/** 七段数码管（a b c d e f g）。 */
const SEG7 = [0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07, 0x7f, 0x6f] as const
/** 一个数字的七段亮灭；d < 0 = 只亮中横（「-」）；d = null = 全灭。 */
export function seg7(d: number | null): boolean[] {
  const m = d === null ? 0 : d < 0 ? 0x40 : SEG7[Math.max(0, Math.min(9, Math.floor(d)))]
  return Array.from({ length: 7 }, (_, k) => (m & (1 << k)) !== 0)
}

/** 评分匾三位：[百位只有 1 / 灭, 十位, 个位]；rate = null（还没结算过）显示「--」。 */
export function plaqueDigits(rate: number | null): [boolean, number | null, number] {
  if (rate === null) return [false, -1, -1]
  const p = Math.max(0, Math.min(100, Math.round(rate * 100)))
  if (p === 100) return [true, 0, 0]
  return [false, p >= 10 ? Math.floor(p / 10) : null, p % 10]
}

export type PressResult = 'hit' | 'again' | 'off' | 'locked'

/**
 * 一场喝彩（一个班次的演出段）：玩家按 F → press；每帧 advance 结算窗关的喝彩点。时间一律 rideT 秒。
 */
export class CheerRound {
  readonly beats: readonly number[]
  readonly seed: number
  /** 玩家每个喝彩点的结果。 */
  readonly mine: boolean[]
  /** 每个喝彩点全场命中占比（含玩家），窗关后才有。 */
  readonly wave: (number | null)[]
  closed = 0
  hits = 0
  crowdHits = 0
  crowdN = 0
  lastHitAt = -Infinity
  private lockUntil = -Infinity

  constructor(seed = CHEER_SEED, beats: readonly number[] = cheerBeats(seed)) {
    this.seed = seed
    this.beats = beats
    this.mine = beats.map(() => false)
    this.wave = beats.map(() => null)
  }

  get n(): number {
    return this.beats.length
  }

  /** 全场合拍率（含玩家）；还没结算过 = null。 */
  get house(): number | null {
    const den = this.closed + this.crowdN
    return this.closed > 0 && den > 0 ? (this.hits + this.crowdHits) / den : null
  }

  get done(): boolean {
    return this.closed >= this.beats.length
  }

  /** 玩家按 F。 */
  press(t: number): PressResult {
    if (t < this.lockUntil) {
      // 锁内再按续锁：一直连按就一直锁着
      this.lockUntil = t + MASH_LOCK_S
      return 'locked'
    }
    for (let i = this.closed; i < this.beats.length; i++) {
      const b = this.beats[i]
      if (t < b - WIN_EARLY) break
      if (t <= b + WIN_LATE) {
        if (this.mine[i]) return 'again'
        this.mine[i] = true
        this.hits++
        this.lastHitAt = t
        return 'hit'
      }
    }
    this.lockUntil = t + MASH_LOCK_S
    return 'off'
  }

  /** 推进到 t：窗关的喝彩点结算 NPC（npc = 此刻同场 NPC 数），返回新结算的下标。 */
  advance(t: number, npc: number): number[] {
    const out: number[] = []
    const m = Math.max(0, Math.min(NPC_MAX, Math.floor(npc)))
    while (this.closed < this.beats.length && t > this.beats[this.closed] + WIN_LATE) {
      const i = this.closed
      let mineSoFar = 0
      for (let k = 0; k <= i; k++) if (this.mine[k]) mineSoFar++
      const pr = (mineSoFar + 0.5) / (i + 2)
      let c = 0
      for (let j = 0; j < m; j++) if (npcHit(j, i, pr, this.seed)) c++
      this.crowdHits += c
      this.crowdN += m
      this.wave[i] = (c + (this.mine[i] ? 1 : 0)) / (m + 1)
      this.closed++
      out.push(i)
    }
    return out
  }

  /** 结尾彩蛋开始时刻（rideT）。 */
  get finaleT(): number {
    return this.beats[this.beats.length - 1] + WIN_LATE + FINALE_GAP_S
  }
}
