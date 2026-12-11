/**
 * 云霄青花 · 疯狂秋千 纯逻辑核心（L0：零 DOM / 零 THREE / 零运行时依赖，Node 直接单测）。
 *
 * 两块：
 * - createSwingProfile：玩家成长与商业化（皮肤租 / 买、画框、烟花、祈福签、飞鞋归还、趟结算），
 *   钱包走 GlolPlayLink（服务端权威占位），成长档案存 SWING_META_KEY，storage 读写抛错只记内存。
 * - createSkyRide：四幕御风谱面状态机。一趟 92 s 按幕（起势 / 浪摆 / 倒转 / 高潮 / 收势）排约 60 个音符，
 *   每个音符落在三条道之一（A 内道 / 松手中道 / D 外道），三维位置 = 玩家吊椅在该道、该时刻的真实位置，
 *   吊椅正好穿过它。到点按外甩量判定（妙 / 好 / 失），连击、fever、冲刺、凌空接鞋、抓拍，
 *   返回事件流供 vfx.ts / audio.ts / ui.ts 精准同步。
 *
 * 周期与吊椅物理常量与 lands/china/spec.ts 同值镜像（SWING_CYCLE_S = 104 s、外圈 R 5.6 m、
 * 链长 4.9 m、满速 8.1 rpm）；spec.ts 带运行时依赖，L0 不引，改 spec 时同步这里（swing.test 交叉校验）。
 */
import type { GlolPlayLink } from '../../play/glol-link.ts'

// ── 常量 ─────────────────────────────────────────────────────────────────

export const SWING_META_KEY = 'mld.swing.meta.v1'
export const FIREWORK_COST = 50
export const CHARM_DRAW_COST = 20
export const FRAME_UNLOCK_COST = 10
/** 全集齐后每抽福气回礼（币）。 */
export const CHARM_FULL_REFUND = 12
/** 迎新体验券。 */
export const WELCOME_TICKETS = 20

/** 与 spec.ts SWING_CYCLE_S 同值。 */
export const SWING_PLAY_CYCLE_S = 104
const CYCLE_S = SWING_PLAY_CYCLE_S
/** 上客截止（段内秒）= seat.ts SWING_LOAD_CLOSE；乘坐段从这里算起。 */
const LOAD_CLOSE_S = 10
const TAU = Math.PI * 2
const G = 9.81
/** 满速角速度（rad/s）= 8.1 rpm，与 kin.ts SWING_W_PEAK 同值。 */
const W_PEAK = (8.1 * TAU) / 60
/** 外圈吊点半径 / 链长（spec.ts SWING_RIG 镜像），只用于峰值外张角估算。 */
const OUTER_R = 5.6
const CHAIN_L = 4.9

export type WingSkinId = 'standard' | 'cloud' | 'phoenix' | 'nezha'
export type FrameId = 'qinghua' | 'nightgold' | 'ticket'
export type CharmId = 'koi' | 'slipper_jade' | 'peacock_fan' | 'cloud_bell'

export interface SkinDef {
  id: WingSkinId
  name: string
  subtitle: string
  rentCost: number
  buyCost: number
  magnetBonus: number
  scoreMult: number
  trailHex: number
  accentHex: number
}

export const SKIN_IDS: readonly WingSkinId[] = ['standard', 'cloud', 'phoenix', 'nezha']
export const FRAME_IDS: readonly FrameId[] = ['qinghua', 'nightgold', 'ticket']
export const CHARM_IDS: readonly CharmId[] = ['koi', 'slipper_jade', 'peacock_fan', 'cloud_bell']

export const SKINS: Record<WingSkinId, SkinDef> = {
  standard: { id: 'standard', name: '釉彩贝壳', subtitle: '素釉迎风 · 原色起航', rentCost: 0, buyCost: 0, magnetBonus: 0, scoreMult: 1.0, trailHex: 0x8fd3ff, accentHex: 0x3b82c4 },
  cloud: { id: 'cloud', name: '青花流云翼', subtitle: '青花缠枝 · 流云相随', rentCost: 15, buyCost: 120, magnetBonus: 0.45, scoreMult: 1.15, trailHex: 0x9fc9ff, accentHex: 0x2f5fb3 },
  phoenix: { id: 'phoenix', name: '鎏金凤凰座', subtitle: '鎏金展翅 · 凤鸣九天', rentCost: 30, buyCost: 260, magnetBonus: 0.8, scoreMult: 1.35, trailHex: 0xffd27a, accentHex: 0xd4a017 },
  nezha: { id: 'nezha', name: '星河哪吒轮', subtitle: '星河火轮 · 乾坤一掷', rentCost: 60, buyCost: 480, magnetBonus: 1.2, scoreMult: 1.6, trailHex: 0xff9a6b, accentHex: 0xe04f2f },
}

export interface RankDef {
  readonly min: number
  readonly name: string
}

export const RANKS: readonly RankDef[] = [
  { min: 0, name: '乘风客' },
  { min: 200, name: '掠云客' },
  { min: 600, name: '青花御风师' },
  { min: 1400, name: '凌霄凤主' },
  { min: 3000, name: '云端传说' },
]

export function rankForScore(score: number): RankDef {
  const s = num(score)
  let best = RANKS[0] as RankDef
  for (const r of RANKS) if (s >= r.min) best = r
  return best
}

// ── 目标 / 事件 / 汇总类型 ────────────────────────────────────────────────

/** 三道：−1 内道（A / 左推）· 0 中道（松手）· +1 外道（D / 右推）。 */
export type SkyLane = -1 | 0 | 1

export interface SkyTarget {
  id: number
  kind: 'star' | 'ring' | 'golden_slipper'
  /** 段内秒（相对本趟周期起点）与绝对时钟。 */
  tau: number
  at: number
  lane: SkyLane
  /** 所在幕下标（SWING_PLAY_ACTS）。 */
  act: number
  /** 方位角（rad，与 kin.ts chairAngle 同约定：x = cos·r，z = −sin·r）。 */
  angle: number
  r: number
  y: number
  points: number
  hit: boolean
  hitAt: number
  /** 已判定（命中 / 错过 / 上座前已过）。 */
  judged: boolean
  perfect: boolean
}

/** 目标在设施局部系的三维位置（与 chairLocalPos 同一坐标系）。 */
export function skyTargetPos(t: SkyTarget): [number, number, number] {
  return [Math.cos(t.angle) * t.r, t.y, -Math.sin(t.angle) * t.r]
}

export type RideEventType = 'star' | 'ring' | 'boost' | 'slipper' | 'fever' | 'photo_moment' | 'miss' | 'act'

export interface RideEvent {
  type: RideEventType
  targetId?: number
  points?: number
  combo?: number
  /** 命中是否「妙」。 */
  perfect?: boolean
  /** type 'act'：进入的幕下标。 */
  act?: number
  pos?: readonly [number, number, number]
}

export type RideGrade = 'A' | 'S' | 'SS' | 'SSS'

export interface SwingRideSession {
  slot: number
  skinId: WingSkinId
  night: boolean
  seed: number
  startT: number
  groundY: number
  /** 最近一次 step 的时钟。 */
  t: number
  targets: SkyTarget[]
  score: number
  combo: number
  maxCombo: number
  stars: number
  rings: number
  /** 命中 / 妙 / 失 / 已判定总数。 */
  hits: number
  perfects: number
  misses: number
  judged: number
  /** 本趟周期起点（绝对秒）。 */
  base: number
  /** 当前幕（−1 = 停站）与当前道（按摇杆 / 按键吸附）。 */
  act: number
  lane: SkyLane
  caughtSlipper: boolean
  /** 外甩冲量（rad，[-0.2, +0.24]）。 */
  flareBoost: number
  /** 压风侧倾（rad；谱面版恒 0，保留给 kin 接口）。 */
  rollLean: number
  /** 蓄力 / 冲刺微抬（m，[0, 0.42]）。 */
  liftBoost: number
  boostCharge: number
  /** 冲刺剩余秒数。 */
  boostLeft: number
  fever: number
  feverActive: boolean
  photoTaken: boolean
  peakFlareDeg: number
  peakHeightM: number
  distanceM: number
}

export interface RideSummary {
  score: number
  maxCombo: number
  stars: number
  rings: number
  /** 命中 / 妙 / 谱面总数（旧档缺省 0）。 */
  hits?: number
  perfects?: number
  notes?: number
  caughtSlipper: boolean
  peakFlareDeg: number
  peakHeightM: number
  distanceM: number
  grade: RideGrade
  rewardTickets: number
  isNewBest: boolean
  rankName: string
  nightMode: boolean
  skinId: WingSkinId
}

export interface SwingMeta {
  bestScore: number
  bestCombo: number
  totalRides: number
  totalDistanceM: number
  totalStars: number
  totalRings: number
  caughtSlippers: number
  returnedSlippers: number
  ownedSkins: WingSkinId[]
  rentedSkin: WingSkinId | null
  equippedSkin: WingSkinId
  ownedFrames: FrameId[]
  selectedFrame: FrameId
  charms: CharmId[]
  drawCount: number
  dayRides: number
  nightRides: number
  fireworksLaunched: number
  welcomed: boolean
}

// ── 小工具（NaN / 坏数据兜底） ────────────────────────────────────────────

const num = (v: unknown, d = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : d)
const nat = (v: unknown, d = 0): number => Math.max(0, Math.floor(num(v, d)))
const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v))
const deg = (r: number): number => (r * 180) / Math.PI
const dist3 = (a: readonly [number, number, number], b: readonly [number, number, number]): number =>
  Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
const isSkin = (v: unknown): v is WingSkinId => SKIN_IDS.includes(v as WingSkinId)
const isFrame = (v: unknown): v is FrameId => FRAME_IDS.includes(v as FrameId)
const isCharm = (v: unknown): v is CharmId => CHARM_IDS.includes(v as CharmId)
const pickIds = <T extends string>(v: unknown, valid: (x: unknown) => x is T): T[] =>
  Array.isArray(v) ? [...new Set(v.filter(valid))] : []

/** 确定性 rng（mulberry32）：目标布局与抽签都可复现，不碰 全局随机数。 */
function seededRng(seed: number): () => number {
  let a = (Math.floor(num(seed)) >>> 0) || 1
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let x = Math.imul(a ^ (a >>> 15), 1 | a)
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296
  }
}

// ── 成长与商业化 ─────────────────────────────────────────────────────────

export interface SwingProfileStorage {
  getItem(k: string): string | null
  setItem(k: string, v: string): void
}

export type SpendResult = { ok: true; balance: number } | { ok: false; reason: 'insufficient' | 'invalid' | 'not_owned'; balance: number }

export interface CharmDrawResult {
  ok: boolean
  charm: CharmId | null
  isNew: boolean
  refund: number
  completeSet: boolean
}

export interface SlipperReturnResult {
  count: number
  reward: number
  achievement: string | null
}

export interface SwingProfile {
  getMeta(): SwingMeta
  getRank(): { name: string; index: number; nextAt: number | null }
  effectiveSkin(): WingSkinId
  balance(): number
  rentSkin(id: WingSkinId): SpendResult
  buySkin(id: WingSkinId): SpendResult
  equipSkin(id: WingSkinId): SpendResult
  unlockFrame(id: FrameId): SpendResult
  buyFirework(): { ok: boolean; balance: number }
  drawCharm(): CharmDrawResult
  recordSlipperReturn(): SlipperReturnResult
  finishRide(summary: RideSummary): RideSummary
}

const GRADE_TICKETS: Record<RideGrade, number> = { A: 8, S: 15, SS: 25, SSS: 40 }
const NEW_BEST_BONUS = 15
const SLIPPER_BONUS = 25

const ACH_FIRST = 'merryland.swing.first'
const ACH_SSS = 'merryland.swing.sss'
const ACH_SLIPPER_CATCH = 'merryland.swing.slipper_catch'
const ACH_CHARM_SET = 'merryland.swing.charm_set'
const ACH_FIREWORK_VIP = 'merryland.swing.firework_vip'
const ACH_SLIPPER_RETURN = 'merryland.swing.slipper_return'
const ACH_SLIPPER_HERO = 'merryland.swing.slipper_hero'

/** 评级门槛（标准座；见 upgrade.test 机器人标定：松手中道 ≈ A、跟谱七成 ≈ S/SS、全妙 ≈ SSS）。 */
export const GRADE_MIN: Readonly<Record<Exclude<RideGrade, 'A'>, number>> = { S: 900, SS: 1800, SSS: 3000 }

export function gradeForScore(score: number): RideGrade {
  if (score >= GRADE_MIN.SSS) return 'SSS'
  if (score >= GRADE_MIN.SS) return 'SS'
  if (score >= GRADE_MIN.S) return 'S'
  return 'A'
}

function defaultMeta(): SwingMeta {
  return {
    bestScore: 0,
    bestCombo: 0,
    totalRides: 0,
    totalDistanceM: 0,
    totalStars: 0,
    totalRings: 0,
    caughtSlippers: 0,
    returnedSlippers: 0,
    ownedSkins: ['standard'],
    rentedSkin: null,
    equippedSkin: 'standard',
    ownedFrames: ['qinghua'],
    selectedFrame: 'qinghua',
    charms: [],
    drawCount: 0,
    dayRides: 0,
    nightRides: 0,
    fireworksLaunched: 0,
    welcomed: false,
  }
}

/** 坏字段逐项兜底：数值 NaN / 负数归零，非法 id 剔除，standard / qinghua 永远在列。 */
function parseMeta(raw: string | null): SwingMeta {
  const m = defaultMeta()
  if (!raw) return m
  let o: Record<string, unknown>
  try {
    const v: unknown = JSON.parse(raw)
    if (!v || typeof v !== 'object') return m
    o = v as Record<string, unknown>
  } catch {
    return m
  }
  m.bestScore = nat(o.bestScore)
  m.bestCombo = nat(o.bestCombo)
  m.totalRides = nat(o.totalRides)
  m.totalDistanceM = Math.max(0, num(o.totalDistanceM))
  m.totalStars = nat(o.totalStars)
  m.totalRings = nat(o.totalRings)
  m.caughtSlippers = nat(o.caughtSlippers)
  m.returnedSlippers = nat(o.returnedSlippers)
  m.ownedSkins = [...new Set<WingSkinId>(['standard', ...pickIds(o.ownedSkins, isSkin)])]
  m.rentedSkin = isSkin(o.rentedSkin) && o.rentedSkin !== 'standard' ? o.rentedSkin : null
  m.equippedSkin = isSkin(o.equippedSkin) && m.ownedSkins.includes(o.equippedSkin) ? o.equippedSkin : 'standard'
  m.ownedFrames = [...new Set<FrameId>(['qinghua', ...pickIds(o.ownedFrames, isFrame)])]
  m.selectedFrame = isFrame(o.selectedFrame) && m.ownedFrames.includes(o.selectedFrame) ? o.selectedFrame : 'qinghua'
  m.charms = pickIds(o.charms, isCharm)
  m.drawCount = nat(o.drawCount)
  m.dayRides = nat(o.dayRides)
  m.nightRides = nat(o.nightRides)
  m.fireworksLaunched = nat(o.fireworksLaunched)
  m.welcomed = o.welcomed === true
  return m
}

export function createSwingProfile(link: GlolPlayLink, storage: SwingProfileStorage | null = null): SwingProfile {
  let meta: SwingMeta = defaultMeta()
  try {
    meta = parseMeta(storage ? storage.getItem(SWING_META_KEY) : null)
  } catch {
    meta = defaultMeta()
  }
  const save = (): void => {
    if (!storage) return
    try {
      storage.setItem(SWING_META_KEY, JSON.stringify(meta))
    } catch {
      /* 存不下只记内存 */
    }
  }
  const bal = (): number => Math.max(0, num(link.balance()))
  const fail = (reason: 'insufficient' | 'invalid' | 'not_owned'): SpendResult => ({ ok: false, reason, balance: bal() })

  // 迎新礼包：穷玩家首次进场发启动币；富玩家只标记，不重复发。
  if (!meta.welcomed) {
    if (bal() < WELCOME_TICKETS) link.grantTickets(WELCOME_TICKETS, 'swing.welcome')
    meta.welcomed = true
    save()
  }

  // 抽签保底计数（本实例内连续未中新挂件的次数）。
  let missStreak = 0

  const spend = (cost: number, reason: string): number | null => {
    const left = link.spendTickets(cost, reason)
    return left === null ? null : Math.max(0, num(left))
  }

  return {
    getMeta: () => ({ ...meta, ownedSkins: [...meta.ownedSkins], ownedFrames: [...meta.ownedFrames], charms: [...meta.charms] }),
    getRank() {
      const r = rankForScore(meta.bestScore)
      const index = RANKS.indexOf(r)
      const next = RANKS[index + 1]
      return { name: r.name, index, nextAt: next ? next.min : null }
    },
    effectiveSkin: () => meta.rentedSkin ?? meta.equippedSkin,
    balance: bal,

    rentSkin(id) {
      if (!isSkin(id)) return fail('invalid')
      if (id === 'standard' || meta.ownedSkins.includes(id)) {
        meta.equippedSkin = id
        meta.rentedSkin = null
        save()
        return { ok: true, balance: bal() }
      }
      const left = spend(SKINS[id].rentCost, `swing.rent.${id}`)
      if (left === null) return fail('insufficient')
      meta.rentedSkin = id
      save()
      return { ok: true, balance: left }
    },

    buySkin(id) {
      if (!isSkin(id)) return fail('invalid')
      if (meta.ownedSkins.includes(id)) {
        meta.equippedSkin = id
        meta.rentedSkin = null
        save()
        return { ok: true, balance: bal() }
      }
      const left = spend(SKINS[id].buyCost, `swing.buy.${id}`)
      if (left === null) return fail('insufficient')
      meta.ownedSkins.push(id)
      meta.equippedSkin = id
      meta.rentedSkin = null
      save()
      return { ok: true, balance: left }
    },

    equipSkin(id) {
      if (!isSkin(id)) return fail('invalid')
      if (!meta.ownedSkins.includes(id)) return fail('not_owned')
      meta.equippedSkin = id
      meta.rentedSkin = null
      save()
      return { ok: true, balance: bal() }
    },

    unlockFrame(id) {
      if (!isFrame(id)) return fail('invalid')
      if (!meta.ownedFrames.includes(id)) {
        if (id !== 'qinghua') {
          const left = spend(FRAME_UNLOCK_COST, `swing.frame.${id}`)
          if (left === null) return fail('insufficient')
          meta.ownedFrames.push(id)
        }
      }
      meta.selectedFrame = id
      save()
      return { ok: true, balance: bal() }
    },

    buyFirework() {
      const left = spend(FIREWORK_COST, 'swing.firework')
      if (left === null) return { ok: false, balance: bal() }
      meta.fireworksLaunched++
      link.achievement(ACH_FIREWORK_VIP)
      save()
      return { ok: true, balance: left }
    },

    drawCharm(): CharmDrawResult {
      const left = spend(CHARM_DRAW_COST, 'swing.charm')
      if (left === null) return { ok: false, charm: null, isNew: false, refund: 0, completeSet: meta.charms.length >= CHARM_IDS.length }
      meta.drawCount++
      const missing = CHARM_IDS.filter(c => !meta.charms.includes(c))
      const wasComplete = missing.length === 0
      const rnd = seededRng((meta.drawCount * 0x9e3779b1) ^ 0x5f356495)
      let charm: CharmId
      if (!wasComplete && missStreak >= 3) {
        // 保底：连续 3 抽未中未拥有挂件，必出未拥有。
        charm = missing[Math.floor(rnd() * missing.length)] ?? missing[0] ?? 'koi'
      } else {
        charm = CHARM_IDS[Math.floor(rnd() * CHARM_IDS.length)] ?? 'koi'
      }
      const isNew = !meta.charms.includes(charm)
      if (isNew) {
        meta.charms.push(charm)
        missStreak = 0
      } else missStreak++
      let refund = 0
      if (wasComplete) {
        refund = CHARM_FULL_REFUND
        link.grantTickets(refund, 'swing.charm.refund')
      }
      const completeSet = meta.charms.length >= CHARM_IDS.length
      if (completeSet) link.achievement(ACH_CHARM_SET)
      save()
      return { ok: true, charm, isNew, refund, completeSet }
    },

    recordSlipperReturn(): SlipperReturnResult {
      meta.returnedSlippers++
      let reward = 0
      let achievement: string | null = null
      if (meta.returnedSlippers === 1) {
        achievement = ACH_SLIPPER_RETURN
        reward = 10
        link.achievement(achievement)
        link.grantTickets(reward, 'swing.slipper.return')
      } else if (meta.returnedSlippers === 3) {
        achievement = ACH_SLIPPER_HERO
        reward = 30
        link.achievement(achievement)
        link.grantTickets(reward, 'swing.slipper.hero')
      }
      save()
      return { count: meta.returnedSlippers, reward, achievement }
    },

    finishRide(summary) {
      const score = nat(summary?.score)
      const grade = gradeForScore(score)
      const caught = summary?.caughtSlipper === true
      const isNewBest = score > meta.bestScore
      const reward = GRADE_TICKETS[grade] + (caught ? SLIPPER_BONUS : 0) + (isNewBest ? NEW_BEST_BONUS : 0)
      meta.bestScore = Math.max(meta.bestScore, score)
      meta.bestCombo = Math.max(meta.bestCombo, nat(summary?.maxCombo))
      meta.totalRides++
      meta.totalDistanceM += Math.max(0, num(summary?.distanceM))
      meta.totalStars += nat(summary?.stars)
      meta.totalRings += nat(summary?.rings)
      if (caught) meta.caughtSlippers++
      if (summary?.nightMode === true) meta.nightRides++
      else meta.dayRides++
      // 租翼按趟消费：本趟结束即失效。
      meta.rentedSkin = null
      if (meta.totalRides === 1) link.achievement(ACH_FIRST)
      if (grade === 'SSS') link.achievement(ACH_SSS)
      if (caught) link.achievement(ACH_SLIPPER_CATCH)
      if (reward > 0) link.grantTickets(reward, 'swing.ride')
      save()
      return {
        score,
        maxCombo: nat(summary?.maxCombo),
        stars: nat(summary?.stars),
        rings: nat(summary?.rings),
        hits: nat(summary?.hits),
        perfects: nat(summary?.perfects),
        notes: nat(summary?.notes),
        caughtSlipper: caught,
        peakFlareDeg: Math.max(0, num(summary?.peakFlareDeg)),
        peakHeightM: Math.max(0, num(summary?.peakHeightM)),
        distanceM: Math.max(0, num(summary?.distanceM)),
        grade,
        rewardTickets: reward,
        isNewBest,
        rankName: rankForScore(meta.bestScore).name,
        nightMode: summary?.nightMode === true,
        skinId: isSkin(summary?.skinId) ? summary.skinId : 'standard',
      }
    },
  }
}

// ── 四幕御风谱面状态机 ────────────────────────────────────────────────────

/**
 * 四幕时间轴（段内秒，[起, 止)），与 spec.ts SWING_SEGS 同拍：起势升速、浪摆满速进动、
 * 倒转刹停悬停再背飞、高潮 9.2 rpm 大倾角、收势减速落冠。mult = 本幕分数倍率。
 */
export const SWING_PLAY_ACTS = [
  { id: 'rise', name: '起势', t0: 10, t1: 32, mult: 1 },
  { id: 'wave', name: '浪摆', t0: 32, t1: 50, mult: 1 },
  { id: 'reverse', name: '倒转', t0: 50, t1: 74, mult: 1.25 },
  { id: 'climax', name: '高潮', t0: 74, t1: 90, mult: 1.5 },
  { id: 'settle', name: '收势', t0: 90, t1: 102, mult: 1 },
] as const

/** 段内秒 → 幕下标（停站 −1）。 */
export function swingPlayActAt(tau: number): number {
  for (let i = 0; i < SWING_PLAY_ACTS.length; i++) {
    const a = SWING_PLAY_ACTS[i]!
    if (tau >= a.t0 && tau < a.t1) return i
  }
  return -1
}

/** 三道对应的外甩量（rad，× 转速后加到吊椅外张角）：内道收拢、外道甩出。 */
export const LANE_BOOST: Readonly<Record<SkyLane, number>> = { [-1]: -0.2, 0: 0, 1: 0.24 }
/** 判定容差（rad，外甩量与道值之差）：妙 / 好；冲刺中 ×1.5。 */
export const JUDGE_PERFECT = 0.05
export const JUDGE_GOOD = 0.1
/** 摇杆吸附阈：|x| > 0.4 进外 / 内道。 */
const LANE_SNAP = 0.4
/** 传说飞鞋音符段内秒（layout.ts SLIPPER_TAU 甩鞋后 2 s，浪摆满速满倾）；F 接鞋窗 [−0.9, +0.35] s。 */
export const SLIPPER_NOTE_TAU = 42
const SLIPPER_PRE_S = 0.9
const SLIPPER_POST_S = 0.35
/** 高潮满倾自动抓拍。 */
export const PHOTO_TAU = 84
const BOOST_COST = 0.5
export const BOOST_DUR_S = 2.4
const CHARGE_GAIN = { perfect: 0.08, good: 0.05 } as const
const FEVER_GAIN = { perfect: 0.05, good: 0.03, slipper: 0.3 } as const
const BASE_POINTS = { star: 10, ring: 20, golden_slipper: 150 } as const

export interface ChartNote {
  tau: number
  lane: SkyLane
  kind: SkyTarget['kind']
}

/**
 * 按种子排谱（纯函数，可复现）：
 * 起势 1.5 s 一拍、先三拍中道热身再单步换道；浪摆 1 s 一拍、允许隔道跳；倒转刹停两拍 + 背飞 1.25 s 一拍；
 * 高潮 0.75 s 一拍、外道多金环；收势四拍收尾。42 s 让给传说飞鞋。
 */
export function generateSwingChart(seed: number): ChartNote[] {
  const rnd = seededRng(seed)
  const out: ChartNote[] = []
  let lane: SkyLane = 0
  // 中道（松手）只占约三成：从中道必换边，从边道 4 成停留、余下回中或隔道跳。
  const walk = (jump: number): SkyLane => {
    const r = rnd()
    if (lane === 0) lane = r < 0.5 ? -1 : 1
    else if (r < 0.4) lane = lane
    else lane = rnd() < jump ? ((-lane) as SkyLane) : 0
    return lane
  }
  const run = (t0: number, t1: number, step: number, jump: number, ringP: number): void => {
    for (let t = t0; t <= t1 + 1e-6; t += step) {
      const tau = Math.round(t * 100) / 100
      if (Math.abs(tau - SLIPPER_NOTE_TAU) < 0.6) continue
      const l = walk(jump)
      out.push({ tau, lane: l, kind: l === 1 && rnd() < ringP ? 'ring' : 'star' })
    }
  }
  for (const tau of [16, 17.5, 19]) out.push({ tau, lane: 0, kind: 'star' })
  run(20.5, 31, 1.5, 0, 0.25)
  run(33, 49, 1, 0.25, 0.35)
  lane = 0
  for (const tau of [50.5, 51.5]) out.push({ tau, lane: 0, kind: 'star' })
  run(59.5, 71, 1.25, 0.15, 0.35)
  run(76, 89, 0.75, 0.3, 0.55)
  lane = 0
  run(90.5, 93.5, 1, 0, 0.3)
  out.push({ tau: 94.5, lane: 0, kind: 'ring' })
  out.push({ tau: SLIPPER_NOTE_TAU, lane: 1, kind: 'golden_slipper' })
  out.sort((a, b) => a.tau - b.tau)
  return out
}

export interface SkyRideOpts {
  slot: number
  skinId: WingSkinId
  night: boolean
  seed: number
  startT: number
  groundY: number
  /** 玩家吊椅在时刻 t、外甩量 flareBoost、微抬 liftBoost 下的位置（设施局部系）。 */
  chairPosAt: (t: number, flareBoost: number, liftBoost: number) => [number, number, number]
}

export interface SkyRide {
  session: SwingRideSession
  /**
   * 每帧推进：dt 秒、绝对时钟 t、控制轴 axisX（外道 + / 内道 −，|x| > 0.4 吸附）、axisY（保留，不用）、
   * 归一化转速 swingSpeed、伞冠倾角 tilt、本帧吊椅位置（设施局部系，已含 flare/lift）。
   * 返回本帧事件（含 triggerBoost 排队的事件）。
   */
  step(
    dt: number,
    t: number,
    axisX: number,
    axisY: number,
    swingSpeed: number,
    tilt: number,
    chairLocalPos: readonly [number, number, number],
  ): RideEvent[]
  /** F 键：飞鞋窗内、身在外道凌空接鞋；否则耗 0.5 能量进 2.4 s 御风冲刺。返回是否触发。 */
  triggerBoost(t: number): boolean
  /** 用当前控制量求吊椅位置（渲染侧每帧取座用）。 */
  chairPos(t: number): [number, number, number]
  /** 未判定且 at ∈ [t, t + aheadS] 的音符（按时间序，写入 out 复用）。 */
  upcoming(t: number, aheadS: number, out: SkyTarget[]): SkyTarget[]
  summarize(): RideSummary
}

/** 乘坐时钟 t 所属那一趟的周期起点：段内秒 < 上客截止算上一趟（与 seat.ts rideWindow 'ride' 同口径）。 */
export function swingRideBase(t: number): number {
  return Math.floor((num(t) - LOAD_CLOSE_S) / CYCLE_S) * CYCLE_S
}

export function createSkyRide(opts: SkyRideOpts): SkyRide {
  const skinId: WingSkinId = isSkin(opts?.skinId) ? opts.skinId : 'standard'
  const skin = SKINS[skinId]
  const seed = Math.floor(num(opts?.seed))
  const startT = num(opts?.startT)
  const groundY = num(opts?.groundY)
  const base = swingRideBase(startT)
  const posAt = (t: number, fB: number, lB: number): [number, number, number] => {
    const p = typeof opts?.chairPosAt === 'function' ? opts.chairPosAt(t, fB, lB) : null
    return [num(p?.[0]), num(p?.[1], groundY), num(p?.[2])]
  }
  const targets: SkyTarget[] = generateSwingChart(seed).map((n, id) => {
    const at = base + n.tau
    const [x, y, z] = posAt(at, LANE_BOOST[n.lane], 0)
    // 上座前已过的音符直接记已判定（中途上座 / verify 跳时不算失）
    const past = at < startT
    return {
      id,
      kind: n.kind,
      tau: n.tau,
      at,
      lane: n.lane,
      act: swingPlayActAt(n.tau),
      angle: Math.atan2(-z, x),
      r: Math.hypot(x, z),
      y,
      points: BASE_POINTS[n.kind],
      hit: false,
      hitAt: 0,
      judged: past,
      perfect: false,
    }
  })
  const s: SwingRideSession = {
    slot: nat(opts?.slot),
    skinId,
    night: opts?.night === true,
    seed,
    startT,
    groundY,
    t: startT,
    targets,
    score: 0,
    combo: 0,
    maxCombo: 0,
    stars: 0,
    rings: 0,
    hits: 0,
    perfects: 0,
    misses: 0,
    judged: 0,
    base,
    act: swingPlayActAt(startT - base),
    lane: 0,
    caughtSlipper: false,
    flareBoost: 0,
    rollLean: 0,
    liftBoost: 0,
    boostCharge: 0,
    boostLeft: 0,
    fever: 0,
    feverActive: false,
    photoTaken: false,
    peakFlareDeg: 0,
    peakHeightM: 0,
    distanceM: 0,
  }
  let flareVel = 0
  let boostUntil = -Infinity
  let lastChair: [number, number, number] = [0, groundY, 0]
  let hasPrev = false
  const pending: RideEvent[] = []

  const photo = (ev: RideEvent[]): void => {
    if (s.photoTaken) return
    s.photoTaken = true
    ev.push({ type: 'photo_moment', pos: [...lastChair] })
  }

  const addFever = (g: number, ev: RideEvent[]): void => {
    if (s.feverActive) return
    s.fever = clamp(s.fever + g, 0, 1)
    if (s.fever >= 1) {
      s.feverActive = true
      ev.push({ type: 'fever', pos: [...lastChair] })
      photo(ev)
    }
  }

  const multAt = (tg: SkyTarget, t: number, perfect: boolean): number => {
    const act = SWING_PLAY_ACTS[tg.act]
    const comboK = 1 + Math.min(s.combo, 30) / 60
    return skin.scoreMult * (act ? act.mult : 1) * comboK * (perfect ? 1.5 : 1) * (t < boostUntil ? 1.5 : 1) * (s.feverActive ? 2 : 1)
  }

  const registerHit = (tg: SkyTarget, t: number, perfect: boolean, ev: RideEvent[]): void => {
    tg.hit = true
    tg.judged = true
    tg.perfect = perfect
    tg.hitAt = t
    s.combo++
    s.maxCombo = Math.max(s.maxCombo, s.combo)
    s.judged++
    s.hits++
    if (perfect) s.perfects++
    const pts = Math.round(tg.points * multAt(tg, t, perfect))
    s.score += pts
    if (tg.kind === 'star') s.stars++
    else if (tg.kind === 'ring') s.rings++
    else s.caughtSlipper = true
    s.boostCharge = clamp(s.boostCharge + (perfect ? CHARGE_GAIN.perfect : CHARGE_GAIN.good), 0, 1)
    addFever(tg.kind === 'golden_slipper' ? FEVER_GAIN.slipper : perfect ? FEVER_GAIN.perfect : FEVER_GAIN.good, ev)
    ev.push({ type: tg.kind === 'golden_slipper' ? 'slipper' : tg.kind, targetId: tg.id, points: pts, combo: s.combo, perfect, pos: skyTargetPos(tg) })
  }

  const registerMiss = (tg: SkyTarget, ev: RideEvent[]): void => {
    tg.judged = true
    s.judged++
    s.misses++
    s.combo = 0
    ev.push({ type: 'miss', targetId: tg.id, pos: skyTargetPos(tg) })
  }

  const chairPos = (t: number): [number, number, number] => posAt(num(t, s.t), s.flareBoost, s.liftBoost)

  return {
    session: s,

    step(dt, t, axisX, _axisY, swingSpeed, _tilt, chairLocalPos) {
      const ev: RideEvent[] = pending.splice(0, pending.length)
      const d = clamp(num(dt), 0, 0.25)
      const tt = num(t, s.t)
      const ax = clamp(num(axisX), -1, 1)
      const sp = clamp(num(swingSpeed), 0, 1.2)
      const prevTau = s.t - base
      const tau = tt - base
      const boosting = tt < boostUntil

      // 进幕：报幕事件（index 打横幅 + 锣）
      const act = swingPlayActAt(tau)
      if (act !== s.act) {
        s.act = act
        if (act >= 0) ev.push({ type: 'act', act })
      }

      // 换道：摇杆 / 按键吸附三道，外甩量弹簧阻尼趋近道值；停转平滑归零。
      s.lane = ax > LANE_SNAP ? 1 : ax < -LANE_SNAP ? -1 : 0
      const flareTarget = sp < 0.02 ? 0 : LANE_BOOST[s.lane]
      flareVel += ((flareTarget - s.flareBoost) * 26 - flareVel * 9) * d
      s.flareBoost = clamp(s.flareBoost + flareVel * d, LANE_BOOST[-1], LANE_BOOST[1])
      s.rollLean = 0
      const liftTarget = boosting ? 0.42 : 0
      s.liftBoost = clamp(s.liftBoost + (liftTarget - s.liftBoost) * Math.min(1, d * 4), 0, 0.42)
      s.boostLeft = Math.max(0, boostUntil - tt)

      // 里程 / 峰值。
      const p: [number, number, number] = [num(chairLocalPos?.[0], lastChair[0]), num(chairLocalPos?.[1], lastChair[1]), num(chairLocalPos?.[2], lastChair[2])]
      if (hasPrev) s.distanceM += dist3(p, lastChair)
      lastChair = p
      hasPrev = true
      const w = sp * W_PEAK
      let f = 0
      for (let k = 0; k < 4; k++) f = Math.atan((w * w * (OUTER_R + CHAIN_L * Math.sin(f))) / G)
      s.peakFlareDeg = Math.max(s.peakFlareDeg, deg(f + s.flareBoost * sp))
      s.peakHeightM = Math.max(s.peakHeightM, p[1] - groundY)

      // 到点判定：外甩量离道值 ≤ 容差即中（冲刺放宽 1.5 倍）。飞鞋要按 F，过窗只记已判定不断连。
      const widen = boosting ? 1.5 : 1
      for (const tg of s.targets) {
        if (tg.judged) continue
        if (tg.kind === 'golden_slipper') {
          if (tt > tg.at + SLIPPER_POST_S) {
            tg.judged = true
            s.judged++
          }
          continue
        }
        if (tg.at > tt) break
        const err = Math.abs(s.flareBoost - LANE_BOOST[tg.lane])
        if (err <= JUDGE_GOOD * widen) registerHit(tg, tt, err <= JUDGE_PERFECT * widen, ev)
        else registerMiss(tg, ev)
      }

      // 高潮满倾抓拍（每趟一次；首次 fever 已在 addFever 里抓过）。
      if (!s.photoTaken && prevTau < PHOTO_TAU && tau >= PHOTO_TAU && sp > 0.85) photo(ev)

      s.t = tt
      return ev
    },

    triggerBoost(t) {
      const tt = num(t, s.t)
      // 飞鞋优先：窗内且身在外道一侧（外甩量过半），不耗能量。
      for (const tg of s.targets) {
        if (tg.kind !== 'golden_slipper' || tg.judged) continue
        if (tt >= tg.at - SLIPPER_PRE_S && tt <= tg.at + SLIPPER_POST_S && s.flareBoost >= LANE_BOOST[1] * 0.5) {
          registerHit(tg, tt, true, pending)
          return true
        }
      }
      if (s.boostCharge < BOOST_COST || tt < boostUntil) return false
      s.boostCharge = clamp(s.boostCharge - BOOST_COST, 0, 1)
      boostUntil = tt + BOOST_DUR_S
      s.boostLeft = BOOST_DUR_S
      pending.push({ type: 'boost', pos: [...lastChair] })
      return true
    },

    chairPos,

    upcoming(t, aheadS, out) {
      out.length = 0
      const tt = num(t, s.t)
      const end = tt + Math.max(0, num(aheadS))
      for (const tg of s.targets) {
        if (tg.judged) continue
        if (tg.at > end) break
        if (tg.at >= tt - SLIPPER_POST_S) out.push(tg)
      }
      return out
    },

    summarize(): RideSummary {
      const grade = gradeForScore(s.score)
      return {
        score: s.score,
        maxCombo: s.maxCombo,
        stars: s.stars,
        rings: s.rings,
        hits: s.hits,
        perfects: s.perfects,
        notes: s.targets.length,
        caughtSlipper: s.caughtSlipper,
        peakFlareDeg: s.peakFlareDeg,
        peakHeightM: s.peakHeightM,
        distanceM: s.distanceM,
        grade,
        rewardTickets: GRADE_TICKETS[grade] + (s.caughtSlipper ? SLIPPER_BONUS : 0),
        isNewBest: false,
        rankName: rankForScore(s.score).name,
        nightMode: s.night,
        skinId,
      }
    },
  }
}
