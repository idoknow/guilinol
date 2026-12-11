/**
 * IDOK-644 V1 结算让镜（L0 · 纯逻辑 · 零 THREE / DOM，Node 单测）。
 *
 * 结算时借来的参赛者停在原地，常有一个正好站在「镜头 → 玩家」之间：
 * 挡住玩家的部分材质会抖动渐隐，但没挡到玩家、只是杵在镜头前的整个人不会（结算画面被一张脸糊住）。
 * 宿主结算期每帧查一次：落在这条走廊里的 NPC 让到走廊外侧（先往自己那侧，走不了换另一侧），面朝场心。
 * 镜头位置按 ParkPlayer 吊臂同式推：玩家 + (sin yaw, cos yaw) · 臂长 · cos pitch。
 */

export const CAM_LANE = {
  /** 走廊半宽（米）：横向离镜头 → 玩家连线这么近算挡镜。 */
  w: 1.5,
  /** 让到离连线多远。 */
  to: 1.9,
  /** 玩家身前这么近的不管（站玩家身边不挡）。 */
  front: 0.5,
  /** 镜头身后这么远以内也算（人贴着镜头侧后方会被近裁切开）。 */
  back: 0.5,
} as const

export interface CamRig {
  readonly x: number
  readonly z: number
  readonly yaw?: number
  readonly pitch?: number
  cameraDistance?(): number
}

/** 镜头地面投影 c → 玩家 p，单位方向 u，水平臂长 len。 */
export interface CamLine {
  readonly cx: number
  readonly cz: number
  readonly ux: number
  readonly uz: number
  readonly len: number
}

/** 没有 yaw / 臂长（单测假玩家）或臂长收到头部以内（角色已藏）返回 null。 */
export function camLine(p: CamRig): CamLine | null {
  if (p.yaw === undefined || !p.cameraDistance) return null
  const len = p.cameraDistance() * Math.cos(p.pitch ?? 0)
  if (!(len > 0.9)) return null
  const sx = Math.sin(p.yaw)
  const sz = Math.cos(p.yaw)
  return { cx: p.x + sx * len, cz: p.z + sz * len, ux: -sx, uz: -sz, len }
}

/** (x, z) 落在走廊里：返回带符号横向偏移，否则 null。 */
export function laneSide(l: CamLine, x: number, z: number): number | null {
  const dx = x - l.cx
  const dz = z - l.cz
  const along = dx * l.ux + dz * l.uz
  if (along < -CAM_LANE.back || along > l.len - CAM_LANE.front) return null
  const side = dx * l.uz - dz * l.ux
  return Math.abs(side) < CAM_LANE.w ? side : null
}

/** 让到哪：同一纵深、横向 ±CAM_LANE.to，先自己那侧；两侧都走不了 null。 */
export function asideSpot(l: CamLine, x: number, z: number, ok: (x: number, z: number) => boolean): readonly [number, number] | null {
  const side = laneSide(l, x, z)
  if (side === null) return null
  const sg = side >= 0 ? 1 : -1
  for (const k of [sg, -sg]) {
    const m = k * CAM_LANE.to - side
    const ax = x + l.uz * m
    const az = z - l.ux * m
    if (ok(ax, az)) return [ax, az]
  }
  return null
}
