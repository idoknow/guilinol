// 主角步态规则 = 主城 walk/index.ts 同式（无依赖，单测可直接跑）。

/** 主城 walkConfig：走 1.65、Shift 跑 9（m/s）。 */
export const CITY_WALK = 1.65
export const CITY_RUN = 9

export type CityClip = 'idle' | 'walk' | 'run' | 'sprint'

/** 主城片段选择（walk/index.ts 同式）：idle / walk / run / sprint。 */
export function cityClipKey(speed: number, input: number, runHeld: boolean): CityClip {
  const moving = speed > 0.14 || input > 0.06
  if (!moving) return 'idle'
  const running = speed > 5.8 || (input > 0.4 && runHeld && speed > 3.2)
  const sprinting = speed > 7.4 || (running && input > 0.8 && speed > 6.8)
  return sprinting ? 'sprint' : running ? 'run' : 'walk'
}

/** 主城 timeScale（walk/index.ts 同式）。 */
export function cityClipScale(key: CityClip, speed: number): number {
  const c = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v)
  return key === 'walk' ? c(speed / CITY_WALK, 0.55, 1.35) : key === 'run' ? c(speed / 6.4, 0.65, 1.3) : key === 'sprint' ? c(speed / CITY_RUN, 0.72, 1.25) : 1
}

// ── 台阶步态（V2-E §7-4）─────────────────────────────────────────────────

/** 台阶上主角跑步限速（m/s）：走 1.65 不变；跑 9 在踏步上收到 5（竖直 ≤ 2.7 m/s，不「飞」上台阶），离开踏步按加速度回到 9。 */
export const STAIR_RUN_MAX = 5
/** 台阶上 NPC 步速系数：踏步变短、步频照旧（人流步频按名义步速，crowd.ts 不动）。 */
export const STAIR_NPC_PACE = 0.7
/** 脚底同帧跟随地面的最大坡度：台阶 ≤ 0.53、可走坡 ≤ 0.85 都在内；更陡 = 地面本身跳变（桥面边 / 落位），平滑过去。 */
export const FEET_FOLLOW_SLOPE = 1
/** 落差超过该值直接落位（传送 / 重生，米）。 */
export const FEET_SNAP_M = 2.5

/**
 * 主角脚底高一步：地面连续变化（台阶 / 坡道 / 桥坡：|Δ地面| ≤ 走过距离 × FEET_FOLLOW_SLOPE + 2 cm）同帧跟上，上下台阶不沉不浮；
 * 余下的差（地面跳变、之前没跟上的）按 14/s 指数平滑，不瞬移；落差 > FEET_SNAP_M 直接落位。
 * ground / prevGround = 本帧 / 上帧脚下地面高，moved = 本帧水平位移（米）。
 */
export function followFeet(feet: number, ground: number, prevGround: number, moved: number, dt: number): number {
  if (Math.abs(ground - feet) > FEET_SNAP_M) return ground
  const dg = ground - prevGround
  if (Math.abs(dg) <= moved * FEET_FOLLOW_SLOPE + 0.02) feet += dg
  return feet + (ground - feet) * (1 - Math.exp(-14 * dt))
}

/** 主角本帧限速：走 / 跑，跑在台阶踏步上收到 STAIR_RUN_MAX。 */
export function playerMaxSpeed(walk: number, run: number, running: boolean, stair: boolean): number {
  return running ? (stair ? Math.min(run, STAIR_RUN_MAX) : run) : walk
}
