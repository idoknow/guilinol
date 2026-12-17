/**
 * 服务端权威经济的共用规则（IDOK-934），前后端共用，纯函数、不碰数据库。
 *
 * 模型：客户端照常本地记账（保证手感），每笔金额变动生成一条交易（与存档 `economy.txHistoryRing` 同形），
 * 登录后提交给 `POST /api/economy/settle`。服务端逐笔用 `judgeTx` 裁定，入账到流水表，返回权威余额；
 * 云存档里的 `money` 一律以服务端钱包为准，客户端写进 localStorage 或请求体的钱不会进服务端。
 *
 * 这里只放公开的结算规则（价格、上限、时长下限、幂等）。更细的作弊检测规则放私有仓库，
 * 通过 `JudgeContext.rules` 覆盖默认上限或在服务端额外拦截，不写进公开仓库。
 * 文档：docs/economy.md。
 */
import {NEWBIE_TOUR_MAX_TX, NEWBIE_TOUR_TOTAL, newbieTourReward} from './newbie-tour.ts'

export const ECONOMY_START_MONEY = 200
export const ECONOMY_MAX_MONEY = 99_999_999
/** 一次 settle 最多提交几笔。 */
export const SETTLE_BATCH_MAX = 32
/** 交易时间允许比服务端时钟早多久（离线补交）、晚多久（时钟偏差）。 */
export const SETTLE_PAST_MS = 7 * 86_400_000
export const SETTLE_FUTURE_MS = 5 * 60_000
/** 任务时长下限按直线距离 ÷ 这个速度估算（m/s，约 160 km/h，比游戏里任何载具都快）。 */
export const MAX_GROUND_SPEED_MPS = 45

/** 客户端可提交的交易种类（与 web/src/game/save.ts `LedgerTxRecord.kind` 一致）。 */
export const CLIENT_KINDS = ['purchase', 'reward', 'service', 'refund', 'fine'] as const
export type ClientKind = (typeof CLIENT_KINDS)[number]
/**
 * 只有服务端会写的种类：期初余额、管理员调整、冲正。
 * 历史流水里还有 `guest_merge`（IDOK-934 的游客合并，IDOK-1117 已删除，记录保留不回滚），新流水不再产生。
 */
export type ServerKind = 'opening' | 'adjust' | 'reversal'
export type LedgerKind = ClientKind | ServerKind

export interface SettleEvidence {
  /** 任务开始、结束的客户端时间（毫秒）。任务奖励必填。 */
  startedAt?: number
  finishedAt?: number
  /** 成就奖励：这一笔领取的成就 id（单领一个、一键领取一批），服务端按成就目录核对金额和是否领过。 */
  ids?: string[]
  /** 依赖时辰/天气的成就在联机时达成进度的见证（世界时刻、所在区县、当时天气），服务端按自己的时钟和区县天气核对。 */
  world?: WorldWitness[]
}

export interface WorldWitness {
  /** 成就 id（必须在这一笔的 ids 里）。 */
  id: string
  /** 世界时刻（客户端估算的服务端 epoch ms，global-time 的 worldNow）。 */
  ms: number
  /** 所在区县码（lib/weather-regions.json）。 */
  r?: string
  /** 当时渲染的天气。 */
  w?: 'clear' | 'mist' | 'rain'
}

/** 一笔最多带多少条见证。 */
export const EVIDENCE_WORLD_MAX = 64

/** 一笔成就奖励最多带多少个成就 id。 */
export const EVIDENCE_IDS_MAX = 200
const ID_RE = /^[\w.:-]{1,80}$/

export interface SettleTx {
  /** 幂等键，同一账号内唯一（存档里的 idempotencyKey）。 */
  key: string
  kind: ClientKind
  /** 客户端算出的金额变化，正数入账、负数扣款。 */
  delta: number
  /** `来源:引用`，如 `mission_delivery:noodle-01`、`fishing:sale`、`outfit_item:hat-01`。 */
  refId: string
  /** 客户端记账时间（毫秒）。 */
  at: number
  evidence?: SettleEvidence
}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v)
const KEY_RE = /^[\w.:\-]{1,160}$/
const REF_RE = /^[\w.:\-]{1,120}$/

/**
 * 把本地账本里的流水号 / refId 换成 settle 接受的字符（字母数字下划线和 `.:-`），其余字符换成 `_`。
 * 本地记账的 key 可能带坐标（如共享车位 `1234,-567`），原样提交会整笔被判格式错误。结果是确定的，服务端幂等不受影响。
 */
export function settleSafeId(id: string, max: number): string {
  return id.replace(/[^\w.:-]/g, '_').slice(0, max)
}

const WEATHERS = ['clear', 'mist', 'rain'] as const
const REGION_RE = /^\d{9}$/

/** 见证列表；格式不对返回 null（整批按格式错误拒绝）。 */
function parseWitnesses(raw: unknown): WorldWitness[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > EVIDENCE_WORLD_MAX) return null
  const out: WorldWitness[] = []
  for (const item of raw) {
    if (!isObj(item)) return null
    const {id, ms, r, w} = item
    if (typeof id !== 'string' || !ID_RE.test(id) || !isInt(ms) || ms <= 0) return null
    if (r !== undefined && (typeof r !== 'string' || !REGION_RE.test(r))) return null
    if (w !== undefined && !WEATHERS.includes(w as never)) return null
    out.push({id, ms, ...(r !== undefined ? {r: r as string} : {}), ...(w !== undefined ? {w: w as WorldWitness['w']} : {})})
  }
  return out
}

/** 解析 settle 请求体。返回交易列表，或第一处错误的原因。 */
export function parseSettleBatch(body: unknown): {ok: true; txs: SettleTx[]} | {ok: false; reason: string} {
  if (!isObj(body) || !Array.isArray(body.txs)) return {ok: false, reason: 'not_batch'}
  if (body.txs.length === 0 || body.txs.length > SETTLE_BATCH_MAX) return {ok: false, reason: 'batch_size'}
  const txs: SettleTx[] = []
  const seen = new Set<string>()
  for (const raw of body.txs) {
    if (!isObj(raw)) return {ok: false, reason: 'tx'}
    const {key, kind, delta, refId, at, evidence} = raw
    if (typeof key !== 'string' || !KEY_RE.test(key) || seen.has(key)) return {ok: false, reason: 'key'}
    if (!CLIENT_KINDS.includes(kind as ClientKind)) return {ok: false, reason: 'kind'}
    if (!isInt(delta) || delta === 0 || Math.abs(delta) > ECONOMY_MAX_MONEY) return {ok: false, reason: 'delta'}
    if (typeof refId !== 'string' || !REF_RE.test(refId)) return {ok: false, reason: 'ref'}
    if (!isInt(at) || at <= 0) return {ok: false, reason: 'at'}
    let ev: SettleEvidence | undefined
    if (evidence !== undefined) {
      if (!isObj(evidence)) return {ok: false, reason: 'evidence'}
      const {startedAt, finishedAt, ids, world} = evidence
      if ((startedAt !== undefined && !isInt(startedAt)) || (finishedAt !== undefined && !isInt(finishedAt))) return {ok: false, reason: 'evidence'}
      if (ids !== undefined && (!Array.isArray(ids) || ids.length === 0 || ids.length > EVIDENCE_IDS_MAX || !ids.every(id => typeof id === 'string' && ID_RE.test(id)))) return {ok: false, reason: 'evidence'}
      const witnesses = world === undefined ? undefined : parseWitnesses(world)
      if (witnesses === null) return {ok: false, reason: 'evidence'}
      ev = {startedAt: startedAt as number | undefined, finishedAt: finishedAt as number | undefined, ...(ids ? {ids: [...ids] as string[]} : {}),
        ...(witnesses ? {world: witnesses} : {})}
    }
    seen.add(key)
    txs.push({key, kind: kind as ClientKind, delta, refId, at, ...(ev ? {evidence: ev} : {})})
  }
  return {ok: true, txs}
}

/** `refId` 的来源前缀（第一个冒号之前）和其余部分。 */
export function splitRef(refId: string): {source: string; rest: string} {
  const i = refId.indexOf(':')
  return i < 0 ? {source: refId, rest: ''} : {source: refId.slice(0, i), rest: refId.slice(i + 1)}
}

/** 一类入账来源的上限：单笔、每个自然日（北京时间）、同一 refId 两笔之间的最短间隔。 */
export interface RewardRule {
  maxPerTx: number
  maxPerDay: number
  minGapMs?: number
  /** 同一 refId 一个账号只能入账一次（观景点赏金）。 */
  once?: true
  /** 超过单笔或当天剩余额度时按上限入账而不是整笔拒绝（棋牌：一局赢多少由牌局决定，封顶后照发）。 */
  clamp?: true
}

/**
 * 非任务表来源的入账规则，键为 `来源` 或 `来源:引用`（更具体的优先）。
 * 数值按现有玩法的单笔最大值留余量定，不改变正常玩家的收入；不在表里的正数来源一律拒绝。
 */
export const REWARD_RULES: Readonly<Record<string, RewardRule>> = {
  spot_bounty: {maxPerTx: 120, maxPerDay: 120 * 60, once: true},
  achievement: {maxPerTx: 20_000, maxPerDay: 50_000},
  fishing: {maxPerTx: 3_000, maxPerDay: 20_000},
  cards: {maxPerTx: 5_000, maxPerDay: 30_000, clamp: true},
  shared_ebike_compensation: {maxPerTx: 200, maxPerDay: 1_000, minGapMs: 10 * 60_000},
  'mission_errand:mixue_staff_shift': {maxPerTx: 180, maxPerDay: 180 * 30, minGapMs: 60_000},
  'mission_errand:traffic_duty_jiefang': {maxPerTx: 3_000, maxPerDay: 15_000, minGapMs: 60_000},
  // 解放西路金龍寨打油茶（docs/youcha.md）：客人付的钱进钱匣，至少隔 15 s 合一笔入账；一桌最多 3 碗 + 粑粑 + 打赏约 ¥47，单笔 ¥300 够两三桌。
  'mission_errand:youcha_jinlongzhai': {maxPerTx: 300, maxPerDay: 8_000, minGapMs: 15_000},
  // 乐群路桂火改装「炸街」：一趟 ≤ 90 s，最高档车王 ¥1500（web/src/mod-garage/street-show-score.ts）。
  'mission_errand:street_show': {maxPerTx: 1_500, maxPerDay: 12_000, minGapMs: 60_000},
  // 漓尚服饰街拍局：一组至少 60 秒，每 10 分 ¥1，高手一组封顶 ¥300；一天按 12 组算。
  'mission_errand:lishang_street_snap': {maxPerTx: 300, maxPerDay: 300 * 12, minGapMs: 60_000},
  // 三轮车摆摊（docs/stall.md）：钱箱收摊或每 3 分钟结一次，客户端两次结算至少隔 35 s。
  'mission_errand:stall_suanye': {maxPerTx: 800, maxPerDay: 6_000, minGapMs: 30_000},
  'mission_errand:stall_luosifen': {maxPerTx: 800, maxPerDay: 6_000, minGapMs: 30_000},
  'mission_errand:stall_bbq': {maxPerTx: 800, maxPerDay: 6_000, minGapMs: 30_000},
  // 新手带玩「桂林第一天」（docs/newbie-tour.md）：每个步骤 / 章节奖励每个账号一笔，金额按 lib/newbie-tour.ts 核对。
  newbie_tour: {maxPerTx: NEWBIE_TOUR_MAX_TX, maxPerDay: NEWBIE_TOUR_TOTAL, once: true},
}

/**
 * 调试 / 验收脚本造钱用的引用（`cards:debug`、`achievement:verify_fund` 等）。
 * 线上一律拒收；只有本地验收服务端显式开 `allowDebug`（GLOL_ECONOMY_DEBUG=1）才放行。
 */
export function isDebugRef(refId: string): boolean {
  return /(^|:)(debug|verify_fund)(:|$)/.test(refId)
}

/**
 * 客户端能发起退款的来源：饮品（做坏了退钱，web/src/drinks/hold/payment-core.ts）、
 * 三轮车押金（按时还车退回同一 refId 的押金，web/src/stall/rental/wallet.ts）；
 * 服装、车辆、称号、直升机票、牌局输掉的钱等都不能由客户端退款，服务端退款（如直升机未登机）直接记账。
 */
export const CLIENT_REFUND_SOURCES: readonly string[] = ['drink', 'trike_deposit']

/** 带目录价、服务端核价的购买来源（`来源:商品 id`）。其余购买（香烟、饮品、渔具、牌局）只核对余额。 */
export const PRICED_PURCHASE_SOURCES = ['outfit_item', 'outfit_preset', 'ebike_model', 'ebike_upgrade', 'ebike_visual', 'title'] as const

export function rewardRuleFor(refId: string, rules: Readonly<Record<string, RewardRule>> = REWARD_RULES): RewardRule | null {
  const {source, rest} = splitRef(refId)
  return rules[`${source}:${rest}`] ?? rules[source] ?? null
}

/** 排队时在最短间隔上多等的时间：两次提交的网络延迟不一样，卡着间隔交可能刚好差几毫秒被判太快。 */
const GAP_SLACK_MS = 2_000

/**
 * 客户端提交前按最短间隔排队：一笔奖励离同一 refId 上次提交不到 `minGapMs`，它和它后面的交易都留到下一轮
 * （同一批里的第二笔会被服务端判 TOO_SOON；后面的一起等是为了保持先后顺序，免得花钱的先于这笔进账被判余额不足）。
 * 返回这一轮能交的前几笔个数；`sentAt`（refId → 本机上次提交时间）同时记上这一轮要交的。
 */
export function gapReadyCount(
  txs: readonly Pick<SettleTx, 'kind' | 'refId'>[],
  sentAt: Map<string, number>,
  now: number,
  rules: Readonly<Record<string, RewardRule>> = REWARD_RULES,
): number {
  const next = new Map(sentAt)
  let n = 0
  for (; n < txs.length; n++) {
    const {kind, refId} = txs[n]
    const gap = kind === 'reward' ? rewardRuleFor(refId, rules)?.minGapMs : undefined
    if (!gap) continue
    const last = next.get(refId)
    if (last !== undefined && now - last < gap + GAP_SLACK_MS) break
    next.set(refId, now)
  }
  for (const [refId, at] of next) sentAt.set(refId, at)
  return n
}

/** 任务定义里结算要用到的字段（web/src/missions/*.json）。 */
export interface MissionLike {
  id: string
  line: 'noodle' | 'errand' | 'taxi' | 'race'
  steps: readonly {at: readonly [number, number]; timer?: number; meterM?: number}[]
  reward: number
  fullSoupBonus?: number
  repeatReward?: number
  repeatFullSoupBonus?: number
}

export const MISSION_SOURCES = ['mission_delivery', 'mission_errand', 'mission_taxi', 'mission_race', 'mission_first_clear'] as const
/** 骑手补贴倍数，与 web/src/game/commerce.ts `RIDER_BONUS_MULTIPLIER` 一致。 */
export const RIDER_BONUS = 1.3
/** 出租计价上限，与 web/src/game/missions.ts 每段 `maxMeters`、`maxSeconds` 一致。 */
export const TAXI_METER_SLACK = 1.3
export const TAXI_MIN_SPEED_MPS = 40 / 3.6

function pathMeters(m: MissionLike): number {
  let total = 0
  for (let i = 1; i < m.steps.length; i++) {
    const [x0, z0] = m.steps[i - 1].at, [x1, z1] = m.steps[i].at
    total += Math.hypot(x1 - x0, z1 - z0)
  }
  return total
}

/** 一次任务最多能拿多少（首通或重复）：基础 + 满汤奖励，米粉含骑手补贴，出租含计价器上限。 */
export function missionPayoutCap(m: MissionLike, firstClear: boolean): number {
  const base = firstClear ? m.reward : (m.repeatReward ?? Math.round(m.reward * (m.line === 'noodle' ? 0.55 : 0.45)))
  if (m.line === 'noodle') {
    const bonus = firstClear ? (m.fullSoupBonus ?? 0) : (m.repeatFullSoupBonus ?? Math.round((m.fullSoupBonus ?? 0) * 0.65))
    return Math.round((base + bonus) * RIDER_BONUS)
  }
  if (m.line === 'taxi') {
    // 计价：每米 0.08 元 + 每秒 0.1 元（web/src/game/missions.ts taxiFare）。客户端每段里程最多计登记里程的 1.3 倍，
    // 时间最多计这段里程按 40 km/h 走完的秒数；这里按同样的上限算，没登记里程的任务用直线 ×2。
    const registered = m.steps.reduce((s, st) => s + (st.meterM ?? 0), 0) || pathMeters(m) * 2
    const meters = registered * TAXI_METER_SLACK
    return base + Math.ceil(meters * 0.08 + (meters / TAXI_MIN_SPEED_MPS) * 0.1)
  }
  return base
}

/** 任务从开始到结束至少要多久（毫秒）：沿各步直线距离 ÷ 最高地面速度。 */
export function missionMinDurationMs(m: MissionLike): number {
  return Math.floor((pathMeters(m) / MAX_GROUND_SPEED_MPS) * 1000)
}

/** 北京时间自然日编号，用来按天累计上限。 */
export function shanghaiDay(ms: number): number {
  return Math.floor((ms + 8 * 3_600_000) / 86_400_000)
}

export type JudgeCode =
  | 'OK'
  | 'UNKNOWN_SOURCE'
  | 'KIND_MISMATCH'
  | 'OVER_TX_CAP'
  | 'OVER_DAY_CAP'
  | 'TOO_SOON'
  | 'ALREADY_CLAIMED'
  | 'TOO_FAST'
  | 'BAD_TIME'
  | 'NO_PURCHASE'
  | 'INSUFFICIENT_FUNDS'
  | 'PRICE_MISMATCH'
  | 'UNKNOWN_ITEM'

/** 服务端裁定一笔交易时需要的上下文，由服务端从数据库读出后传入。 */
export interface JudgeContext {
  now: number
  /** 当前权威余额。 */
  balance: number
  /** refId 指向任务表时传入任务定义。 */
  mission?: MissionLike | null
  /** 该账号是否已领过此任务的首通奖励。 */
  firstClearClaimed?: boolean
  /** 同一规则键今天已入账的总额。 */
  dayTotal?: number
  /** 同一 refId 上一次入账的服务端时间（毫秒）。 */
  lastAt?: number | null
  /** 同一 refId 是否已有入账（`once` 规则）。 */
  claimedBefore?: boolean
  /** 本地验收专用：接受 `isDebugRef` 引用。线上不传。 */
  allowDebug?: boolean
  /** 退款：同一 refId 已扣款总额减去已退款总额。 */
  refundable?: number
  /**
   * 购买：商品目录价。不传表示这类商品不核价；`null` 表示目录里没有这个商品。
   * 付得比目录价少的拒绝（`PRICE_MISMATCH`），多付的照实际扣。
   */
  listPrice?: number | null
  /**
   * 成就奖励：按成就目录算出的这一笔最多能领多少（`null` 表示有不存在或重复的成就 id），
   * 以及其中是否有已经领过的。不传表示服务端没有成就目录或客户端没带 id，只按 `REWARD_RULES.achievement` 封顶。
   */
  achievement?: {reward: number | null; claimed: boolean}
  /** 观景点赏金：打卡点 id 是否在景点表里。不传表示服务端没有景点表。 */
  spotKnown?: boolean
  /** 覆盖默认规则表（私有仓库可以收紧）。 */
  rules?: Readonly<Record<string, RewardRule>>
}

export type Judgement = {ok: true; delta: number} | {ok: false; code: Exclude<JudgeCode, 'OK'>}

/**
 * 裁定一笔交易，返回实际入账金额。规则：
 *  - 扣款（purchase/service/fine）：余额不够时罚款扣到 0，购买和服务拒绝；扣款不会让余额变多，只记账。
 *  - 退款：不能超过同一 refId 已扣、未退的金额。
 *  - 入账（reward）：任务按任务表算上限并检查用时；其它来源查 `REWARD_RULES`，不在表里一律拒绝。
 */
export function judgeTx(tx: SettleTx, ctx: JudgeContext): Judgement {
  if (tx.at > ctx.now + SETTLE_FUTURE_MS || tx.at < ctx.now - SETTLE_PAST_MS) return {ok: false, code: 'BAD_TIME'}
  if (tx.kind === 'purchase' || tx.kind === 'service' || tx.kind === 'fine') {
    if (tx.delta >= 0) return {ok: false, code: 'KIND_MISMATCH'}
    const cost = -tx.delta
    if (tx.kind === 'purchase' && ctx.listPrice !== undefined) {
      if (ctx.listPrice === null) return {ok: false, code: 'UNKNOWN_ITEM'}
      if (cost < ctx.listPrice) return {ok: false, code: 'PRICE_MISMATCH'}
    }
    if (cost <= ctx.balance) return {ok: true, delta: -cost}
    if (tx.kind === 'fine') return {ok: true, delta: -ctx.balance}
    return {ok: false, code: 'INSUFFICIENT_FUNDS'}
  }
  if (tx.delta <= 0) return {ok: false, code: 'KIND_MISMATCH'}
  if (isDebugRef(tx.refId) && !ctx.allowDebug) return {ok: false, code: 'UNKNOWN_SOURCE'}
  const room = ECONOMY_MAX_MONEY - ctx.balance
  if (tx.kind === 'refund') {
    if (!CLIENT_REFUND_SOURCES.includes(splitRef(tx.refId).source)) return {ok: false, code: 'NO_PURCHASE'}
    const refundable = ctx.refundable ?? 0
    if (refundable <= 0) return {ok: false, code: 'NO_PURCHASE'}
    if (tx.delta > refundable) return {ok: false, code: 'OVER_TX_CAP'}
    return {ok: true, delta: Math.min(tx.delta, room)}
  }
  const {source} = splitRef(tx.refId)
  if (ctx.mission && (MISSION_SOURCES as readonly string[]).includes(source)) {
    const firstClear = source === 'mission_first_clear'
    if (firstClear && ctx.firstClearClaimed) return {ok: false, code: 'ALREADY_CLAIMED'}
    if (tx.delta > missionPayoutCap(ctx.mission, firstClear)) return {ok: false, code: 'OVER_TX_CAP'}
    const {startedAt, finishedAt} = tx.evidence ?? {}
    if (startedAt === undefined || finishedAt === undefined || finishedAt < startedAt || finishedAt > tx.at + 60_000) return {ok: false, code: 'BAD_TIME'}
    if (finishedAt - startedAt < missionMinDurationMs(ctx.mission)) return {ok: false, code: 'TOO_FAST'}
    if (ctx.lastAt != null && ctx.now - ctx.lastAt < missionMinDurationMs(ctx.mission)) return {ok: false, code: 'TOO_SOON'}
    return {ok: true, delta: Math.min(tx.delta, room)}
  }
  const rule = rewardRuleFor(tx.refId, ctx.rules)
  if (!rule) return {ok: false, code: 'UNKNOWN_SOURCE'}
  if (source === 'spot_bounty' && ctx.spotKnown === false) return {ok: false, code: 'UNKNOWN_SOURCE'}
  if (source === 'newbie_tour') {
    const cap = newbieTourReward(splitRef(tx.refId).rest)
    if (cap === null) return {ok: false, code: 'UNKNOWN_SOURCE'}
    if (tx.delta > cap) return {ok: false, code: 'OVER_TX_CAP'}
  }
  if (source === 'achievement' && ctx.achievement) {
    if (ctx.achievement.reward === null) return {ok: false, code: 'UNKNOWN_SOURCE'}
    if (ctx.achievement.claimed) return {ok: false, code: 'ALREADY_CLAIMED'}
    if (tx.delta > ctx.achievement.reward) return {ok: false, code: 'OVER_TX_CAP'}
  }
  if (rule.once && ctx.claimedBefore) return {ok: false, code: 'ALREADY_CLAIMED'}
  if (rule.minGapMs && ctx.lastAt != null && ctx.now - ctx.lastAt < rule.minGapMs) return {ok: false, code: 'TOO_SOON'}
  const dayRoom = rule.maxPerDay - (ctx.dayTotal ?? 0)
  if (rule.clamp) {
    if (dayRoom <= 0) return {ok: false, code: 'OVER_DAY_CAP'}
    return {ok: true, delta: Math.min(tx.delta, rule.maxPerTx, dayRoom, room)}
  }
  if (tx.delta > rule.maxPerTx) return {ok: false, code: 'OVER_TX_CAP'}
  if (tx.delta > dayRoom) return {ok: false, code: 'OVER_DAY_CAP'}
  return {ok: true, delta: Math.min(tx.delta, room)}
}

/** 期初余额：现有云存档的 `money` 截到合法范围；没有游戏存档的账号按起始资金。 */
export function openingBalance(save: unknown): number {
  const money = isObj(save) ? save.money : undefined
  if (!isInt(money)) return ECONOMY_START_MONEY
  return Math.max(0, Math.min(ECONOMY_MAX_MONEY, money))
}
