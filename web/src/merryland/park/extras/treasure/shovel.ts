/**
 * IDOK-644 V2 海盗寻宝铲子动作（L0 · 纯数据 · 零 THREE / DOM，Node 单测 rules.test.mjs）。
 *
 * 挖一堆 = 2–3 下「铲进去 → 端起来 → 侧身一甩」，挖完收起。这里只给每一刻铲子相对人的姿态，
 * view.ts 拿去拼矩阵（只改矩阵，不动人物模型）。
 *
 * 姿态系（人脚底、身体朝向 = +z、右手 = −x）：
 * - grip：握点（下手）离地高、往前多远、往右多远（m）；
 * - tilt：铲杆往前倒的角（rad，0 = 竖直，铲头朝前下）；twist：绕竖轴往右甩（rad）；flick：铲面翻（rad）；
 * - s：缩放（拔出 / 收起时 0→1 / 1→0）。
 */

export interface ShovelPose {
  readonly up: number
  readonly fwd: number
  readonly right: number
  readonly tilt: number
  readonly twist: number
  readonly flick: number
  readonly s: number
}

/** 铲子局部系：握点在原点，杆朝 +y，铲尖在 −y 这么远。 */
export const SHOVEL_TIP = 0.79
/** 铲面中心（铲子局部；两档铲头中心 −0.6…−0.64 取中），甩沙从这儿出。 */
export const BLADE_Y = -0.63
export const BLADE_Z = 0.012
/** 一下铲多久（秒，大约）：玩家 0.9 s 两下，NPC 1.44 s 三下。 */
export const STROKE_S = 0.45
/** 拔铲 / 收铲（秒）。 */
export const DRAW_S = 0.12
export const STOW_S = 0.3
/** 一下里「甩沙」那一刻（0–1）。 */
export const TOSS_AT = 0.78

/** 挖一堆铲几下：2–3。 */
export const strokesFor = (dur: number) => Math.min(3, Math.max(2, Math.round(dur / STROKE_S)))

/** 关键帧：[s, 握点高, 往前, 倒角, 甩, 翻]。一下从「端着」开始又回到「端着」。 */
const KEYS: readonly (readonly [number, number, number, number, number, number])[] = [
  [0, 0.95, 0.3, 0.35, 0, 0],
  [0.34, 0.66, 0.4, 0.78, 0, 0],
  [0.6, 0.98, 0.32, 0.28, 0.1, 0.1],
  [0.78, 1.02, 0.3, 0.42, 0.62, 0.95],
  [1, 0.95, 0.3, 0.35, 0, 0],
]
const RIGHT = 0.17

const smooth = (k: number) => k * k * (3 - 2 * k)
const clamp01 = (k: number) => Math.min(1, Math.max(0, k))

function keyAt(s: number): [number, number, number, number, number] {
  let i = 0
  while (i < KEYS.length - 2 && s > KEYS[i + 1]![0]) i++
  const a = KEYS[i]!
  const b = KEYS[i + 1]!
  const k = smooth(clamp01((s - a[0]) / (b[0] - a[0])))
  return [a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k, a[3] + (b[3] - a[3]) * k, a[4] + (b[4] - a[4]) * k, a[5] + (b[5] - a[5]) * k]
}

/** 挖了 t 秒（一堆要 dur 秒）时的铲子姿态。 */
export function shovelDig(t: number, dur: number): ShovelPose {
  const n = strokesFor(dur)
  const u = clamp01(t / Math.max(1e-3, dur)) * n
  const s = u >= n ? 1 : u - Math.floor(u)
  const [up, fwd, tilt, twist, flick] = keyAt(s)
  return { up, fwd, right: RIGHT, tilt, twist, flick, s: smooth(clamp01(t / DRAW_S)) }
}

/** 第几下正在甩沙（刚越过 TOSS_AT 的那一帧返回 true）：t0 → t1 两帧之间。 */
export function tossed(t0: number, t1: number, dur: number): boolean {
  const n = strokesFor(dur)
  const a = (clamp01(t0 / Math.max(1e-3, dur)) * n) - TOSS_AT
  const b = (clamp01(t1 / Math.max(1e-3, dur)) * n) - TOSS_AT
  return Math.floor(b) > Math.floor(a) && b >= 0 && b < n - TOSS_AT + 1e-6
}

/** 挖完收起：从「端着」立起来、往回收、缩没（t = 收了几秒）。 */
export function shovelStow(t: number): ShovelPose {
  const k = smooth(clamp01(t / STOW_S))
  return { up: 0.95 + 0.05 * k, fwd: 0.3 - 0.08 * k, right: RIGHT + 0.04 * k, tilt: 0.35 * (1 - k), twist: 0, flick: 0, s: 1 - smooth(clamp01((t - STOW_S * 0.4) / (STOW_S * 0.6))) }
}

/**
 * 新开挖的人领哪个铲子槽：先空槽，再正在收的；本机（me）还没有就从别人手里抢一把（移动档槽少，NPC 占满时本机也有铲子）。
 * 都没有返回 undefined（这人空手挖）。
 */
export function freeSlot<S extends { readonly id: string | null; readonly stow: number }>(slots: readonly S[], id: string, me = 'me'): S | undefined {
  return slots.find(x => x.id === null) ?? slots.find(x => x.stow >= 0) ?? (id === me ? slots.find(x => x.id !== me) : undefined)
}

/** 姿态下铲尖离地高（m，单测用：铲进去那一刻要扎到地里）。 */
export function tipHeight(p: ShovelPose): number {
  return p.up - Math.cos(p.tilt) * SHOVEL_TIP * p.s
}
