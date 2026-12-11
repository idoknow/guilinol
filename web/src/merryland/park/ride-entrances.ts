/**
 * 项目入口 = 现场排队牌坊中心，一份数据两种索引：项目 id（F 入队，ride-session）、contract 选址键（小地图 / 导览图入口墨点）。
 * core/park.ts 排完迷宫调 registerArches 一次；小地图 createParkMap 缺省读 rideEntrances()。纯数据，零 three。
 */
import type {AttractionSpec} from './core/types.ts'
import type {MazePlan} from './dress/queue-maze.ts'
import type {XZ} from './survey.ts'

let bySite: ReadonlyMap<string, XZ> = new Map()

/** 登记本园牌坊（选址键 → 中心），返回项目 id → 中心。 */
export function registerArches(
  plans: ReadonlyMap<string, MazePlan>,
  attractions: readonly AttractionSpec[],
): ReadonlyMap<string, XZ> {
  const byId = new Map<string, XZ>()
  for (const m of plans.values()) byId.set(m.id, [m.arch.x, m.arch.z])
  const site = new Map<string, XZ>()
  for (const a of attractions) {
    const p = byId.get(a.id)
    if (a.site && p) site.set(a.site, p)
  }
  bySite = site
  return byId
}

/** 选址键 → 现场牌坊中心（还没建园 = 空表）。 */
export function rideEntrances(): ReadonlyMap<string, XZ> {
  return bySite
}
