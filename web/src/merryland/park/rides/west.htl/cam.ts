/**
 * 轰天雷（west.htl）环绕镜头首选方位：座位正前方偏 0.55 rad 的前斜侧（人在画面里、塔在背后，相机在塔外不穿塔身）。
 */
import { htlSeatFor, htlSeatList, htlSeatLocal, type HtlSeatRef } from './seat.ts'

/** lands/west/rides.ts 轰天雷 place 矩阵的镜像，改那边要同步。 */
const HTL_YAW = 1.8063
const FRONT_SKEW_RAD = 0.55

const COS_Y = Math.cos(HTL_YAW)
const SIN_Y = Math.sin(HTL_YAW)
const SEATS: readonly HtlSeatRef[] = htlSeatList()
const YAWS = new Map<HtlSeatRef, number>()
for (const ref of SEATS) {
  const [lx, , lz] = htlSeatLocal(ref).look
  const fx = lx * COS_Y + lz * SIN_Y
  const fz = -lx * SIN_Y + lz * COS_Y
  YAWS.set(ref, Math.atan2(fx, fz) + FRONT_SKEW_RAD)
}

/** 轰天雷环绕镜头首选吊臂角（世界系 yaw，rad）：纯函数、零分配。 */
export function htlOrbitYaw(slot: number, _t = 0): number {
  return YAWS.get(htlSeatFor(SEATS, slot)) ?? FRONT_SKEW_RAD
}
