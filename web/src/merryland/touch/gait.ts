// 笑满天触屏：一个摇杆管走和跑（纯函数，可单测）。
// 推得浅 = 走（0.35..1 × 步速），推过约 72% 半径自动转跑，跑速随推深线性加到满速；
// 跑态带滞回（回落到 62% 以下才切回走），手指在阈值附近抖动不会来回闪跑 / 走。
// 跑态下给玩家的模长 = 目标速度 / 跑速，所以跨阈值时速度连续（走满速 = 跑起步速）。
import { MLD_PLAYER } from '../contract.ts'

/** 死区：半径 14% 内不动。 */
export const GAIT_DEAD = 0.14
/** 推过这里切跑。 */
export const GAIT_RUN_ON = 0.72
/** 跑态回落到这里以下才切回走（滞回）。 */
export const GAIT_RUN_OFF = 0.62
/** 推到这里跑满速。 */
export const GAIT_RUN_FULL = 0.94
/** 刚出死区时的步速比例。 */
export const GAIT_WALK_MIN = 0.35

export interface StickGait {
  /** 交给 player.stick 的 x（右正）。 */
  readonly x: number
  /** 交给 player.stick 的 y（前正，屏幕向上）。 */
  readonly y: number
  /** 交给 player.setRun。 */
  readonly run: boolean
  /** 推深 0..1（相对半径）。 */
  readonly m: number
  /** 目标地速 m/s（平地）。 */
  readonly speed: number
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)

/**
 * 摇杆像素偏移 → 走 / 跑输入。dx 右正、dy 下正（屏幕坐标），r 为摇杆半径；wasRun 为上一次的跑态（滞回用）。
 */
export function stickGait(
  dx: number,
  dy: number,
  r: number,
  wasRun: boolean,
  walk: number = MLD_PLAYER.walk,
  runV: number = MLD_PLAYER.run
): StickGait {
  const len = Math.hypot(dx, dy)
  const m = r > 0 ? Math.min(1, len / r) : 0
  if (m < GAIT_DEAD || len < 1e-6) return { x: 0, y: 0, run: false, m, speed: 0 }
  const run = wasRun ? m >= GAIT_RUN_OFF : m >= GAIT_RUN_ON
  let mag: number
  let speed: number
  if (run) {
    const t = clamp01((m - GAIT_RUN_ON) / (GAIT_RUN_FULL - GAIT_RUN_ON))
    speed = walk + (runV - walk) * t
    mag = speed / runV
  } else {
    mag = Math.min(1, GAIT_WALK_MIN + (1 - GAIT_WALK_MIN) * ((m - GAIT_DEAD) / (GAIT_RUN_ON - GAIT_DEAD)))
    speed = walk * mag
  }
  const ux = dx / len
  const uy = dy / len
  return { x: ux * mag, y: -uy * mag, run, m, speed }
}
