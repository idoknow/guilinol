/**
 * 梦幻旅程（west.journey）环绕镜头首选方位：顺轨道向后追车，避免吊臂横穿狭窄馆壳。
 */
import * as THREE from 'three'
import { CART_EYES, CART_GAP, CART_SEATS, JOURNEY_CARS, journeyTrain, leadS } from './seat.ts'

/** 沿轨道向后取目标点的弧长距离（米）。 */
const ORBIT_BACK_M = 3.0
const MIN_HORIZ_M = 0.3

const carM = new THREE.Matrix4()
const eyeW = new THREE.Vector3()
const backW = new THREE.Vector3()

/** 梦幻旅程环绕镜头首选吊臂角（世界系 yaw，rad）：未绑定或水平距离过近返回 null；零分配。 */
export function journeyOrbitYaw(slot: number, t: number): number | null {
  const tr = journeyTrain()
  if (!tr) return null
  // 同 seatOf(slot)，内联免每帧分配
  const n = JOURNEY_CARS * CART_SEATS
  const i = ((Math.floor(slot) % n) + n) % n
  const car = Math.floor(i / CART_SEATS)
  const k = i % CART_SEATS
  const sCar = leadS(tr.run, t, tr.track.length) - car * CART_GAP
  tr.carLocal(car, t, carM)
  const e = CART_EYES[k]
  if (!e) return null
  eyeW.set(e[0], e[1], e[2]).applyMatrix4(carM).applyMatrix4(tr.site)
  tr.track.at(sCar - ORBIT_BACK_M, backW).applyMatrix4(tr.site)
  const dx = backW.x - eyeW.x
  const dz = backW.z - eyeW.z
  if (!(Math.hypot(dx, dz) >= MIN_HORIZ_M)) return null
  return Math.atan2(dx, dz)
}
