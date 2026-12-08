/**
 * IDOK-644 R5 集印册（L0 · 纯逻辑 · 零 THREE / DOM，Node 单测）。
 *
 * - 印位全部来自各区 `LandSpec.stamps`（名字 = 片区卡原名 / 地标名，不造新文案）；朝向判定的目标点取同区
 *   `landmarks` 里 `id === stamp.landmark` 的占地中心，找不到时退回印位本身（只判半径）。
 * - 盖章条件：人在印位 `radiusM` 内，且相机视线或身体朝向落在指向地标的 ±STAMP_FACE_DEG 锥内，连续 STAMP_DWELL_S。
 * - 持久化：`localStorage['mld.stamps.v1']` = 已盖印 id 的 JSON 数组（按盖章先后）；存储不可用 / 抛错时退回内存，
 *   读到的脏数据（非数组、非字符串、重复）一律丢弃；写入前先合并存储里的现值，多标签页同开不互相覆盖。
 * - 会话态（驻留计时）离园时 `reset()` 清零，已盖的印不受影响。
 */
import { MLD_STAMP_STORAGE_KEY, type LandId, type LandSpec, type StampBook, type StampSpec } from '../core/types.ts'

/** 面朝地标的半角（度）：视线或身体朝向任一落在锥内即可。 */
export const STAMP_FACE_DEG = 50
/** 在印位里面朝地标停留这么久才盖（跑过半径边缘不误盖）。 */
export const STAMP_DWELL_S = 0.4
/** 离地标中心这么近时不再判朝向（站在地标脚下怎么转都算）。 */
export const STAMP_FACE_FREE_M = 1.5

export interface StampPoint {
  readonly spec: StampSpec
  /** 朝向判定的目标点（地标占地中心）。 */
  readonly target: readonly [number, number]
}

/** 盖章判定用的玩家位姿：yaw 是相机朝向（视线 (−sin, −cos)），heading 是身体朝向（(sin, cos)）。 */
export interface StampProbe {
  readonly x: number
  readonly z: number
  readonly yaw: number
  readonly heading: number
}

/** 存储接口（`window.localStorage` 的子集）。 */
export interface StampStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

/** 各区印位按片区声明顺序展开；同 id 只取第一枚。 */
export function stampPoints(specs: readonly LandSpec[]): StampPoint[] {
  const out: StampPoint[] = []
  const seen = new Set<string>()
  for (const land of specs) {
    for (const s of land.stamps) {
      if (seen.has(s.id)) continue
      seen.add(s.id)
      const lm = land.landmarks.find(l => l.id === s.landmark)
      out.push({ spec: s, target: lm ? [lm.site.x, lm.site.z] : [s.at[0], s.at[1]] })
    }
  }
  return out
}

/** 从 (px, pz) 沿单位方向 (dx, dz) 看，目标 (tx, tz) 是否在 ±halfDeg 锥内。 */
export function facing(px: number, pz: number, dx: number, dz: number, tx: number, tz: number, halfDeg = STAMP_FACE_DEG): boolean {
  const vx = tx - px
  const vz = tz - pz
  const d = Math.hypot(vx, vz)
  if (d < STAMP_FACE_FREE_M) return true
  return (vx * dx + vz * dz) / d >= Math.cos((halfDeg * Math.PI) / 180)
}

/** 玩家此刻在不在这枚印的盖章条件里（半径内 + 面朝地标）。 */
export function stampReady(p: StampProbe, pt: StampPoint): boolean {
  const { at, radiusM } = pt.spec
  if (Math.hypot(p.x - at[0], p.z - at[1]) > radiusM) return false
  const [tx, tz] = pt.target
  return (
    facing(p.x, p.z, -Math.sin(p.yaw), -Math.cos(p.yaw), tx, tz) ||
    facing(p.x, p.z, Math.sin(p.heading), Math.cos(p.heading), tx, tz)
  )
}

/** 解析存储值：只认字符串数组，去重保序；给了 known 就只留认识的 id。 */
export function parseStamps(raw: string | null | undefined, known?: ReadonlySet<string>): string[] {
  if (!raw) return []
  let v: unknown
  try {
    v = JSON.parse(raw)
  } catch {
    return []
  }
  if (!Array.isArray(v)) return []
  const out: string[] = []
  const seen = new Set<string>()
  for (const id of v) {
    if (typeof id !== 'string' || !id || seen.has(id)) continue
    if (known && !known.has(id)) continue
    seen.add(id)
    out.push(id)
  }
  return out
}

/** 浏览器里取 localStorage；隐私模式 / 被禁用时访问器本身会抛，统一退回 null（内存册）。 */
export function browserStampStorage(): StampStorage | null {
  try {
    const s = (globalThis as { localStorage?: StampStorage }).localStorage
    return s ?? null
  } catch {
    return null
  }
}

/**
 * 集印册：盖过的印持久化到 storage[key]。storage 为 null 或读写抛错时只记在内存（本次会话有效）。
 * 存储里不认识的 id（旧版本 / 别的片区改名）读时忽略、写时原样保留，免得降级版本把新印抹掉。
 */
export function createStampBook(storage: StampStorage | null, key: string = MLD_STAMP_STORAGE_KEY, known?: ReadonlySet<string>): StampBook {
  const read = (): string[] => {
    if (!storage) return []
    try {
      return parseStamps(storage.getItem(key))
    } catch {
      return []
    }
  }
  const mine: string[] = read()
  const has = (id: string) => mine.includes(id)
  return {
    has,
    collect(id) {
      if (!id || has(id) || (known && !known.has(id))) return false
      mine.push(id)
      if (storage) {
        // 合并别的标签页这期间写进去的，再追加本次。
        const merged = read()
        for (const m of mine) if (!merged.includes(m)) merged.push(m)
        for (const m of merged) if (!mine.includes(m)) mine.push(m)
        try {
          storage.setItem(key, JSON.stringify(merged))
        } catch {
          // 配额满 / 被禁用：内存里已记上，本次会话照常计数。
        }
      }
      return true
    },
    list() {
      return known ? mine.filter(id => known.has(id)) : mine.slice()
    },
  }
}

export interface StampProgress {
  readonly got: number
  readonly total: number
  readonly perLand: ReadonlyMap<LandId, { readonly got: number; readonly total: number }>
}

/** 册内进度（只计当前印位表里有的）。 */
export function stampProgress(points: readonly StampPoint[], book: StampBook): StampProgress {
  const perLand = new Map<LandId, { got: number; total: number }>()
  let got = 0
  for (const { spec } of points) {
    const row = perLand.get(spec.land) ?? { got: 0, total: 0 }
    row.total++
    if (book.has(spec.id)) {
      row.got++
      got++
    }
    perLand.set(spec.land, row)
  }
  return { got, total: points.length, perLand }
}

export interface StampTracker {
  /** 每帧调用；blocked（接驳 / 排队 / 乘坐 / 拍照中）时只清驻留计时。新盖到一枚返回其 spec。 */
  step(p: StampProbe, dt: number, blocked?: boolean): StampSpec | null
  /** 离园：清会话态（驻留计时），已盖的印保留。 */
  reset(): void
  progress(): StampProgress
  readonly points: readonly StampPoint[]
}

export function createStampTracker(points: readonly StampPoint[], book: StampBook): StampTracker {
  let dwellId: string | null = null
  let dwell = 0
  return {
    points,
    step(p, dt, blocked = false) {
      if (blocked) {
        dwellId = null
        dwell = 0
        return null
      }
      let hit: StampPoint | null = null
      for (const pt of points) {
        if (book.has(pt.spec.id)) continue
        if (stampReady(p, pt)) {
          hit = pt
          break
        }
      }
      if (!hit) {
        dwellId = null
        dwell = 0
        return null
      }
      if (hit.spec.id !== dwellId) {
        dwellId = hit.spec.id
        dwell = 0
      }
      dwell += Math.max(0, dt)
      if (dwell < STAMP_DWELL_S) return null
      dwellId = null
      dwell = 0
      return book.collect(hit.spec.id) ? hit.spec : null
    },
    reset() {
      dwellId = null
      dwell = 0
    },
    progress: () => stampProgress(points, book),
  }
}
