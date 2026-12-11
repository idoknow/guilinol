/**
 * 桂火改装 · 乐群路旗舰店的选址（docs/emoto-mod.md）。纯数据 + 坐标换算，门面、炸街挑战共用。
 * 乐群路这一段路中线方向 t = (0.9643, 0.2647)（自西向东，图集 atlas.roads「乐群路」末段 (-1051,-451)→(-829,-393)），
 * 店开在路南那排三层临街楼，楼面离路中线约 13.7 m。门面局部坐标：原点在楼面、店中线、人行道高度；+Z 朝马路，
 * +X 沿街（从街上看在右手边，即往西）。
 */

/** 路中线方向（往东）。 */
export const ROAD_T = {x: 0.9643, z: 0.2647} as const
/** 楼面外法向（朝马路，往北）。 */
export const OUT = {x: 0.2647, z: -0.9643} as const
/** 门面 rotation.y：局部 +Z 转到 OUT。 */
export const FACADE_YAW = Math.atan2(OUT.x, OUT.z)
/** 选址时估的楼面中点（路中线 (-872,-404.74) 往南 13.7 m）和地面高度；走近后用楼体射线修正。 */
export const FACADE_EST = {x: -875.63, y: 155.5, z: -391.53} as const
/** 门面中线离路中线的估算距离（m），量楼面的射线从路边打过去。 */
export const FACADE_SETBACK = 13.7

export interface Frame {
  x: number
  y: number
  z: number
}

/** 门面局部 (u 沿街, d 离楼面) → 世界 XZ。 */
export function facadeToWorld(origin: Frame, u: number, d: number): {x: number; z: number} {
  const c = Math.cos(FACADE_YAW),
    s = Math.sin(FACADE_YAW)
  return {x: origin.x + c * u + s * d, z: origin.z - s * u + c * d}
}

/** 店身：宽 13.6 m（半宽 6.8），凸出楼面 3.0 m。 */
export const GARAGE_HALF = 6.8
export const GARAGE_FRONT = 3.0

/** 世界 XZ → 门面局部 (u 沿街, d 离楼面)，以选址估算为原点。 */
export function worldToFacade(x: number, z: number): {u: number; d: number} {
  const c = Math.cos(FACADE_YAW),
    s = Math.sin(FACADE_YAW)
  const dx = x - FACADE_EST.x,
    dz = z - FACADE_EST.z
  return {u: c * dx - s * dz, d: s * dx + c * dz}
}

/** 店门前这段人行道不停城市生成的路边电驴（batch.ts isExcludedParkedBike），免得挡门、挡展台。 */
export function inModGarageFrontage(x: number, z: number): boolean {
  if (Math.abs(x - FACADE_EST.x) > 20 || Math.abs(z - FACADE_EST.z) > 20) return false
  const {u, d} = worldToFacade(x, z)
  return Math.abs(u) < GARAGE_HALF + 1.5 && d > -1 && d < GARAGE_FRONT + 6
}

/** 炸街交车位：店门口西侧人行道（门面局部 u +2.4、d 6.6），车头朝东顺着东行车道。 */
export const BAY_U = 2.4
export const BAY_D = 6.6
/** 车头朝东的 heading（载具约定：前方 = (-sin h, -cos h)）。 */
export const START_YAW = Math.atan2(-ROAD_T.x, -ROAD_T.z)

/**
 * 炸街的三段围观热点（世界 XZ，半径 m）：热身在店门口往东的乐群路、人潮在乐群路口北的中山中路、
 * 高潮在十字街南口。都在机动车道上，离最近的学校安静区（乐群小学、桂林中学解西校区）> 180 m。
 */
export const HOTSPOTS: readonly {name: string; x: number; z: number; r: number}[] = [
  {name: '乐群路', x: -848, z: -398.2, r: 16},
  {name: '中山中路', x: -846, z: -326.4, r: 18},
  {name: '十字街南口', x: -866.6, z: -245.4, r: 18},
]
