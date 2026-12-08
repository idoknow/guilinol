import { Matrix4, Vector3 } from 'three'
import { LoopPath } from '../../kits/ride-parts-west-dream.ts'
import type { SeatFn } from '../../life/seats.ts'
import { rideDuration } from '../../play/ride-flow.ts'

export const CAPACITY = 30
export const DURATION = rideDuration(180)
const EYE = 1.6
const UPPER = EYE + 4.2

// 局部米数。绕喷泉两侧进廊下，折回楼梯脚。阳台中心线在前栏以内。
const route = new LoopPath([
  [-0.95, EYE, 5.85], [-0.95, EYE, 4.95], [-2.2, EYE, 3.7],
  [-2.2, EYE, -0.55], [-4.4, EYE, -0.55], [-4.4, EYE, 4.95],
  [-5.6, EYE, 4.95], [-5.6, UPPER, 0.8], [-5.6, UPPER, -0.6],
  [5.6, UPPER, -0.6], [5.6, UPPER, 0.8], [5.6, EYE, 4.95],
  [4.4, EYE, 4.95], [4.4, EYE, -0.55], [2.2, EYE, -0.55],
  [2.2, EYE, 3.7], [0.95, EYE, 4.95], [0.95, EYE, 5.85],
], false)

// 一批经过窄门时依次发步。行走中的人同速，间隔恒定；抵达后在出口候离场。
const HEADWAY_M = 1.65
const LOOK_AHEAD_M = 2.4
/**
 * 门口候走回望（V2-CAMFIX 第二段 A，只改视线）：后发的人在起点 d = 0 候最多约 80 s，门里 3.6 m 就是后墙 + 紫门；
 * 候走时视线回望庭院（局部 +z，按 WAIT_X_K 偏向中轴），起步后 WAIT_TURN_M 内经中轴一侧缓转回前方。
 */
const WAIT_TURN_M = 1.5
const WAIT_X_K = 0.5
const WALK_MPS = (route.length + (CAPACITY - 1) * HEADWAY_M) / DURATION
export function tourDistance(seconds: number, slot: number): number {
  return Math.min(route.length, Math.max(0, seconds * WALK_MPS - slot * HEADWAY_M))
}

export function castleSeat(model: Matrix4): SeatFn {
  const ahead = new Vector3()
  return (t, eye, forward, ctx) => {
    const slot = ctx?.slot ?? 0
    if (!Number.isInteger(slot) || slot < 0 || slot >= CAPACITY) return false
    const seconds = ctx?.stage === 'landed' ? DURATION : ctx?.rideT ?? t % DURATION
    const d = tourDistance(seconds, slot)
    route.at(d, eye)
    // 视线看前方 LOOK_AHEAD_M 的路线点（V2-CAMFIX）：拐角前提前转向下一段，不在离后墙 1 m 处正对整面墙；走到头退回身后弦
    route.at(d + LOOK_AHEAD_M, ahead)
    if (Math.hypot(ahead.x - eye.x, ahead.z - eye.z) < 0.3) {
      route.at(d - 0.65, forward)
      ahead.copy(eye)
    } else forward.copy(eye)
    forward.subVectors(ahead, forward)
    forward.y *= 0.18
    forward.normalize()
    if (d < WAIT_TURN_M) {
      const u = d / WAIT_TURN_M
      const w = 1 - u * u * (3 - 2 * u)
      const a0 = Math.atan2(forward.x, forward.z)
      // 转身固定走中轴（喷泉）一侧：差角取不跨 ±π 的同一支，坡道上前方方位连续变化时不翻向
      let da = Math.atan2(-eye.x * WAIT_X_K, 1) - a0
      if (eye.x <= 0 ? da > 0 : da < 0) da -= Math.sign(da) * 2 * Math.PI
      const a = a0 + da * w
      const h = Math.hypot(forward.x, forward.z)
      forward.x = Math.sin(a) * h
      forward.z = Math.cos(a) * h
    }
    // 二层从踏步转入平廊后，视线渐转向窗外的前庭。
    if (eye.y >= UPPER - 0.01) {
      const overlook = Math.max(0, Math.min(1, (5 - Math.abs(eye.x)) / 2))
      forward.multiplyScalar(1 - overlook)
      forward.y -= 0.24 * overlook
      forward.z += overlook
    }
    forward.transformDirection(model)
    eye.applyMatrix4(model)
    return true
  }
}
