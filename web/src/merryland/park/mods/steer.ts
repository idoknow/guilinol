/**
 * IDOK-644 V2 乘坐中操控的输入轴（纯逻辑，无 three / DOM 依赖，可单测）。
 *
 * 乘坐段插件要轴（ModInstance.steer() 给出动作词）时，runtime 把键盘 WASD / 方向键与触屏摇杆合成一根二维轴交给它：
 * x 右正、y 前正，各分量 ∈ [-1, 1]，松手回 0。键盘是数字量（±1），摇杆是模拟量；两边同时按就逐分量相加再夹到 [-1, 1]。
 * 摇杆逐分量再过一道轴向死区（ui.ts 已有 15 % 径向死区），推正前方时不会混进一点点转向。
 */

/** 摇杆逐分量死区：|v| 低于它算 0，以上线性拉回 0..1。 */
export const STEER_DEAD = 0.12

const KEY_AXIS: Readonly<Record<string, readonly [number, number]>> = {
  KeyW: [0, 1], ArrowUp: [0, 1],
  KeyS: [0, -1], ArrowDown: [0, -1],
  KeyA: [-1, 0], ArrowLeft: [-1, 0],
  KeyD: [1, 0], ArrowRight: [1, 0],
}

export interface SteerAxis {
  readonly x: number
  readonly y: number
}

export interface SteerInput {
  /** 键盘：只认 WASD / 方向键，认领返回 true（其余键照旧交给玩家）。 */
  key(code: string, down: boolean): boolean
  /** 触屏摇杆原始值（x 右、y 前，模长 ≤ 1）。 */
  stick(x: number, y: number): void
  /** 当前合成轴。 */
  axis(): SteerAxis
  /** 失焦 / 弹窗：松开全部。 */
  release(): void
}

const clamp1 = (v: number) => (v > 1 ? 1 : v < -1 ? -1 : v)

/** 单分量死区 + 重标定。 */
export function deadzone(v: number, dead = STEER_DEAD): number {
  const a = Math.abs(v)
  if (!(a > dead)) return 0
  return Math.sign(v) * Math.min(1, (a - dead) / (1 - dead))
}

/** 键盘集合 + 摇杆 → 轴（逐分量相加后夹紧）。 */
export function mergeAxis(keys: ReadonlySet<string>, sx: number, sy: number): SteerAxis {
  // 按方向记：同向两键（D + →）只算一次，反向对按（A + D）互相抵消
  let l = 0
  let r = 0
  let f = 0
  let b = 0
  for (const code of keys) {
    const d = KEY_AXIS[code]
    if (!d) continue
    if (d[0] < 0) l = 1
    else if (d[0] > 0) r = 1
    else if (d[1] > 0) f = 1
    else b = 1
  }
  return { x: clamp1(r - l + deadzone(sx)), y: clamp1(f - b + deadzone(sy)) }
}

export function createSteerInput(): SteerInput {
  const keys = new Set<string>()
  let sx = 0
  let sy = 0
  return {
    key(code, down) {
      if (!KEY_AXIS[code]) return false
      if (down) keys.add(code)
      else keys.delete(code)
      return true
    },
    stick(x, y) {
      sx = Number.isFinite(x) ? clamp1(x) : 0
      sy = Number.isFinite(y) ? clamp1(y) : 0
    },
    axis: () => mergeAxis(keys, sx, sy),
    release() {
      keys.clear()
      sx = sy = 0
    },
  }
}
