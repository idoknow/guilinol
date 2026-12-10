/**
 * 联机成就见证：依赖时辰 / 区县天气的成就（catalog.ts 的 WORLD_CONDITIONS）在联机时涨进度，就记一条
 * 「世界时刻 + 所在区县 + 当时天气」。领奖时随结算证据（evidence.world）交给服务端，服务端按自己的时钟、
 * 联机会话和区县天气历史核对，对不上就拒绝入账（docs/world-time.md「联机反作弊」）。
 *
 * 只存在本机 localStorage（不进存档）：每个成就留最近 8 条，30 天前的丢掉。
 */
import type {WorldWitness} from '../../../lib/economy'
import {EVIDENCE_WORLD_MAX} from '../../../lib/economy'
import {worldNow} from '../global-time'
import {mpOnline} from '../ui/mp-pref'
import {currentRegion} from '../world-weather'
import {WORLD_CONDITIONS} from './catalog'

const KEY = 'glol.achievements.world'
const PER_ID = 8
const KEEP_MS = 30 * 86_400_000
/** 连续累计的进度（夜间驾驶/飞行）一个成就 15 秒最多记一条。 */
const THROTTLE_MS = 15_000

type Store = Record<string, WorldWitness[]>
const lastAt = new Map<string, number>()

function read(): Store {
  try {
    const raw = localStorage.getItem(KEY)
    const value = raw ? JSON.parse(raw) : {}
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Store) : {}
  } catch {
    return {}
  }
}

function write(store: Store) {
  try {
    localStorage.setItem(KEY, JSON.stringify(store))
  } catch {}
}

/** 记一条见证；不在联机、不是依赖时辰/天气的成就时什么都不做。 */
export function recordWorldWitness(id: string, weather?: WorldWitness['w']) {
  if (!WORLD_CONDITIONS[id] || !mpOnline() || typeof localStorage === 'undefined') return
  const ms = Math.round(worldNow())
  if (ms - (lastAt.get(id) ?? -Infinity) < THROTTLE_MS) return
  lastAt.set(id, ms)
  const store = read()
  const region = currentRegion()?.code
  const list = (store[id] ?? []).filter(w => w && Number.isFinite(w.ms) && ms - w.ms < KEEP_MS)
  list.push({id, ms, ...(region ? {r: region} : {}), ...(weather ? {w: weather} : {})})
  store[id] = list.slice(-PER_ID)
  write(store)
}

/** 领奖时带上的见证：只给这一笔里依赖时辰/天气、且有联机见证的成就。 */
export function worldWitnessesFor(ids: readonly string[]): WorldWitness[] {
  if (typeof localStorage === 'undefined') return []
  const store = read()
  const out: WorldWitness[] = []
  for (const id of ids) {
    if (!WORLD_CONDITIONS[id]) continue
    for (const witness of store[id] ?? []) {
      if (out.length >= EVIDENCE_WORLD_MAX) return out
      out.push(witness)
    }
  }
  return out
}
