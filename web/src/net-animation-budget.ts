/** 每个远端角色持有一份，seed 用稳定的角色编号或 ID 哈希。仅调度 mixer，不影响位置、座位和叠加姿态。 */
export function createAnimationBudget(seed: number) {
  // 黄金比例的分数部分让连续的角色编号也能错峰；种子只影响刷新时机。
  const offset = Number.isFinite(seed) ? seed * 0.6180339887498949 : 0
  let phase = offset - Math.floor(offset)
  let pending = 0
  let wasOnScreen: boolean | undefined

  /** 每帧传入秒数、镜头距离（米）、是否入镜、已挂载人数；换动作或重启动作时传 urgent=true。
   * 返回 0 跳过 mixer，否则一次推进返回的全部秒数。
   */
  function step(dt: number, distance: number, onScreen: boolean, crowd: number, urgent: boolean): number {
    if (!Number.isFinite(dt) || dt < 0 || (dt === 0 && pending === 0)) return 0
    pending += dt
    const force = urgent || wasOnScreen === undefined || (onScreen && !wasOnScreen)
    wasOnScreen = onScreen
    // phase 只管何时刷新；pending 才是实际动画时间，强制刷新也要结清。
    if (!force && crowd >= 8 && (!onScreen || distance >= 80)) {
      phase += dt * (onScreen ? 10 : 5)
      // 浮点误差可能让恰好到期的帧多等一帧；长帧跨多个周期也只刷新一次。
      const periods = Math.floor(phase + 1e-9)
      if (!periods) return 0
      phase -= periods
    }
    const elapsed = pending
    pending = 0
    return elapsed
  }
  return {step}
}
