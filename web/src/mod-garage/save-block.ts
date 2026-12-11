/** 「炸街」存档块：战绩（最高分、趟数）和领奖记录（核服务端间隔与日上限用）；奖金本身走主存档的 money + 钱包流水。 */

export interface StreetShowSave {
  version: 1
  /** 历史最高分。 */
  best: number
  /** 最高分那趟的车型 id（空串 = 还没跑过）。 */
  bestModel: string
  /** 跑完的趟数。 */
  plays: number
  lastAt: number
  /** 最后一笔奖金的时间。 */
  paidAt: number
  /** `paidToday` 属于哪一天（北京时间日序号，`showDay`）。 */
  paidDay: number
  /** 当天已领奖金。 */
  paidToday: number
}

export function emptyStreetShow(): StreetShowSave {
  return {version: 1, best: 0, bestModel: '', plays: 0, lastAt: 0, paidAt: 0, paidDay: 0, paidToday: 0}
}

const count = (v: unknown): number => (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : 0)

/** 旧存档 / 云档没有这个块时给全零；坏字段逐项清洗。 */
export function readStreetShow(raw: unknown): StreetShowSave {
  const out = emptyStreetShow()
  if (!raw || typeof raw !== 'object') return out
  const d = raw as Partial<StreetShowSave>
  out.best = count(d.best)
  out.plays = count(d.plays)
  out.lastAt = count(d.lastAt)
  out.paidAt = count(d.paidAt)
  out.paidDay = count(d.paidDay)
  out.paidToday = count(d.paidToday)
  out.bestModel = typeof d.bestModel === 'string' && /^[a-z0-9_]{1,40}$/.test(d.bestModel) ? d.bestModel : ''
  return out
}

/** 云合并：只增不减。领奖记录里比 `now` 还新的（调过系统时钟）先丢掉，免得卡住今天的冷却和额度。 */
export function mergeStreetShow(local: StreetShowSave, cloud: StreetShowSave, now = Date.now()): StreetShowSave {
  const top = local.best >= cloud.best ? local : cloud
  const today = showDay(now)
  const at = (b: StreetShowSave) => (b.paidAt <= now ? b.paidAt : 0)
  const day = (b: StreetShowSave) => (b.paidDay <= today ? b.paidDay : 0)
  const l = day(local),
    c = day(cloud)
  return {
    version: 1,
    best: top.best,
    bestModel: top.bestModel,
    plays: Math.max(local.plays, cloud.plays),
    lastAt: Math.max(local.lastAt, cloud.lastAt),
    paidAt: Math.max(at(local), at(cloud)),
    paidDay: Math.max(l, c),
    paidToday: Math.max(l && l >= c ? local.paidToday : 0, c && c >= l ? cloud.paidToday : 0),
  }
}

/** 北京时间日序号，和服务端按上海日界算日上限同一算法。 */
export const showDay = (at: number): number => Math.floor((at + 8 * 3_600_000) / 86_400_000)

export interface ShowPayRule {
  maxPerTx: number
  maxPerDay: number
  minGapMs?: number
}

/** `pay` 这趟实发；`waitMs` > 0 = 离上一笔太近；`full` = 今天领满。 */
export interface ShowQuote {
  pay: number
  waitMs: number
  full: boolean
}

/**
 * 这趟能领多少：先看当日余量（不足整档按余量发），再看离上一笔的间隔（多留 `slackMs` 抵同步延迟）。
 * 只读存档块（钱包流水只留最近 64 笔，不能靠它算当日已领）。比 `now` 还新的 `paidAt`（调过系统时钟）不算间隔。
 */
export function showPayable(
  block: StreetShowSave,
  amount: number,
  now: number,
  rule: ShowPayRule,
  slackMs = 1500,
): ShowQuote {
  const last = block.paidAt <= now ? block.paidAt : 0
  const paid = block.paidDay === showDay(now) ? block.paidToday : 0
  const room = Math.min(rule.maxPerTx, rule.maxPerDay - paid)
  if (room <= 0) return {pay: 0, waitMs: 0, full: true}
  const gap = rule.minGapMs ? rule.minGapMs + slackMs : 0
  const waitMs = last > 0 && gap > 0 ? Math.max(0, gap - (now - last)) : 0
  if (waitMs > 0) return {pay: 0, waitMs, full: false}
  return {pay: Math.max(0, Math.min(amount, room)), waitMs: 0, full: false}
}

/** 记一趟（`paid` = 这趟实发奖金）：返回是否破了纪录。 */
export function recordShow(block: StreetShowSave, score: number, modelId: string, at: number, paid = 0): boolean {
  const s = count(Math.round(score))
  block.plays += 1
  block.lastAt = Math.max(block.lastAt, count(at))
  if (paid > 0) {
    const day = showDay(at)
    if (block.paidDay !== day) {
      block.paidDay = day
      block.paidToday = 0
    }
    block.paidToday += count(Math.round(paid))
    // 直接覆盖：调过系统时钟留下的未来时间要被真实时间冲掉
    block.paidAt = count(at)
  }
  if (s <= block.best) return false
  block.best = s
  block.bestModel = modelId
  return true
}
