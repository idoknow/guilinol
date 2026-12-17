/**
 * 七彩溶洞在主城里的位置、门口 [F] 判定、进洞入口的登记槽。
 * 只放数据和登记，不引 three：交互层、大地图点位、门面都从这里读。
 *
 * 洞口在七星公园普陀山西壁脚下。峰体（manifest 峰「普陀山」LOD0）在 z = 508 处：x ≈ 622–631 是 0.42 坡度的山脚坡，
 * 631.2 起是直壁。洞口贴壁放在坡上 (628.8, 508)，地面取峰体坡面高 158.3 m（stream.groundAt 只给地形、不含峰体，
 * 地形在这里是 155.8 m，被坡面盖住）。门朝西（局部 +Z = 世界 −X），门口站位在坡下 2.8 m。南边 6 m 有园路。
 */

export const RONGDONG_ID = 'rongdong_cave'
export const RONGDONG_NAME = '七彩溶洞'

/** 洞口中心（贴壁、地面高）；yaw 让局部 +Z 朝洞外 */
export const RONGDONG_FRONT = {x: 628.8, y: 158.3, z: 508, yaw: -Math.PI / 2} as const
/** 山脚坡度：每往崖壁走 1 m 坡面升高多少（门面的地坪、踏石跟着它） */
export const RONGDONG_SLOPE = 0.42

/** 门口站位：按 F 进洞的判定圆心 */
export const RONGDONG_DOOR = {x: 626, z: 508} as const
export const RONGDONG_DOOR_R = 2.6
/** 脚下高度差超过这个的（山上、树上）不算站在洞口 */
export const RONGDONG_DOOR_DY = 2.4
/** 门口坡面 157.1 m；站在下面地形上（155.8 m）也在高差内 */
export const RONGDONG_DOOR_Y = 157.1

export function rongdongDoorDistance(x: number, z: number, footY: number): number | null {
  if (Math.abs(footY - RONGDONG_DOOR_Y) > RONGDONG_DOOR_DY) return null
  const d = Math.hypot(x - RONGDONG_DOOR.x, z - RONGDONG_DOOR.z)
  return d <= RONGDONG_DOOR_R ? d : null
}

export interface RongdongDoorCandidate {
  shopId: string
  brandName: string
  displayName: string
  distance: number
  anyMode: true
  /** 提示整句就是 displayName（「进洞 · 七彩溶洞」），不套「进店 · 」 */
  rawLabel: true
}

/** 门面挂上后登记的入口：交互层只经这两个函数找门、进门，不直接引门面和玩法代码（它们按需加载）。 */
export interface RongdongDoorSlot {
  candidate(x: number, z: number, footY: number): RongdongDoorCandidate | null
  enter(): void
}

let slot: RongdongDoorSlot | null = null

export function registerRongdongDoor(next: RongdongDoorSlot | null): void {
  slot = next
}

export function rongdongDoorCandidate(x: number, z: number, footY: number): RongdongDoorCandidate | null {
  return slot?.candidate(x, z, footY) ?? null
}

export function enterRongdongDoor(): void {
  slot?.enter()
}
