/**
 * 解放西路「金龍寨」打油茶：主城里的位置、门口 [F] 判定、进店入口的登记槽。
 * 只放数据和登记，不引 three：交互层、大地图点位、门面都从这里读。
 *
 * 店址：解放西路 × 湖光路口东南角那栋（Overture 25726140）的北立面，门朝解放西路。
 * 北墙顶点 (-1104.0, -182.2) → (-1080.2, -178.7)，五跨店招（city-upgrade 分片 -3_-1）中线 yaw 2.99；
 * 正中一跨本来就有入口坡：门槛 156.56 m，门外 2 m 156.04 m，3 m 外落到人行道 155.75 m。
 * 局部 +Z 朝街（外法线 (0.150, -0.989)），+X 沿墙朝湖光路（西），原点在正中一跨墙面上、人行道高。
 */

export const YOUCHA_SHOP_ID = 'jinlongzhai_youcha'
export const YOUCHA_SHOP_NAME = '金龍寨'

/** 门面原点：正中一跨墙面、人行道高；yaw 让局部 +Z 朝街 */
export const YOUCHA_FRONT = {x: -1092.1, y: 155.75, z: -180.45, yaw: 2.99} as const

/** 门口站位（墙外 2 m 的坡上）：按 F 进店的判定圆心 */
export const YOUCHA_DOOR = {x: -1091.8, z: -182.43} as const
export const YOUCHA_DOOR_R = 2.6
/** 脚下高度差超过这个的（楼上、桥上）不算站在门口 */
export const YOUCHA_DOOR_DY = 2.2
export const YOUCHA_DOOR_Y = 156.04

/** 门口判定：返回离门口多远，够不着返回 null */
export function youchaDoorDistance(x: number, z: number, footY: number): number | null {
  if (Math.abs(footY - YOUCHA_DOOR_Y) > YOUCHA_DOOR_DY) return null
  const d = Math.hypot(x - YOUCHA_DOOR.x, z - YOUCHA_DOOR.z)
  return d <= YOUCHA_DOOR_R ? d : null
}

export interface YouchaDoorCandidate {
  shopId: string
  brandName: string
  displayName: string
  distance: number
  anyMode: true
}

/** 门面挂上后登记的入口：交互层只经这两个函数找门、进门，不直接引门面和玩法代码（它们按需加载）。 */
export interface YouchaDoorSlot {
  candidate(x: number, z: number, footY: number): YouchaDoorCandidate | null
  enter(): void
}

let slot: YouchaDoorSlot | null = null

export function registerYouchaDoor(next: YouchaDoorSlot | null): void {
  slot = next
}

export function youchaDoorCandidate(x: number, z: number, footY: number): YouchaDoorCandidate | null {
  return slot?.candidate(x, z, footY) ?? null
}

export function enterYouchaDoor(): void {
  slot?.enter()
}
