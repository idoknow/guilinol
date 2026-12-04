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
