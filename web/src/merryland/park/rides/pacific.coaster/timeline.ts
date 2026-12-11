/**
 * 破浪过山车各圈事件时刻（周期内秒，车头到点；纯常量，node 可直接导入）。
 *
 * 数值由 lands/pacific/coaster-timing.ts 按桌面档轨道（每段 14 采样）积分得出，移动档差 < 0.1 s；
 * coaster.test.mjs「timeline 与几何互锁」逐项核对（误差 ≤ 0.15 s），改轨道 / 速度律后照单测报的值回填。
 * 周期常量以 life/ride-phase.ts 为准（COASTER_CYCLE 71 / DWELL 14 / CREST_AT 29.75 / BRAKE_AT 68）。
 */
export interface CoasterLapT {
  /** 越顶（第 1 圈链条坡顶 / 其后弹射坡顶）。 */
  readonly crest: number
  /** 首降坡底贴水（第一次破浪）。 */
  readonly splash1: number
  /** 零重力翻滚中点（倒挂）。 */
  readonly roll: number
  /** 湖心贴水（第二次破浪，紧接入环）。 */
  readonly splash2: number
  /** 垂直回环顶（倒挂）。 */
  readonly loopTop: number
  /** 穿站（非末圈）/ 末圈刹车起点前。 */
  readonly home: number
}

export const COASTER_LAP_COUNT = 3

export const COASTER_LAPS_T: readonly CoasterLapT[] = [
  { crest: 29.75, splash1: 32.27, roll: 33.16, splash2: 34.93, loopTop: 36.01, home: 39.49 },
  { crest: 44.75, splash1: 46.87, roll: 47.72, splash2: 49.45, loopTop: 50.49, home: 53.86 },
  { crest: 59.13, splash1: 61.25, roll: 62.1, splash2: 63.83, loopTop: 64.87, home: 67.9 },
]

/** 周期内时刻 c → 第几圈（0 起；停站 / 第 1 圈越顶前 = 0）。 */
export function lapAt(c: number): number {
  let k = 0
  for (let i = 1; i < COASTER_LAPS_T.length; i++) if (c >= COASTER_LAPS_T[i - 1].home) k = i
  return k
}
