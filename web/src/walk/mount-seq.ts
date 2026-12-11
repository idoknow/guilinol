// 上下车动画的时间表与下车速度门槛（IDOK-1227）。纯逻辑，不碰 three.js：
// 模拟侧（fixedUpdate）用它推进计时、判定能不能下车、锁步行输入；展示侧按同一张表插值姿态与车门角度；
// 远端玩家按同一张表在本地重演，所以联机不需要额外字段。

/** 车速（m/s，取绝对值）低于它才允许下车；行驶中按下车键只给红字提示。 */
export const DISMOUNT_MAX_SPEED = 0.3

/** 下车速度门槛：倒车同样要停稳。 */
export function canDismount(speed: number) {
  return !(Math.abs(speed) >= DISMOUNT_MAX_SPEED)
}

/** 行驶中拒绝下车时的提示文字。 */
export const DISMOUNT_MOVING_HINT = '车还在走，停稳再下车'

/** 汽车上车：走到驾驶门 → 拉开车门 → 侧身入座 → 关门。走过去的时长按距离算（见 carApproachSeconds）。 */
export const CAR_MOUNT = {open: 0.36, enter: 0.56, close: 0.34} as const
/** 汽车下车：推开车门 → 侧身出车 → 关门。前两段锁步行输入，关门时已经能走开（门自己合上）。 */
export const CAR_DISMOUNT = {open: 0.3, exit: 0.52, close: 0.36} as const
/** 走向车门的步速（m/s）与时长上下限（s）。 */
export const CAR_APPROACH = {speed: 1.9, min: 0.18, max: 0.85} as const

/** 两轮车（电驴、共享电单车、自行车）跨上 / 跨下时长（s）；与 vehicles.json ebike 的 mount/dismountDuration 一致。 */
export const TWO_WHEEL_MOUNT = 0.62
export const TWO_WHEEL_DISMOUNT = 0.5
/** 两轮跨下时锁步行输入：腿跨过车座、站稳之前不能走。 */
export const TWO_WHEEL_DISMOUNT_LOCK = 0.4

export type CarMountPhase = 'approach' | 'open' | 'enter' | 'close' | 'done'
export type CarDismountPhase = 'open' | 'exit' | 'close' | 'done'

export interface PhaseSample<P extends string> {
  phase: P
  /** 当前阶段内的进度 0..1 */
  u: number
  /** 车门开度 0（关）..1（全开） */
  door: number
}

export function carApproachSeconds(distance: number) {
  return Math.min(CAR_APPROACH.max, Math.max(CAR_APPROACH.min, distance / CAR_APPROACH.speed))
}

export function carMountTotal(approach: number) {
  return approach + CAR_MOUNT.open + CAR_MOUNT.enter + CAR_MOUNT.close
}

/** 入座完成（可以开车）的时刻：关门那段车可以起步，门自己合上。 */
export function carMountSeated(approach: number) {
  return approach + CAR_MOUNT.open + CAR_MOUNT.enter
}

export const CAR_DISMOUNT_TOTAL = CAR_DISMOUNT.open + CAR_DISMOUNT.exit + CAR_DISMOUNT.close
/** 下车时锁步行输入的时长：推门 + 出车。 */
export const CAR_DISMOUNT_LOCK = CAR_DISMOUNT.open + CAR_DISMOUNT.exit

const clamp01 = (v: number) => Math.min(1, Math.max(0, v))
export const smooth = (v: number) => {
  const t = clamp01(v)
  return t * t * (3 - 2 * t)
}
/** 开门：先快后慢，末尾轻微回弹到全开（铰链限位）。 */
export function doorOpenCurve(u: number) {
  const t = clamp01(u)
  const base = 1 - (1 - t) ** 3
  return base + Math.sin(t * Math.PI) * 0.06 * t
}
/** 关门：先慢后快，最后一下碰上门框。 */
export function doorCloseCurve(u: number) {
  const t = clamp01(u)
  return 1 - t * t * t
}

export function carMountPhase(elapsed: number, approach: number): PhaseSample<CarMountPhase> {
  let t = Math.max(0, elapsed)
  if (t < approach) return {phase: 'approach', u: t / Math.max(1e-6, approach), door: 0}
  t -= approach
  if (t < CAR_MOUNT.open) {
    const u = t / CAR_MOUNT.open
    // 前 30 % 是伸手够门把手，门还没动。
    return {phase: 'open', u, door: doorOpenCurve((u - 0.3) / 0.7)}
  }
  t -= CAR_MOUNT.open
  if (t < CAR_MOUNT.enter) return {phase: 'enter', u: t / CAR_MOUNT.enter, door: 1}
  t -= CAR_MOUNT.enter
  if (t < CAR_MOUNT.close) {
    const u = t / CAR_MOUNT.close
    return {phase: 'close', u, door: doorCloseCurve((u - 0.25) / 0.75)}
  }
  return {phase: 'done', u: 1, door: 0}
}

export function carDismountPhase(elapsed: number): PhaseSample<CarDismountPhase> {
  let t = Math.max(0, elapsed)
  if (t < CAR_DISMOUNT.open) {
    const u = t / CAR_DISMOUNT.open
    return {phase: 'open', u, door: doorOpenCurve((u - 0.2) / 0.8)}
  }
  t -= CAR_DISMOUNT.open
  if (t < CAR_DISMOUNT.exit) return {phase: 'exit', u: t / CAR_DISMOUNT.exit, door: 1}
  t -= CAR_DISMOUNT.exit
  if (t < CAR_DISMOUNT.close) {
    const u = t / CAR_DISMOUNT.close
    return {phase: 'close', u, door: doorCloseCurve((u - 0.3) / 0.7)}
  }
  return {phase: 'done', u: 1, door: 0}
}

/**
 * 下车后锁步行输入的模拟侧计时（汽车推门 + 出车、两轮跨下）。在 fixedUpdate 里 advance，
 * 所以 ?replay= 回放时锁的帧数与录制时一致。
 */
export function createDismountLock() {
  let left = 0
  return {
    start(seconds: number) {
      left = Math.max(left, seconds)
    },
    advance(dt: number) {
      if (left > 0) left = Math.max(0, left - Math.max(0, dt))
    },
    reset() {
      left = 0
    },
    get busy() {
      return left > 1e-6
    },
    get remaining() {
      return left
    },
  }
}
export type DismountLock = ReturnType<typeof createDismountLock>
