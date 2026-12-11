/**
 * 威尼斯商店逛店座位（旧会话 ride-session 的「乘坐」= 进店参观）：
 * 眼位沿 layout.ts 的路线走——门前 → 进门 → 橱窗 → 货架 → 柜台 → 原门出，起点接玩家按 F 时的位置，终点 = spec.exit（门前 5 m），全程无瞬移。
 * 旧会话每帧只给 (t, eye, fwd)：「开始时刻」靠调用间断（> 0.5 s）识别；slot 缺省 0，带 ctx.slot 时按 12 席错开站位。
 */
import type { SeatFn } from '../../life/seats.ts'
import { type Frame, toLocal, toWorld, tourPose, TOUR_S, type XZ } from './layout.ts'

const GAP_S = 0.5
let lastCall = -Infinity
let activeStart = -Infinity
let approach: { x: number; z: number } | null = null

/** 插件每帧报玩家位置；逛店进行中（座位函数刚被调用）不再覆盖，留作下次起步点。 */
export function noteApproach(x: number, z: number, t: number): void {
  if (t - lastCall > GAP_S) approach = { x, z }
}

/** 玩家是否正处于 ride-session 的威尼斯逛店中（座位函数仍在连续被调用）。 */
export function isVeniceTourActive(t: number): boolean {
  return t - lastCall <= GAP_S && t >= lastCall - 1e-4
}

/** 当前逛店已过秒数；不在逛店返回 -1。 */
export function getVeniceTourElapsed(t: number): number {
  return isVeniceTourActive(t) ? Math.max(0, t - activeStart) : -1
}

export function resetSeat(): void {
  lastCall = -Infinity
  activeStart = -Infinity
  approach = null
}

/** 临街地面 → 店内地面的过渡高度：门内（lz ≤ hd）用店基面，门外用实地。 */
function floorY(f: Frame, ground: (x: number, z: number) => number, lx: number, lz: number): number {
  const [wx, wz] = toWorld(f, lx, lz)
  const inner = ground(f.x, f.z)
  const outer = ground(wx, wz)
  const w = Math.min(1, Math.max(0, (lz - (f.hd - 0.2)) / 2.2))
  return inner + (outer - inner) * w
}

export function veniceSeat(f: Frame, ground: (x: number, z: number) => number): SeatFn {
  let start = 0
  let from: XZ | null = null
  return (t, eye, fwd, ctx) => {
    if (t < lastCall || t - lastCall > GAP_S) {
      start = t
      from = approach ? toLocal(f, approach.x, approach.z) : null
    }
    lastCall = t
    activeStart = start
    const u = Math.min(TOUR_S, t - start)
    const p = tourPose(u, ctx?.slot ?? 0, from)
    const [wx, wz] = toWorld(f, p.lx, p.lz)
    const [tx, tz] = toWorld(f, p.look[0], p.look[1])
    const y = floorY(f, ground, p.lx, p.lz) + p.eye
    eye.set(wx, y, wz)
    fwd.set(tx - wx, floorY(f, ground, p.look[0], p.look[1]) + p.look[2] - y, tz - wz)
    return true
  }
}
