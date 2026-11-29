/**
 * 园区步行碰撞（纯函数，零 THREE / DOM）：边界椭圆、灵湖水域阻挡、风雨桥 / 海盗栈桥通行桥面、
 * 大门 / 建筑 / 广场设施的圆与有向矩形。第一人称控制器每帧只调 resolveMove + floorAt。
 */
import {
  MLD_BOUNDARY,
  MLD_BRIDGE,
  MLD_LAKE,
  MLD_OBSTACLES,
  MLD_PARK,
  MLD_PIER,
  MLD_PLAYER,
  MLD_ZONES,
  lakeSignedDistance,
  type MldObstacle,
  type MldXZ,
  type MldZoneId,
} from './contract.ts'

/** 离水线还差多少就算「下水」（米）：脚底始终落在岸线石驳上，不会半只脚踩进水面。 */
const SHORE_CLEAR = 0.3

export function insideBoundary(x: number, z: number, pad = 0): boolean {
  const b = MLD_BOUNDARY
  const u = (x - b.cx) / (b.rx - pad)
  const v = (z - b.cz) / (b.rz - pad)
  return u * u + v * v <= 1
}

export function onBridge(x: number, z: number): boolean {
  const b = MLD_BRIDGE
  return Math.abs(x - b.x) <= b.halfWidth && z <= b.south && z >= b.north
}

export function onPier(x: number, z: number): boolean {
  const p = MLD_PIER
  return x >= p.minX && x <= p.maxX && z >= p.minZ && z <= p.maxZ
}

/** 水面（不可走）：湖里且不在桥 / 栈桥桥面上。 */
export function isWater(x: number, z: number): boolean {
  if (lakeSignedDistance(x, z) >= SHORE_CLEAR) return false
  return !onBridge(x, z) && !onPier(x, z)
}

const smooth = (t: number) => {
  const c = Math.min(1, Math.max(0, t))
  return c * c * (3 - 2 * c)
}

/** 脚底高度（相对园区地面）：桥面带两端引桥，栈桥带一小段坡，其余是平地。 */
export function floorAt(x: number, z: number): number {
  if (onBridge(x, z)) {
    const b = MLD_BRIDGE
    const fromEnd = Math.min(b.south - z, z - b.north)
    return b.deckY * smooth(fromEnd / b.ramp)
  }
  if (onPier(x, z)) {
    const p = MLD_PIER
    return p.deckY * smooth((x - p.minX) / p.ramp)
  }
  return 0
}

/** 湖底 / 水面高度给构建用（相对园区地面）。 */
export const waterLevel = () => MLD_LAKE.waterY

function obstaclePush(o: MldObstacle, x: number, z: number, r: number): MldXZ | null {
  if (o.kind === 'circle') {
    const dx = x - o.x
    const dz = z - o.z
    const d = Math.hypot(dx, dz)
    const min = o.r + r
    if (d >= min) return null
    if (d < 1e-6) return { x: o.x + min, z: o.z }
    return { x: o.x + (dx / d) * min, z: o.z + (dz / d) * min }
  }
  const c = Math.cos(o.rot)
  const s = Math.sin(o.rot)
  const dx = x - o.x
  const dz = z - o.z
  // 世界 → 局部（rotation.y 的逆）。
  const lx = dx * c - dz * s
  const lz = dx * s + dz * c
  const qx = Math.min(o.hw, Math.max(-o.hw, lx))
  const qz = Math.min(o.hd, Math.max(-o.hd, lz))
  let nx: number
  let nz: number
  const ox = lx - qx
  const oz = lz - qz
  const d = Math.hypot(ox, oz)
  if (d > 1e-6) {
    if (d >= r) return null
    nx = qx + (ox / d) * r
    nz = qz + (oz / d) * r
  } else {
    // 圆心已在盒内：沿穿透最浅的轴推出去。
    const px = o.hw - Math.abs(lx)
    const pz = o.hd - Math.abs(lz)
    if (px < pz) {
      nx = Math.sign(lx || 1) * (o.hw + r)
      nz = lz
    } else {
      nx = lx
      nz = Math.sign(lz || 1) * (o.hd + r)
    }
  }
  // 局部 → 世界。
  return { x: o.x + nx * c + nz * s, z: o.z - nx * s + nz * c }
}

/** 构建期生成的附加障碍（树干等），与静态表一起参与碰撞。 */
export type MldExtraObstacles = readonly MldObstacle[]

/** 推出所有障碍（两轮足够处理两个相邻障碍的夹角）。 */
export function pushOutObstacles(x: number, z: number, r: number = MLD_PLAYER.radius, extra: MldExtraObstacles = []): MldXZ {
  let px = x
  let pz = z
  for (let pass = 0; pass < 2; pass++) {
    for (const list of [MLD_OBSTACLES, extra]) {
      for (const o of list) {
        const hit = obstaclePush(o, px, pz, r)
        if (hit) {
          px = hit.x
          pz = hit.z
        }
      }
    }
  }
  return { x: px, z: pz }
}

export function insideObstacle(x: number, z: number, r = 0, extra: MldExtraObstacles = []): string | null {
  for (const list of [MLD_OBSTACLES, extra]) {
    for (const o of list) {
      if (obstaclePush(o, x, z, r)) return o.label
    }
  }
  return null
}

/** 可以站：在边界内、不在水里、不在障碍里。 */
export function walkable(x: number, z: number, r: number = MLD_PLAYER.radius, extra: MldExtraObstacles = []): boolean {
  return insideBoundary(x, z, r) && !isWater(x, z) && !insideObstacle(x, z, r * 0.92, extra)
}

/**
 * 一步移动：先把目标点推出障碍（贴墙滑行），落点若仍不可站（下水 / 出界），
 * 依次退回只走 x、只走 z，最后原地不动。保证返回值总是可站的（起点可站的前提下）。
 */
export function resolveMove(from: MldXZ, to: MldXZ, r: number = MLD_PLAYER.radius, extra: MldExtraObstacles = []): MldXZ {
  const tryAt = (x: number, z: number): MldXZ | null => {
    const p = pushOutObstacles(x, z, r, extra)
    // 推出不应把人推远过一步：防止被推进另一块障碍后弹飞。
    if (Math.hypot(p.x - from.x, p.z - from.z) > Math.hypot(x - from.x, z - from.z) + r * 2 + 0.05) return null
    return walkable(p.x, p.z, r, extra) ? p : null
  }
  return tryAt(to.x, to.z) ?? tryAt(to.x, from.z) ?? tryAt(from.x, to.z) ?? { x: from.x, z: from.z }
}

/** 从任意点找最近的可站点（传送 / 探针兜底）：沿螺旋向外搜。 */
export function nearestWalkable(x: number, z: number, r: number = MLD_PLAYER.radius, extra: MldExtraObstacles = []): MldXZ {
  if (walkable(x, z, r, extra)) return { x, z }
  for (let ring = 1; ring <= 60; ring++) {
    const rad = ring * 0.75
    const n = Math.max(8, Math.round(ring * 6))
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2
      const px = x + Math.cos(a) * rad
      const pz = z + Math.sin(a) * rad
      if (walkable(px, pz, r, extra)) return { x: px, z: pz }
    }
  }
  return { x: MLD_PARK.arrival.x, z: MLD_PARK.arrival.z }
}

/** HUD 顶部片区名。 */
export function zoneAt(x: number, z: number): MldZoneId {
  if (onBridge(x, z)) return 'bridge'
  if (z > 104) return 'gate'
  let best: MldZoneId | null = null
  let bestD = Infinity
  for (const zone of MLD_ZONES) {
    if (zone.id === 'gate') continue
    const d = Math.hypot(x - zone.x, z - zone.z)
    if (d <= zone.r && d < bestD) {
      best = zone.id
      bestD = d
    }
  }
  if (best) return best
  if (Math.abs(x) < 12 && z > 14 && z <= 104) return 'avenue'
  return 'lake'
}
