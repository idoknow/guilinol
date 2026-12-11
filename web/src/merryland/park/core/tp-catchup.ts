/**
 * 传送后分帧收敛（12-09 D）：传送是画面断点。旧版落地时同步收敛三圈，再加上落点各系统首帧懒建
 * （草地格、设施插件特效、人群远档）全挤在传送后 1–3 帧，实测单帧 160–460 ms。
 *
 * 现在：
 * - 落地：`land()` 让流式器按新视点瞬时重判（已建好的档直接切，没建好的旧件顶着：主体不消失、不悬空），
 *   只在 `firstMs` 内按优先级（近圈 / 近处 / 视线前方先）补建；
 * - 追赶：之后每帧流式预算从默认值提到 `catchMs`，直到作业清零；追赶期件到即切、不走 dither 交叉淡入
 *   （传送是画面断点，淡入只会让落地头两帧多编一批 dither 着色器，实测多 ~75 ms）；
 * - 错帧：草地 / 设施插件 / 人群三个落点首帧懒建的重系统，各自推迟到传送后第 1 / 2 / 3 帧再跑，
 *   不和落地、彼此挤同一帧（推迟的那一两帧只少更新一次，不藏任何主体）。
 * - `?verify` 不走这里：验收要同步收敛后的确定画面，`land()` 返回 false，调用方照旧同步 settle；`?mldTp=0` 同样关掉（A/B 量测对照）。
 *
 * 不起动画循环：帧由主循环经 park.step 推进（`budget()` 每帧调用一次即记一帧）。
 */
import type {MldTier, StreamView} from './types.ts'

/** 传送后错帧再跑的重系统。 */
export type TpSlot = 'grass' | 'mods' | 'crowd'

/** 各重系统传送后第几帧恢复（1 = 落地后第一个 step）。 */
export const TP_SLOT_FRAME: Readonly<Record<TpSlot, number>> = {grass: 1, mods: 2, crowd: 3}

/** 分档预算（ms）：firstMs 落地同步那一下；catchMs 之后每帧追赶。 */
export const TP_CATCHUP_MS: Readonly<Record<MldTier, {readonly firstMs: number; readonly catchMs: number}>> = {
  desktop: {firstMs: 24, catchMs: 18},
  mobile: {firstMs: 16, catchMs: 12},
}

/** 追赶最多持续的帧数（防病态作业永不清零时一直占大预算）；到点回默认预算，剩余作业照常慢慢建。 */
export const TP_MAX_FRAMES = 240

export interface TpCatchupStats {
  readonly active: boolean
  readonly frame: number
  readonly pending: number
  readonly lands: number
  /** 最近一次落地同步补建耗时（ms）。 */
  readonly landMs: number
  /** 最近一次追赶持续帧数（结束时记）。 */
  readonly lastFrames: number
}

export interface TpCatchup {
  readonly enabled: boolean
  readonly active: boolean
  /** 落地：瞬时重判 + firstMs 内补建，进入追赶。返回 false = 未启用（?verify），调用方应同步 settle。 */
  land(view: StreamView): boolean
  /** 本帧流式预算（每个 step 调用一次，兼记帧）。 */
  budget(base: number): number
  /** 报告本帧 pump 后剩余作业数；清零且错帧都放行后结束追赶。 */
  pumped(pending: number): void
  /** 该重系统本帧是否放行。 */
  allow(slot: TpSlot): boolean
  stats(): TpCatchupStats
}

export interface TpCatchupOptions {
  readonly tier: MldTier
  readonly enabled: boolean
  /** 瞬时重判 + 在 ms 内补建，返回剩余作业数（ParkStreamer.retarget）。 */
  readonly retarget: (view: StreamView, ms: number) => number
  readonly now?: () => number
  readonly firstMs?: number
  readonly catchMs?: number
  readonly maxFrames?: number
}

const LAST_SLOT_FRAME = Math.max(...Object.values(TP_SLOT_FRAME))

export function createTpCatchup(o: TpCatchupOptions): TpCatchup {
  const ms = TP_CATCHUP_MS[o.tier]
  const firstMs = o.firstMs ?? ms.firstMs
  const catchMs = o.catchMs ?? ms.catchMs
  const maxFrames = o.maxFrames ?? TP_MAX_FRAMES
  const now = o.now ?? (() => performance.now())
  let active = false
  let frame = 0
  let pending = 0
  let lands = 0
  let landMs = 0
  let lastFrames = 0

  const finish = () => {
    active = false
    lastFrames = frame
  }

  return {
    enabled: o.enabled,
    get active() {
      return active
    },
    land(view) {
      if (!o.enabled) return false
      const t0 = now()
      pending = o.retarget(view, firstMs)
      landMs = now() - t0
      lands++
      active = true
      frame = 0
      return true
    },
    budget(base) {
      if (!active) return base
      frame++
      return Math.max(base, catchMs)
    },
    pumped(n) {
      if (!active) return
      pending = n
      if ((n === 0 && frame >= LAST_SLOT_FRAME) || frame >= maxFrames) finish()
    },
    allow(slot) {
      return !active || frame >= TP_SLOT_FRAME[slot]
    },
    stats() {
      return {active, frame, pending, lands, landMs: Math.round(landMs * 10) / 10, lastFrames}
    },
  }
}
