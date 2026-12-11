/**
 * 金龍寨打油茶的纯逻辑：出单、七步判定、算钱、客流。不引 three、不碰 DOM，单测直接跑（rules.test.mjs）。
 * 一单 = 一桌客人（1–3 位，一人一碗）。流程：点单 → 炒 → 捶 → 煮（加水、守火）→ 滤 → 配 → 端；
 * 锅里多煮的茶留着续碗（「一苦二涩三四碗」，一桌最多续 3 回），开下一锅前剩茶倒掉。
 */

/** 当前步骤的状态一定在：缺了说明状态机写错了，直接报错 */
export function must<T>(v: T | null | undefined): T {
  if (v == null) throw new Error('youcha: step state missing')
  return v
}

export const TOPPINGS = ['mihua', 'peanut', 'scallion', 'cilantro', 'baba'] as const
export type Topping = (typeof TOPPINGS)[number]
/** 撒进碗里的四样；粑粑是另配的一碟 */
export const SPRINKLES = ['mihua', 'peanut', 'scallion', 'cilantro'] as const
export type Sprinkle = (typeof SPRINKLES)[number]
export const TOPPING_NAME: Readonly<Record<Topping, string>> = {
  mihua: '米花',
  peanut: '花生',
  scallion: '葱花',
  cilantro: '香菜',
  baba: '粑粑',
}

export type Strength = 'strong' | 'normal' | 'light'
export const STRENGTH_NAME: Readonly<Record<Strength, string>> = {strong: '浓', normal: '正', light: '淡'}

export interface Order {
  id: number
  /** 几位客人 = 几碗 */
  bowls: number
  strength: Strength
  want: Sprinkle[]
  avoid: Sprinkle | null
  baba: boolean
}

/** 价目（主城钱） */
export const PRICE_BOWL = 8
export const PRICE_REFILL = 4
export const PRICE_BABA = 5
/** 一桌最多续几回 */
export const MAX_REFILLS = 3
/** 锅最多装几碗水 */
export const POT_MAX = 8
/** 每锅多煮出来留着续碗的量（碗） */
export const POT_RESERVE = 2

type Rng = () => number

function pick<T>(rng: Rng, items: readonly T[], weights: readonly number[]): T {
  const total = weights.reduce((a, b) => a + b, 0)
  let r = rng() * total
  for (let i = 0; i < items.length; i++) {
    r -= weights[i]
    if (r < 0) return items[i]
  }
  return items[items.length - 1]
}

export function makeOrder(id: number, rng: Rng): Order {
  const bowls = pick(rng, [1, 2, 3], [0.34, 0.42, 0.24])
  const strength = pick(rng, ['strong', 'normal', 'light'] as const, [0.26, 0.5, 0.24])
  const odds: Record<Sprinkle, number> = {mihua: 0.88, peanut: 0.7, scallion: 0.66, cilantro: 0.38}
  const want = SPRINKLES.filter(s => rng() < odds[s])
  if (!want.length) want.push('mihua')
  const rest = SPRINKLES.filter(s => !want.includes(s))
  // 忌口多半是葱、香菜
  const avoid =
    rest.length && rng() < 0.4
      ? pick(
          rng,
          rest,
          rest.map(s => (s === 'cilantro' || s === 'scallion' ? 3 : 1)),
        )
      : null
  const baba = rng() < 0.42
  return {id, bowls, strength, want, avoid, baba}
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v))

// ── 炒：按住翻炒，香了松手；光按不动、炒过头都会糊 ──

export const ROAST_WINDOW: readonly [number, number] = [0.72, 0.95]
export const ROAST_BURN = 1.06

export interface RoastState {
  /** 火候 0 → 1.06（糊） */
  done: number
  /** 光按着不翻积下来的焦味，到 1 就糊 */
  scorch: number
  over: boolean
  burnt: boolean
}

export function newRoast(): RoastState {
  return {done: 0, scorch: 0, over: false, burnt: false}
}

/** stir：翻炒快慢 0–1（指针绕锅的角速度归一） */
export function stepRoast(s: RoastState, dt: number, holding: boolean, stir: number): void {
  if (s.over) return
  const k = clamp01(stir)
  if (holding) {
    s.done += dt * (0.13 + 0.11 * k)
    s.scorch = k < 0.22 ? s.scorch + dt * 0.55 : Math.max(0, s.scorch - dt * 0.35)
  } else {
    s.done += dt * 0.025
    s.scorch = Math.max(0, s.scorch - dt * 0.2)
  }
  if (s.done >= ROAST_BURN || s.scorch >= 1) {
    s.over = true
    s.burnt = true
  }
}

/** 松手：落在「香」区就收锅，否则接着炒 */
export function releaseRoast(s: RoastState): boolean {
  if (s.over) return true
  if (s.done >= ROAST_WINDOW[0] && s.done <= ROAST_WINDOW[1]) s.over = true
  return s.over
}

export function roastScore(s: RoastState): number {
  if (s.burnt) return 0.15
  const mid = (ROAST_WINDOW[0] + ROAST_WINDOW[1]) / 2
  return clamp01(1 - Math.max(0, Math.abs(s.done - mid) - 0.04) / 0.16 - s.scorch * 0.35)
}

// ── 捶：踩着节拍点锅；红圈是重锤，按住蓄力、对拍松手 ──

export const POUND_INTERVAL = 0.6
export const POUND_LEAD = 1.4
export const POUND_BEATS = 8
/** 第 4、8 拍是重锤 */
export const POUND_HEAVY = [3, 7]
export const POUND_WINDOW = 0.2
/** 按住多久算蓄满 */
export const POUND_CHARGE = 0.22

export type Hit = 'perfect' | 'good' | 'ok' | 'light' | 'miss'

export interface Beat {
  at: number
  heavy: boolean
  hit: Hit | null
  score: number
}

export interface PoundState {
  t: number
  beats: Beat[]
  combo: number
  bestCombo: number
  /** 正在蓄力：按下的时刻 */
  chargeFrom: number | null
  over: boolean
}

export function newPound(): PoundState {
  const beats: Beat[] = []
  for (let i = 0; i < POUND_BEATS; i++)
    beats.push({at: POUND_LEAD + i * POUND_INTERVAL, heavy: POUND_HEAVY.includes(i), hit: null, score: 0})
  return {t: 0, beats, combo: 0, bestCombo: 0, chargeFrom: null, over: false}
}

function nextPending(s: PoundState): Beat | undefined {
  return s.beats.find(b => b.hit === null)
}

/** 推进时间；过了判定窗没打的拍记 miss。返回这一步里新判的 miss 数。 */
export function stepPound(s: PoundState, dt: number): number {
  if (s.over) return 0
  s.t += dt
  let missed = 0
  for (const b of s.beats) {
    if (b.hit === null && s.t > b.at + POUND_WINDOW) {
      b.hit = 'miss'
      b.score = 0
      s.combo = 0
      missed++
    }
  }
  if (s.beats.every(b => b.hit !== null) && s.chargeFrom === null) s.over = true
  return missed
}

function judge(s: PoundState, charged: boolean): {beat: Beat | null; hit: Hit} {
  let best: Beat | null = null
  for (const b of s.beats) {
    if (b.hit !== null) continue
    if (Math.abs(s.t - b.at) <= POUND_WINDOW && (!best || Math.abs(s.t - b.at) < Math.abs(s.t - best.at))) best = b
  }
  if (!best) return {beat: null, hit: 'miss'}
  const off = Math.abs(s.t - best.at)
  let score = off < 0.06 ? 1 : off < 0.12 ? 0.72 : 0.42
  let hit: Hit = off < 0.06 ? 'perfect' : off < 0.12 ? 'good' : 'ok'
  if (best.heavy && !charged) {
    score *= 0.5
    hit = 'light'
  }
  best.hit = hit
  best.score = score
  if (hit === 'perfect' || hit === 'good') {
    s.combo++
    s.bestCombo = Math.max(s.bestCombo, s.combo)
  } else s.combo = 0
  return {beat: best, hit}
}

export interface StrikeResult {
  /** 这一下真的捶了（蓄力开始不算） */
  struck: boolean
  heavy: boolean
  beat: Beat | null
  hit: Hit
}

/** 按下：下一拍是重锤且还没到跟前就开始蓄力，否则马上捶 */
export function pressPound(s: PoundState): StrikeResult {
  if (s.over) return {struck: false, heavy: false, beat: null, hit: 'miss'}
  const next = nextPending(s)
  if (next?.heavy && next.at - s.t > 0.12) {
    s.chargeFrom = s.t
    return {struck: false, heavy: true, beat: null, hit: 'miss'}
  }
  const r = judge(s, false)
  return {struck: true, heavy: false, ...r}
}

/** 松手：蓄着力就落锤 */
export function releasePound(s: PoundState): StrikeResult {
  if (s.chargeFrom === null) return {struck: false, heavy: false, beat: null, hit: 'miss'}
  const charged = s.t - s.chargeFrom >= POUND_CHARGE
  s.chargeFrom = null
  const r = judge(s, charged)
  return {struck: true, heavy: charged, ...r}
}

/** 蓄力进度 0–1，画锤子抬多高用 */
export function poundCharge(s: PoundState): number {
  return s.chargeFrom === null ? 0 : clamp01((s.t - s.chargeFrom) / POUND_CHARGE)
}

export function poundScore(s: PoundState): number {
  const sum = s.beats.reduce((a, b) => a + b.score, 0)
  return clamp01(sum / s.beats.length + Math.min(0.08, s.bestCombo * 0.01))
}

// ── 煮：先倒水到线，再加柴守在「滚而不溢」 ──

export const BOIL_ZONE: readonly [number, number] = [0.7, 1.0]
export const BOIL_NEED = 4
export const BOIL_LIMIT = 16
export const POUR_RATE = 1.7

/** 这一锅该加多少水（碗）：客人几碗 + 留着续碗的量，浓的少放水、淡的多放 */
export function waterTarget(o: Order): number {
  const shift = o.strength === 'strong' ? -0.5 : o.strength === 'light' ? 0.5 : 0
  return Math.min(POT_MAX - 0.4, o.bowls + POT_RESERVE + shift)
}

export interface BoilState {
  water: number
  pouring: boolean
  waterDone: boolean
  fuel: number
  temp: number
  /** 守在区里累计的秒数 */
  held: number
  overflow: number
  t: number
  over: boolean
}

export function newBoil(): BoilState {
  return {water: 0, pouring: false, waterDone: false, fuel: 0.32, temp: 0.35, held: 0, overflow: 0, t: 0, over: false}
}

export function stepBoil(s: BoilState, dt: number, target: number): void {
  if (s.over) return
  if (!s.waterDone) {
    if (s.pouring) s.water = Math.min(POT_MAX, s.water + dt * POUR_RATE)
    if (s.water >= POT_MAX) {
      s.pouring = false
      s.waterDone = true
    }
    return
  }
  s.t += dt
  s.fuel = Math.max(0, s.fuel - dt * 0.2)
  // 水温追着火走，水多的锅追得慢
  const lag = 0.95 - Math.min(0.35, (s.water - target) * 0.04)
  s.temp += (s.fuel * 1.3 - s.temp) * Math.min(1, dt * lag)
  if (s.temp > BOIL_ZONE[1]) s.overflow += dt
  else if (s.temp >= BOIL_ZONE[0]) s.held += dt
  if (s.held >= BOIL_NEED || s.t >= BOIL_LIMIT) s.over = true
}

/** 松开水壶：水够了就进守火，不够接着倒（水倒进去收不回来） */
export function stopWater(s: BoilState, target: number): void {
  s.pouring = false
  if (s.water >= target - 0.6) s.waterDone = true
}

export function addFuel(s: BoilState): void {
  if (!s.waterDone || s.over) return
  s.fuel = Math.min(1.25, s.fuel + 0.3)
}

export function boilScore(s: BoilState, target: number): number {
  const water = clamp01(1 - Math.max(0, Math.abs(s.water - target) - 0.2) / 1.2)
  const fire = clamp01(s.held / BOIL_NEED - s.overflow * 0.22)
  return water * 0.5 + fire * 0.5
}

// ── 滤：拖锅柄倾锅，茶过滤网流进碗，倒到线 ──

export const FILL_LINE: readonly [number, number] = [0.85, 1.0]
export const FILL_SPILL = 1.08

export interface StrainState {
  bowls: number
  fills: number[]
  scores: number[]
  current: number
  tilt: number
  /** 锅里还剩多少碗 */
  pot: number
  spilled: boolean
  over: boolean
}

export function newStrain(bowls: number, pot: number): StrainState {
  return {
    bowls,
    fills: new Array(bowls).fill(0),
    scores: new Array(bowls).fill(0),
    current: 0,
    tilt: 0,
    pot,
    spilled: false,
    over: bowls <= 0,
  }
}

function fillScore(f: number): number {
  if (f >= FILL_SPILL) return 0.2
  if (f >= FILL_LINE[0] && f <= FILL_LINE[1]) return 1
  return clamp01(1 - (f < FILL_LINE[0] ? FILL_LINE[0] - f : f - FILL_LINE[1]) * 3.2)
}

/** tilt：倾角 0–1；倒的速度随倾角，起倒有个门槛 */
export function stepStrain(s: StrainState, dt: number, tilt: number): 'spill' | null {
  if (s.over) return null
  s.tilt = clamp01(tilt)
  const flow = Math.max(0, s.tilt - 0.12) * 1.25 * dt
  const take = Math.min(flow, s.pot)
  if (take <= 0) {
    if (s.pot <= 0) finishBowl(s)
    return null
  }
  s.pot -= take
  s.fills[s.current] += take
  if (s.fills[s.current] >= FILL_SPILL) {
    s.spilled = true
    finishBowl(s)
    return 'spill'
  }
  return null
}

function finishBowl(s: StrainState): void {
  s.scores[s.current] = fillScore(s.fills[s.current])
  s.current++
  s.tilt = 0
  if (s.current >= s.bowls) s.over = true
}

/** 放下锅柄：这碗够线就换下一碗 */
export function releaseStrain(s: StrainState): boolean {
  if (s.over) return false
  if (s.fills[s.current] >= 0.75) {
    finishBowl(s)
    return true
  }
  return false
}

export function strainScore(s: StrainState): number {
  if (!s.bowls) return 1
  return s.scores.reduce((a, b) => a + b, 0) / s.bowls
}

// ── 配：点料碗往碗里撒，按单加，忌口别放 ──

export interface TopState {
  added: Set<Topping>
}

export function newTop(): TopState {
  return {added: new Set()}
}

export type TopVerdict = 'ok' | 'avoid' | 'extra' | 'again'

export function addTopping(s: TopState, o: Order, t: Topping): TopVerdict {
  if (s.added.has(t)) return 'again'
  s.added.add(t)
  if (t === o.avoid) return 'avoid'
  if (t === 'baba') return o.baba ? 'ok' : 'extra'
  return o.want.includes(t as Sprinkle) ? 'ok' : 'extra'
}

export function missingToppings(s: TopState, o: Order): Topping[] {
  const out: Topping[] = o.want.filter(w => !s.added.has(w))
  if (o.baba && !s.added.has('baba')) out.push('baba')
  return out
}

export function topScore(s: TopState, o: Order): number {
  let v = 1
  v -= missingToppings(s, o).length * 0.25
  if (o.avoid && s.added.has(o.avoid)) v -= 0.6
  for (const t of s.added) if (t !== 'baba' && t !== o.avoid && !o.want.includes(t as Sprinkle)) v -= 0.05
  return clamp01(v)
}

// ── 端：算碗好不好、给多少钱 ──

export interface Scores {
  roast: number
  pound: number
  boil: number
  strain: number
  top: number
}

export function quality(s: Scores): number {
  return clamp01(s.roast * 0.2 + s.pound * 0.25 + s.boil * 0.2 + s.strain * 0.15 + s.top * 0.2)
}

export type Mood = 'great' | 'good' | 'meh' | 'bad'

export function moodOf(q: number): Mood {
  return q >= 0.85 ? 'great' : q >= 0.6 ? 'good' : q >= 0.35 ? 'meh' : 'bad'
}

/** patience：上茶时客人还剩多少耐心 0–1 */
export function payFor(o: Order, q: number, patience: number): {base: number; tip: number} {
  const full = o.bowls * PRICE_BOWL + (o.baba ? PRICE_BABA : 0)
  if (q < 0.35) return {base: Math.round(full * 0.6), tip: 0}
  const wait = patience >= 0.5 ? 1 : 0.5 + patience
  return {base: full, tip: Math.round(full * 0.6 * q * q * wait)}
}

export function payForRefill(q: number): {base: number; tip: number} {
  return {base: PRICE_REFILL, tip: q >= 0.85 ? 2 : q >= 0.6 ? 1 : 0}
}

/** 喝完第 n 回（0 起）后还想续的概率 */
export function refillOdds(n: number, mood: Mood): number {
  if (n >= MAX_REFILLS || mood === 'bad') return 0
  const base = [0.8, 0.6, 0.4][n] ?? 0
  return mood === 'meh' ? base * 0.4 : mood === 'good' ? base * 0.85 : base
}

// ── 客流：人流潮汐 × 门口热度 × 饭点 ──

/** 饭点系数：早上一碗油茶、午饭、傍晚到夜里最旺 */
export function mealBoost(hour: number): number {
  const h = ((hour % 24) + 24) % 24
  const bump = (c: number, w: number, k: number) => k * Math.exp(-(((h - c) / w) ** 2))
  return 0.75 + bump(7.8, 1.2, 0.45) + bump(12.2, 1.1, 0.35) + bump(19.2, 2.2, 0.9)
}

/** 每分钟来几桌。tide：sampleCityTide().pedFactor；heat：sampleSpatialHeat().pedBoost */
export function arrivalsPerMinute(hour: number, tide: number, heat: number): number {
  const t = Number.isFinite(tide) ? tide : 1
  const k = Number.isFinite(heat) ? heat : 1
  return Math.max(0.4, Math.min(4, 1.1 * t * Math.min(1.8, Math.max(0.6, k)) * mealBoost(hour)))
}

/** 下一桌隔多少秒来：指数分布，压在 [4, 90] 秒 */
export function nextArrivalGap(rate: number, rng: Rng): number {
  const mean = 60 / Math.max(0.05, rate)
  return Math.max(4, Math.min(90, -Math.log(1 - rng() * 0.999) * mean))
}

/** 客人耐心（秒）：等接单、接单后等上茶、等续碗 */
export const PATIENCE_ORDER = 30
export const PATIENCE_SERVE = 95
export const PATIENCE_REFILL = 16
