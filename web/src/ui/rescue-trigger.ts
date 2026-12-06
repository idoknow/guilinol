/**
 * 「复位救不回来」的求救信号（捞人）。
 *
 * 需求：玩家 1 分钟内多次按复位、或者一直按着复位超过 5 秒，弹出申请复位的卡片。
 *
 * 这里只做**触发判定**，不做任何游戏状态改动；弹窗和上传都由调用方接。
 * 判定刻意保守：必须是真的「反复试了还是不行」，不是手滑点了两下。
 */

/** 1 分钟内按几次算「反复」 */
export const RESCUE_PRESS_COUNT = 3
/** 统计窗口 */
export const RESCUE_PRESS_WINDOW_MS = 60_000
/** 长按多久算求助 */
export const RESCUE_HOLD_MS = 5_000
/** 触发一次后静默多久，避免卡片刚关就又弹出来 */
export const RESCUE_COOLDOWN_MS = 60_000

export interface RescueTrigger {
  /** 复位按钮被点击（每次成功触发复位后调用）。 */
  onPress: () => void
  /** 复位按钮开始被按住（pointerdown / touchstart）。 */
  onHoldStart: () => void
  /** 松开或取消。 */
  onHoldEnd: () => void
  /** 立即销毁计时器（切场景、退出时）。 */
  dispose: () => void
}

export function createRescueTrigger(onAsk: () => boolean | void): RescueTrigger {
  const presses: number[] = []
  let holdTimer: number | undefined
  let lastAskedAt = -Infinity
  // dispose 之后一律不再回调：切场景/退出联机后旧触发器不能被残留的按键唤醒。
  let disposed = false

  const canAsk = (now: number) => !disposed && now - lastAskedAt >= RESCUE_COOLDOWN_MS

  const ask = (now: number) => {
    if (!canAsk(now)) return
    // 只有真的把卡片弹出来了才进入冷却并清空按键历史。
    // 否则（单机模式、没在走路、已有别的 modal）玩家会白白错过后面的机会。
    const shown = onAsk()
    if (shown === false) return
    lastAskedAt = now
    presses.length = 0
  }

  const clearHold = () => {
    if (holdTimer !== undefined) {
      clearTimeout(holdTimer)
      holdTimer = undefined
    }
  }

  return {
    onPress() {
      if (disposed) return
      const now = performance.now()
      // 只留窗口内的记录
      while (presses.length && now - presses[0] > RESCUE_PRESS_WINDOW_MS) presses.shift()
      presses.push(now)
      if (presses.length >= RESCUE_PRESS_COUNT) ask(now)
    },

    onHoldStart() {
      if (disposed) return
      clearHold()
      holdTimer = window.setTimeout(() => {
        holdTimer = undefined
        ask(performance.now())
      }, RESCUE_HOLD_MS)
    },

    onHoldEnd: clearHold,

    dispose() {
      disposed = true
      clearHold()
      presses.length = 0
    },
  }
}
