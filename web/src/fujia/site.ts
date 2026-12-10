/**
 * 「甲天下桌游馆」在主城的位置：十字街东南角文化大厦，内凹弧墙正中那一段（正对路口，头顶是玻璃圆塔 4.6 m 高的挑檐）。
 * 只放数据，不引 three：铺面、[F] 门口判定、大地图点位都从这里读。
 * 坐标 = 十字街锚点 (-879.7502, -169.6260) + 管线 SE_WENHUA 弧墙顶点 (37.24, 64.57)→(31.69, 66.67) 的中点，
 * 沿外法线 (-0.3539, -0.9353) 外推 4 cm（pipeline/landmarks/shizijie.py）。局部 +Z 朝路口，+X 沿墙朝中山路。
 */

export const FUJIA_SHOP_ID = 'fujia_board_hall'
export const FUJIA_HALL_NAME = '甲天下桌游馆'

/** 门面原点：墙面上、地标基准高 151.5 m（铺装面约 +0.13 m）；yaw 让局部 +Z 朝外 */
export const FUJIA_FRONT = {x: -845.2994, y: 151.5, z: -104.0435, yaw: -2.7799} as const

/** 门口站位（门面外 2 m）：按 F 进馆的判定圆心 */
export const FUJIA_DOOR = {x: -846.0071, z: -105.914} as const

/** 站进这个半径就能按 F；脚下高度差超过 FUJIA_DOOR_DY 的（地下街、天桥）不算 */
export const FUJIA_DOOR_R = 2.6
export const FUJIA_DOOR_DY = 2.2
export const FUJIA_DOOR_Y = 151.63

/** 门口判定：返回离门口多远，够不着返回 null */
export function fujiaDoorDistance(x: number, z: number, footY: number): number | null {
  if (Math.abs(footY - FUJIA_DOOR_Y) > FUJIA_DOOR_DY) return null
  const d = Math.hypot(x - FUJIA_DOOR.x, z - FUJIA_DOOR.z)
  return d <= FUJIA_DOOR_R ? d : null
}
