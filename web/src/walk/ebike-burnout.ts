/**
 * 原地烧胎 → 弹射起步（docs/emoto-mod.md）。固定步长里由 ride.ts 调用，纯状态机，不碰别的系统。
 * - 低速（0 ~ 1.6 m/s，倒车不算；没电不行）按住压弯键 + 油门：车不走、后轮空转冒烟，蓄力 1.1 s 满。
 * - 松开压弯键、油门还按着：按蓄力把速度直接往上推（满蓄力 +6.2 m/s，乘直线胎的起步倍率）。
 * - 先松油门：泄力，不弹。
 */
// minCharge × launchDv（1.86 m/s）要高过 maxSpeed：弹出去就出了烧胎区间，得先刹停才能再烧，不能原地连刷弹射。
export const BURNOUT = {maxSpeed: 1.6, chargeSec: 1.1, minCharge: 0.3, launchDv: 6.2} as const

export interface BurnoutState {
  charge: number
  holding: boolean
  /** Launches fired since the ride began (street-show scoring reads the count). */
  launches: number
  /** Speed added by the last launch (m/s). */
  lastLaunchDv: number
}

export function createBurnout(): BurnoutState {
  return {charge: 0, holding: false, launches: 0, lastLaunchDv: 0}
}

/** One fixed step; returns the launch speed to add this step (0 almost always). */
export function stepBurnout(
  st: BurnoutState,
  hold: boolean,
  throttle: number,
  speed: number,
  launchMul: number,
  dt: number,
): number {
  const gas = throttle > 0.05
  if (hold && gas && (st.holding || (speed > -0.3 && speed < BURNOUT.maxSpeed))) {
    st.holding = true
    st.charge = Math.min(1, st.charge + dt / BURNOUT.chargeSec)
    return 0
  }
  if (st.holding) {
    st.holding = false
    const charge = st.charge
    st.charge = 0
    if (!gas || charge < BURNOUT.minCharge) return 0
    st.launches++
    st.lastLaunchDv = BURNOUT.launchDv * charge * Math.max(1, launchMul)
    return st.lastLaunchDv
  }
  st.charge = Math.max(0, st.charge - dt * 2)
  return 0
}

/** 0..1 rear-wheel spin for the rig and the smoke: idles at 0.35 the moment it starts, full at full charge. */
export function burnoutSpin(st: Readonly<BurnoutState>): number {
  return st.holding ? 0.35 + 0.65 * st.charge : 0
}
