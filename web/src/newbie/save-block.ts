/**
 * 新手带玩存档块（`newbieTour`）：桂林第一天任务链走到哪、哪些步骤做完了、哪些跳过了。
 *
 * 没有这个块 = 没开过任务链。新角色在机场引导走完后写入（state 'active'）；老玩家从 L 互动菜单「新手任务」手动开。
 * 合并只往前走：完成取并集；跳过的去掉已完成的；状态 'done' 优先（并集已含全部步骤也算 done），其余取后改的一端。
 */
import {TOUR_STEPS} from '../../../lib/newbie-tour'

export type TourState = 'active' | 'done' | 'off'

export interface TourSave {
  version: 1
  /** active = 进行中；done = 全部走完；off = 玩家关掉了引导（清单仍可从 L 菜单打开接着做） */
  state: TourState
  /** state 最后一次改动的时间（ms），两端都不是 done 时取后改的 */
  stateAt: number
  /** 已完成的步骤 id 与已领的章节奖励 `chapter.<章>`（有奖励的已发奖） */
  done: string[]
  /** 跳过的步骤 id：只读旧存档（早期版本可逐步跳过），现在任务链强制顺序，不再写入 */
  skipped: string[]
  /** 开链时间（ms），只用于排查 */
  since: number
}

/** 单个列表最多存这么多条：任务链本身不到 60 条（步骤 + 章节），留余量也挡住坏数据撑爆存档。 */
export const TOUR_LIST_MAX = 160
const ID_RE = /^[a-z0-9_.:-]{1,48}$/

export function newTourBlock(now: number): TourSave {
  return {version: 1, state: 'active', stateAt: now, done: [], skipped: [], since: now}
}

const ids = (raw: unknown): string[] => {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  for (const v of raw)
    if (typeof v === 'string' && ID_RE.test(v) && !out.includes(v) && out.length < TOUR_LIST_MAX) out.push(v)
  return out
}
const time = (v: unknown) => (typeof v === 'number' && Number.isSafeInteger(v) && v > 0 ? v : 0)

export function readTour(raw: unknown): TourSave | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const data = raw as Partial<Record<keyof TourSave, unknown>>
  const state: TourState = data.state === 'done' ? 'done' : data.state === 'off' ? 'off' : 'active'
  const done = ids(data.done)
  return {
    version: 1,
    state,
    stateAt: time(data.stateAt),
    done,
    skipped: ids(data.skipped).filter(id => !done.includes(id)),
    since: time(data.since),
  }
}

const union = (a: readonly string[], b: readonly string[]) => [...new Set([...a, ...b])].slice(0, TOUR_LIST_MAX)

export function mergeTour(a: unknown, b: unknown): TourSave | undefined {
  const x = readTour(a),
    y = readTour(b)
  if (!x || !y) return x ?? y
  const done = union(x.done, y.done)
  const later = y.stateAt > x.stateAt ? y : x
  // 两端各缺一步（等门时绕过的步骤在另一台设备上做了）：并集齐了也算走完
  const all = TOUR_STEPS.every(s => done.includes(s.id))
  const state: TourState = all || x.state === 'done' || y.state === 'done' ? 'done' : later.state
  return {
    version: 1,
    state,
    stateAt: Math.max(x.stateAt, y.stateAt),
    done,
    skipped: union(x.skipped, y.skipped).filter(id => !done.includes(id)),
    since: Math.min(x.since || y.since, y.since || x.since),
  }
}
