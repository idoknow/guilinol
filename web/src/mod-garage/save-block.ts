/** 「炸街」存档块：只存战绩（最高分、趟数），奖金走主存档的 money + 钱包流水。 */

export interface StreetShowSave {
  version: 1
  /** 历史最高分。 */
  best: number
  /** 最高分那趟的车型 id（空串 = 还没跑过）。 */
  bestModel: string
  /** 跑完的趟数。 */
  plays: number
  lastAt: number
}

export function emptyStreetShow(): StreetShowSave {
  return {version: 1, best: 0, bestModel: '', plays: 0, lastAt: 0}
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
  out.bestModel = typeof d.bestModel === 'string' && /^[a-z0-9_]{1,40}$/.test(d.bestModel) ? d.bestModel : ''
  return out
}

/** 云合并：只增不减。 */
export function mergeStreetShow(local: StreetShowSave, cloud: StreetShowSave): StreetShowSave {
  const top = local.best >= cloud.best ? local : cloud
  return {
    version: 1,
    best: top.best,
    bestModel: top.bestModel,
    plays: Math.max(local.plays, cloud.plays),
    lastAt: Math.max(local.lastAt, cloud.lastAt),
  }
}

/** 记一趟：返回是否破了纪录。 */
export function recordShow(block: StreetShowSave, score: number, modelId: string, at: number): boolean {
  const s = count(Math.round(score))
  block.plays += 1
  block.lastAt = Math.max(block.lastAt, count(at))
  if (s <= block.best) return false
  block.best = s
  block.bestModel = modelId
  return true
}
