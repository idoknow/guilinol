// 魔术城堡整场节目单（纯逻辑，无 three）：入座 → 空手出鸽 → 三帽藏鸽（3 → 4 → 5 顶）→ 飞牌喊停 → 悬浮穿环 → 大变活人 → 散场。
// 五个戏法、三种玩法：藏鸽靠眼力跟帽、飞牌靠反应喊停、穿环靠按住松开控高度；出鸽和大变活人是开场、压轴的看点。
// 一场约 76 s（玩家与 NPC 同一口径，flow.rideS = showSeconds）。各幕规则在 act-*.ts，这里只排先后、算成绩、摆魔术师站位。
import { cardSeconds } from './act-card.ts'
import { DOVE_ROUNDS, doveSeconds } from './act-dove.ts'
import { floatSeconds } from './act-float.ts'
import { VANISH, vanishSeconds } from './act-vanish.ts'
import { HIT_TICKETS, PERFECT_BONUS, clamp01, lerp, magician, smooth, walkSeconds } from './stage.ts'

export type ActId = 'walk' | 'dove' | 'card' | 'float' | 'vanish' | 'out'
export interface Act {
  readonly id: ActId
  readonly from: number
  readonly to: number
}

const LENGTHS: readonly (readonly [ActId, number])[] = [
  ['walk', walkSeconds],
  ['dove', doveSeconds],
  ['card', cardSeconds],
  ['float', floatSeconds],
  ['vanish', vanishSeconds],
  ['out', walkSeconds],
]
export const ACTS: readonly Act[] = (() => {
  let t = 0
  return LENGTHS.map(([id, s]) => {
    const a = { id, from: t, to: t + s }
    t += s
    return a
  })
})()
export const act = (id: ActId): Act => ACTS.find(a => a.id === id)!
/** 一场总长（秒）= 一趟乘坐时长。 */
export const showSeconds = ACTS[ACTS.length - 1].to
/** 观众起身离座的时刻。 */
export const seatedEnd = showSeconds - walkSeconds

/** 台上演的五个戏法（开场 → 压轴）。 */
export const TRICKS = ['空手出鸽', '三帽藏鸽', '飞牌喊停', '悬浮穿环', '大变活人'] as const

/** 计分项：藏鸽三轮 + 喊停 + 穿环，每成一项 HIT_TICKETS 券，五项全成再加 PERFECT_BONUS。 */
export const ITEMS: readonly { readonly act: ActId; readonly label: string }[] = [
  ...DOVE_ROUNDS.map((d, i) => ({ act: 'dove' as const, label: `藏鸽 ${i + 1}（${d.hats} 顶）` })),
  { act: 'card', label: '喊停' },
  { act: 'float', label: '穿环' },
]
export const TOTAL_ITEMS = ITEMS.length
export const CARD_ITEM = DOVE_ROUNDS.length
export const FLOAT_ITEM = CARD_ITEM + 1
/** 本场按成功项数应得券（不计日上限）。 */
export function payout(hits: number): number {
  const h = Math.max(0, Math.min(TOTAL_ITEMS, Math.floor(hits)))
  return h * HIT_TICKETS + (h === TOTAL_ITEMS ? PERFECT_BONUS : 0)
}
/** 终场结算时刻：助手台下现身那一下。 */
export const finishAt = act('vanish').from + VANISH.appear

export interface Beat {
  readonly act: ActId
  /** 本幕本地时间（秒）。 */
  readonly local: number
  /** 本幕进度 0..1。 */
  readonly u: number
  /** 本幕剩余秒数。 */
  readonly left: number
}
export function beat(t: number): Beat {
  const a = ACTS.find(x => t < x.to) ?? ACTS[ACTS.length - 1]
  const s = a.to - a.from
  return { act: a.id, local: t - a.from, u: clamp01((t - a.from) / s), left: Math.max(0, a.to - t) }
}

/** 魔术师站位：藏鸽时站桌后正中；飞牌开始让到桌左后（大牌立在桌心），大变活人再往左让一步；之后一直侧身对着桌心。 */
export interface MagicianSpot {
  x: number
  z: number
  yaw: number
  /** 正在走（摆腿）。 */
  walk: boolean
}
const SIDE_X = -0.85
const SIDE_YAW = 0.4
/** 大变活人：再往左让一步，桌心的幕（±0.5 m）不挡他。 */
const VANISH_X = -1.2
export function magicianSpot(t: number, out: MagicianSpot): MagicianSpot {
  const c = act('card').from
  const k = smooth((t - c) / 0.8)
  const k2 = smooth((t - act('vanish').from) / 0.6)
  out.x = lerp(magician.x, magician.x + SIDE_X, k) + (VANISH_X - SIDE_X) * k2
  out.z = magician.z
  out.walk = (k > 0 && k < 1) || (k2 > 0 && k2 < 1)
  // 走的时候朝左，站定后侧身对桌心；台下现身后转向观众
  const v = act('vanish').from + VANISH.appear
  out.yaw = out.walk ? -Math.PI / 2 : k >= 1 ? lerp(SIDE_YAW, 0, smooth((t - v) / 0.6)) : magician.yaw
  return out
}
