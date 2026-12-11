/**
 * 惊涛骇浪 `pirate.storm` 机构尺寸与姿态（12-10 重做；只依赖 three + clock，片区画图 / 座位 / 骑手 / 单测共用）。
 *
 * 局部系：设施原点 = 台底中心（地面高，place 不转向），x / z 同世界轴。方位角 az：x = sin az、z = cos az（同片区围栏 / 闸门）。
 * - 件 0 转环：base · Ry(spin)。
 * - 件 1–6 臂：base · Ry(spin + a·60°) · T(HUB, HINGE − DECK, 0) · Rz(臂角)；臂 a 指向 az = 90° + spin + a·60°。
 * - 件 7–12 座舱（舱系 G）：臂 · T(ARM, 0, 0) · Rz(−臂角 + 前后摇)；+x 朝外（骑手正前）、+y 上、z 沿切向。
 * - 座位系 S：G · T(SEAT_X, SEAT_TOP, SEAT_Z[k]) · Ry(π/2)；原点 = 座面顶中心，+z = 骑手正前，+y = 舱上。
 */
import * as THREE from 'three'
import {STORM_ARM, STORM_ARMS, STORM_HINGE, STORM_HUB, stormArm, stormRock, stormSpin} from './clock.ts'

const TAU = Math.PI * 2

/** 台面半径 / 高（m）。 */
export const STORM_DECK_R = 5.4
export const STORM_DECK_Y = 0.6
/** 每舱座数与座心切向位置（m，舱系 z）。 */
export const STORM_SEATS = 4
export const STORM_SEAT_Z: readonly number[] = [-0.78, -0.26, 0.26, 0.78]
/** 座面顶（舱系 y）、座面中心（舱系 x）。 */
export const STORM_SEAT_TOP = -1.1
export const STORM_SEAT_X = 0.47
/** 压杠横杆（舱系）x / y；踏杆顶（舱系）x / y。 */
export const STORM_BAR = {x: 0.79, y: -0.86} as const
export const STORM_FOOT = {x: 0.92, y: -1.47} as const
/** 座位系（S）里的人：骨盆、眼、脚踝、握把（m）；x 取绝对值左右对称。 */
export const STORM_BODY = {
  pelvis: {y: 0.08, z: -0.02},
  eye: {y: 0.8, z: 0.08},
  foot: {x: 0.13, y: -0.34, z: STORM_FOOT.x - STORM_SEAT_X},
  grip: {x: 0.13, y: STORM_BAR.y - STORM_SEAT_TOP, z: STORM_BAR.x - STORM_SEAT_X - 0.01},
} as const

export interface StormGeo {
  readonly x: number
  readonly y: number
  readonly z: number
}

export type StormPose = (t: number, i: number, out: THREE.Matrix4) => void

/** 会动件姿态（园区局部系）：i = 0 转环；1–6 臂；7–12 座舱。 */
export function stormPose(g: StormGeo): StormPose {
  const tmp = new THREE.Matrix4()
  return (t, i, out) => {
    const spin = stormSpin(t)
    out.makeTranslation(g.x, g.y + STORM_DECK_Y, g.z)
    if (i === 0) {
      out.multiply(tmp.makeRotationY(spin))
      return
    }
    const a = (i - 1) % STORM_ARMS
    const ang = stormArm(t, a)
    out.multiply(tmp.makeRotationY(spin + (a * TAU) / STORM_ARMS))
    out.multiply(tmp.makeTranslation(STORM_HUB, STORM_HINGE - STORM_DECK_Y, 0)).multiply(tmp.makeRotationZ(ang))
    if (i <= STORM_ARMS) return
    out.multiply(tmp.makeTranslation(STORM_ARM, 0, 0)).multiply(tmp.makeRotationZ(-ang + stormRock(t, a)))
  }
}

/** t 时刻第 arm 舱第 chair 座的座位系 S（园区局部系）。 */
export function stormSeatMat(
  pose: StormPose,
  t: number,
  arm: number,
  chair: number,
  out: THREE.Matrix4,
  tmp = new THREE.Matrix4(),
): THREE.Matrix4 {
  pose(t, 1 + STORM_ARMS + arm, out)
  out.multiply(tmp.makeTranslation(STORM_SEAT_X, STORM_SEAT_TOP, STORM_SEAT_Z[chair]))
  return out.multiply(tmp.makeRotationY(Math.PI / 2))
}

/** 臂 a 在主盘转角 spin 时的方位角（rad，x = sin、z = cos）。 */
export function stormArmAz(spin: number, a: number): number {
  return Math.PI / 2 + spin + (a * TAU) / STORM_ARMS
}
