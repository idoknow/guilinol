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
 *   5 错帧 + 远处设施细节（IDOK-644 fix3，湖岸北岸朝湖两视角 4 级仍 289–299k）：阴影刷新帧不重画倒影（倒影贴图沿用上一帧，
 *     只差一帧的相机位移），最坏帧从「主 + 倒影 + 阴影」降到「主 + max(倒影, 阴影)」；乘坐设施细节件（userData.mldRide）
 *     只画 RIDE_PEAK_SHOW_M 以内的（park.ts）。5 → 4 的回升估算加回本帧实际收起的设施细节件（YieldSample.held）。
 *
 * 起步：传送 / 机位从 0 级重新判定；进园（park.ts warm）直接从最高级起步（createEntryYieldState），再逐级回升。
 *
 * 判定口径 = 本帧主画面 + 本帧倒影 + 最近一次阴影 pass（按每帧都有阴影刷新的最坏帧算，免得 1.5 s 一跳）。
 * 超线立刻降一级；回升要求「高一级的估算」连续 PROMOTE_CALM_MS 低于红线 × PROMOTE_RATIO，且距上次换档 ≥ hold；
 * 刚回升 FLIP_MS 内又超线说明估算过时，hold 翻倍（封顶 HOLD_MAX_MS），防止在阈值附近来回跳。
 */

export interface PassCost {
  calls: number
  tris: number
}

export type YieldStage = 0 | 1 | 2 | 3 | 4 | 5
/** 倒影档：0 全量（REFLECT_LAYER）/ 1 天际线层 + 桥梁镜像 / 2 只天际线层。 */
export type MirrorLevel = 0 | 1 | 2

/** 阴影收近从这一级开始。 */
export const YIELD_SHADOW_NEAR = 1
/** 主画面峰值项从这一级开始收（附加 pass 已让到底）。 */
export const YIELD_PEAK: YieldStage = 4
/** 错帧（阴影刷新帧不重画倒影）+ 远处设施细节件不画从这一级开始。 */
export const YIELD_SPLIT: YieldStage = 5
export const YIELD_MAX: YieldStage = 5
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

/** 该级是否错帧：阴影刷新帧不重画倒影，同时收远处设施细节件。 */
export function splitAt(stage: YieldStage): boolean {
  return stage >= YIELD_SPLIT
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
  /** 错帧档：本帧因阴影刷新没重画倒影（沿用上一帧贴图），估算按该档最近一次倒影实测算。 */
  mirrorHeld?: boolean
  /** 错帧档：本帧因距离收起的设施细节件（回到 4 级会重新画）。 */
  held?: PassCost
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

/**
 * 进园起步档（IDOK-644 fix3）：入园第一帧之前没有任何实测，旧做法从 0 级起逐帧超线再升级，
 * 正门落点前两帧读到 87 DC / 301k（0 级、1 级各一帧）。进园改为直接从最高级起步，再按常规回升逻辑逐级放开。
 *
 * 起步时各档倒影 / 阴影都还没测过，回升估算若拿 0 去比，会低估高一级的附加 pass、刚升就超线。
 * 这里先填一组「宁高勿低」的种子值（取湖岸 388 视角扫描里各档的最大实测再上浮），某一档真的画过一次后即被实测覆盖。
 * 种子偏高的代价只是回升晚一点；偏低才会刚升就超线、来回跳。
 */
export const ENTRY_SEED_MIRROR: readonly [PassCost, PassCost, PassCost] = [
  { calls: 10, tris: 48_000 },
  { calls: 4, tris: 30_000 },
  { calls: 3, tris: 22_000 },
]
export const ENTRY_SEED_SHADOW: readonly [PassCost, PassCost] = [
  { calls: 10, tris: 28_000 },
  { calls: 9, tris: 20_000 },
]

/** 进园起步状态：最高级、刚换档（hold 从此刻起算），未测的档位用种子值。 */
export function createEntryYieldState(now: number): YieldState {
  const s = createYieldState()
  s.stage = YIELD_MAX
  s.changedAt = now
  s.mirror = [copy(ENTRY_SEED_MIRROR[0]), copy(ENTRY_SEED_MIRROR[1]), copy(ENTRY_SEED_MIRROR[2])]
  s.shadow = [copy(ENTRY_SEED_SHADOW[0]), copy(ENTRY_SEED_SHADOW[1])]
  return s
}

const sum = (a: PassCost, b: PassCost, c: PassCost): PassCost => ({ calls: a.calls + b.calls + c.calls, tris: a.tris + b.tris + c.tris })
const max = (a: PassCost, b: PassCost): PassCost => ({ calls: Math.max(a.calls, b.calls), tris: Math.max(a.tris, b.tris) })
const add = (a: PassCost, b: PassCost): PassCost => ({ calls: a.calls + b.calls, tris: a.tris + b.tris })

/** 本帧倒影读数：错帧沿用上一帧倒影贴图时按该档最近一次实测算（下一帧照常会画）。 */
function mirrorOf(s: YieldState, x: YieldSample): PassCost {
  if (x.mirrorDrawn) return x.mirror
  return x.mirrorHeld ? s.mirror[mirrorLevelAt(s.stage)] : ZERO
}

/** 某一级的最坏帧：错帧档阴影刷新帧不画倒影，最坏帧 = 主 + max(倒影, 阴影)；其余 = 三者相加。 */
function frameAt(stage: YieldStage, main: PassCost, mirror: PassCost, shadow: PassCost): PassCost {
  return splitAt(stage) ? add(main, max(mirror, shadow)) : sum(main, mirror, shadow)
}

/** 判定线：硬红线 × YIELD_CAP_RATIO。 */
export function yieldCap(budget: PassCost): PassCost {
  return { calls: Math.floor(budget.calls * YIELD_CAP_RATIO), tris: Math.floor(budget.tris * YIELD_CAP_RATIO) }
}

/** 本帧最坏帧（每帧都按有一次阴影刷新算）。传入 s 时按当前档口径（错帧、沿用的倒影）。 */
export function yieldFrame(x: YieldSample, s?: YieldState): PassCost {
  if (!s) return sum(x.main, x.mirror, x.shadow)
  return frameAt(s.stage, x.main, mirrorOf(s, x), x.shadow)
}

/** 回到上一级（stage − 1）时的估算：变档的那个 pass 用该档最近一次实测（不低于当前实测）。 */
export function promoteEstimate(s: YieldState, x: YieldSample): PassCost {
  if (s.stage === 0) return yieldFrame(x, s)
  const up = (s.stage - 1) as YieldStage
  let mirror = mirrorOf(s, x)
  let shadow = x.shadow
  if (mirrorLevelAt(up) !== mirrorLevelAt(s.stage)) mirror = x.mirrorDrawn ? max(s.mirror[mirrorLevelAt(up)], x.mirror) : ZERO
  if (shadowNearAt(up) !== shadowNearAt(s.stage)) shadow = x.shadowOn ? max(s.shadow[0], x.shadow) : ZERO
  const est = frameAt(up, x.main, mirror, shadow)
  if (peakAt(s.stage) && !peakAt(up)) est.tris += PEAK_RESTORE_TRIS
  if (splitAt(s.stage) && !splitAt(up) && x.held) {
    est.calls += x.held.calls
    est.tris += x.held.tris
  }
  return est
}

/** 推进一帧；返回是否换档（调用方据此改阴影投射距离 / 倒影档）。budget = 该档 MLD_BUDGET。 */
export function stepYield(s: YieldState, x: YieldSample, budget: PassCost): boolean {
  if (x.mirrorDrawn) s.mirror[mirrorLevelAt(s.stage)] = copy(x.mirror)
  if (x.shadowOn && x.shadowFresh) s.shadow[shadowNearAt(s.stage) ? 1 : 0] = copy(x.shadow)
  const cap = yieldCap(budget)
  const frame = yieldFrame(x, s)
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
