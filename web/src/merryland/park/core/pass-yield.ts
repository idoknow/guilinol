/**
 * 附加 pass 让预算（IDOK-644 R1b-7）：主画面是内容，太阳阴影与水面倒影是可伸缩的附加 pass。
 *
 * 帧压力护栏（park.ts FRAME_TARGET）只会收人群名额与远树距离，两者都在主画面里；阴影 pass 与倒影 pass
 * 没有任何杠杆。临水大视角（主画面本就重 + 整片湖面入镜 + 1.5 s 一次的阴影刷新帧）三者相加会顶穿 MLD_BUDGET，
 * 护栏压力早已顶满也压不回来。这里按硬红线逐级让位，主画面一个三角形都不动：
 *
 *   0 全量；
 *   1 阴影收近：投射者只收阴影框中心 SHADOW_REACH_NEAR 内的（远处桥块的影子大多落在不收影的水面上）；
 *   2 倒影去掉角色与地标中圈代理，保留天际线层与桥梁镜像（桥影是湖面最显眼的倒影）；
 *   3 倒影只画天际线层：天空、群峰剪影、远圈总表、驳岸、光晕（夜）；
 *   4 主画面峰值（R4 预算收尾）：附加 pass 已让到底仍超线时，收主画面里的峰值项（人群峰值上限等，由 park.ts 按 peakAt 接）。
 *     这些项按档回收时主画面会涨回来，所以 4 → 3 的回升估算要加上 PEAK_RESTORE_TRIS，免得刚升回去又顶穿红线。
 *
 * 判定口径 = 本帧主画面 + 本帧倒影 + 最近一次阴影 pass（按每帧都有阴影刷新的最坏帧算，免得 1.5 s 一跳）。
 * 超线立刻降一级；回升要求「高一级的估算」连续 PROMOTE_CALM_MS 低于红线 × PROMOTE_RATIO，且距上次换档 ≥ hold；
 * 刚回升 FLIP_MS 内又超线说明估算过时，hold 翻倍（封顶 HOLD_MAX_MS），防止在阈值附近来回跳。
 */

export interface PassCost {
  calls: number
  tris: number
}

export type YieldStage = 0 | 1 | 2 | 3 | 4
/** 倒影档：0 全量（REFLECT_LAYER）/ 1 天际线层 + 桥梁镜像 / 2 只天际线层。 */
export type MirrorLevel = 0 | 1 | 2

/** 阴影收近从这一级开始。 */
export const YIELD_SHADOW_NEAR = 1
/** 主画面峰值项从这一级开始收（附加 pass 已让到底）。 */
export const YIELD_PEAK: YieldStage = 4
export const YIELD_MAX: YieldStage = 4
/**
 * 4 → 3 回升时主画面估计涨回的三角形：带骨骼 NPC 每个约 1.3 万 △（桌面上限 2 个，取 1 个的量）+ 近圈名额放回
 * 约 0.9 万 △ + 阴影代理放回全量约 1 万 △。宁高勿低：高了只是晚一点回升，低了会刚升就超线来回跳。
 */
export const PEAK_RESTORE_TRIS = 32_000

/** 该级的阴影是否收近。 */
export function shadowNearAt(stage: YieldStage): boolean {
  return stage >= YIELD_SHADOW_NEAR
}

/** 该级的倒影档。 */
export function mirrorLevelAt(stage: YieldStage): MirrorLevel {
  return Math.min(2, Math.max(0, stage - 1)) as MirrorLevel
}

/** 该级是否收主画面峰值项。 */
export function peakAt(stage: YieldStage): boolean {
  return stage >= YIELD_PEAK
}

/** 判定线 = MLD_BUDGET × 该比例（留出主画面帧间波动的余量）。 */
export const YIELD_CAP_RATIO = 0.96
/** 回升：高一级的估算低于 MLD_BUDGET × 该比例。 */
export const PROMOTE_RATIO = 0.9
export const PROMOTE_CALM_MS = 1500
export const HOLD_MIN_MS = 2000
export const HOLD_MAX_MS = 16000
export const FLIP_MS = 1500

export interface YieldState {
  stage: YieldStage
  /** 上次换档时刻（ms）。 */
  changedAt: number
  /** 上次换档是不是回升。 */
  promoted: boolean
  /** 回升条件连续满足的起点（ms；< 0 = 当前不满足）。 */
  calmSince: number
  /** 回升冷却（ms）。 */
  hold: number
  /** 各倒影档最近一次实测（只在该档真的画了倒影时更新）。 */
  mirror: [PassCost, PassCost, PassCost]
  /** 阴影全距 / 收近最近一次实测（只在该距离真的画了阴影时更新）。 */
  shadow: [PassCost, PassCost]
}

export interface YieldSample {
  now: number
  /** 本帧主画面。 */
  main: PassCost
  /** 本帧倒影（门控没画 = 0）。 */
  mirror: PassCost
  mirrorDrawn: boolean
  /** 最近一次阴影 pass（当前投射距离下）；阴影关（入夜 / 移动档）时为 0。 */
  shadow: PassCost
  shadowOn: boolean
  /** 本帧是否刚画过阴影 pass（只有这时 shadow 是当前档的新鲜实测）。 */
  shadowFresh: boolean
}

const ZERO: PassCost = { calls: 0, tris: 0 }
const copy = (c: PassCost): PassCost => ({ calls: c.calls, tris: c.tris })

export function createYieldState(): YieldState {
  return {
    stage: 0,
    changedAt: -Infinity,
    promoted: false,
    calmSince: -1,
    hold: HOLD_MIN_MS,
    mirror: [copy(ZERO), copy(ZERO), copy(ZERO)],
    shadow: [copy(ZERO), copy(ZERO)],
  }
}

const sum = (a: PassCost, b: PassCost, c: PassCost): PassCost => ({ calls: a.calls + b.calls + c.calls, tris: a.tris + b.tris + c.tris })
const max = (a: PassCost, b: PassCost): PassCost => ({ calls: Math.max(a.calls, b.calls), tris: Math.max(a.tris, b.tris) })

/** 判定线：硬红线 × YIELD_CAP_RATIO。 */
export function yieldCap(budget: PassCost): PassCost {
  return { calls: Math.floor(budget.calls * YIELD_CAP_RATIO), tris: Math.floor(budget.tris * YIELD_CAP_RATIO) }
}

/** 本帧最坏帧（每帧都按有一次阴影刷新算）。 */
export function yieldFrame(x: YieldSample): PassCost {
  return sum(x.main, x.mirror, x.shadow)
}

/** 回到上一级（stage − 1）时的估算：变档的那个 pass 用该档最近一次实测（不低于当前实测）。 */
export function promoteEstimate(s: YieldState, x: YieldSample): PassCost {
  if (s.stage === 0) return yieldFrame(x)
  const up = (s.stage - 1) as YieldStage
  let mirror = x.mirror
  let shadow = x.shadow
  if (mirrorLevelAt(up) !== mirrorLevelAt(s.stage)) mirror = x.mirrorDrawn ? max(s.mirror[mirrorLevelAt(up)], x.mirror) : ZERO
  if (shadowNearAt(up) !== shadowNearAt(s.stage)) shadow = x.shadowOn ? max(s.shadow[0], x.shadow) : ZERO
  const est = sum(x.main, mirror, shadow)
  if (peakAt(s.stage) && !peakAt(up)) est.tris += PEAK_RESTORE_TRIS
  return est
}

/** 推进一帧；返回是否换档（调用方据此改阴影投射距离 / 倒影档）。budget = 该档 MLD_BUDGET。 */
export function stepYield(s: YieldState, x: YieldSample, budget: PassCost): boolean {
  if (x.mirrorDrawn) s.mirror[mirrorLevelAt(s.stage)] = copy(x.mirror)
  if (x.shadowOn && x.shadowFresh) s.shadow[shadowNearAt(s.stage) ? 1 : 0] = copy(x.shadow)
  const cap = yieldCap(budget)
  const frame = yieldFrame(x)
  if (s.stage < YIELD_MAX && (frame.calls > cap.calls || frame.tris > cap.tris)) {
    s.hold = s.promoted && x.now - s.changedAt < FLIP_MS ? Math.min(HOLD_MAX_MS, s.hold * 2) : HOLD_MIN_MS
    s.stage = (s.stage + 1) as YieldStage
    s.changedAt = x.now
    s.promoted = false
    s.calmSince = -1
    return true
  }
  if (s.stage === 0) return false
  const est = promoteEstimate(s, x)
  if (est.calls > budget.calls * PROMOTE_RATIO || est.tris > budget.tris * PROMOTE_RATIO) {
    s.calmSince = -1
    return false
  }
  if (s.calmSince < 0) s.calmSince = x.now
  if (x.now - s.calmSince < PROMOTE_CALM_MS || x.now - s.changedAt < s.hold) return false
  s.stage = (s.stage - 1) as YieldStage
  s.changedAt = x.now
  s.promoted = true
  s.calmSince = -1
  return true
}
