/**
 * Seven Star Park (七星公园) walkable scenic viewpoints & extensible leisure hooks (IDOK-398).
 *
 * Pure data & spatial queries (zero DOM / Three.js imports) so headless tests and future
 * casual gameplay extensions can share one authoritative table.
 * All coordinates are grounded on walkable park paths / plazas strictly outside campus quiet zones.
 */
import {isPointInQuietZone} from '../game/quiet-zones.ts'

export interface QixingParkBounds {
  readonly minX: number
  readonly maxX: number
  readonly minZ: number
  readonly maxZ: number
}

/** Fast AABB envelope of Seven Star Park OSM boundary `way/243874128` (excludes campus quiet zones). */
export const QIXING_PARK_BOUNDS: QixingParkBounds = {
  minX: 28,
  maxX: 1646,
  minZ: 40,
  maxZ: 1184,
}

/**
 * Simplified 6 m-tolerance polygon derived directly from OSM `way/243874128` (Seven Star Park).
 * Tightly follows the real park perimeter so surrounding urban arterials (自由路, 栖霞路, 龙隐路, 七星路)
 * and Longyin Primary campus remain strictly outside.
 */
export const QIXING_PARK_POLYGON: readonly (readonly [number, number])[] = [
  [416.0, 184.3], [511.0, 40.3], [593.1, 40.2], [618.9, 60.5], [637.7, 57.3],
  [761.1, 83.9], [827.5, 116.3], [903.7, 189.2], [956.1, 199.7], [1045.3, 240.1],
  [1091.9, 281.8], [1243.4, 384.9], [1354.8, 392.2], [1407.9, 407.3], [1605.4, 558.2],
  [1645.1, 715.8], [1641.2, 755.1], [1604.7, 813.2], [1591.4, 868.5], [1573.1, 887.2],
  [1489.9, 899.8], [1489.9, 918.7], [1310.9, 918.8], [1296.2, 980.2], [1265.9, 1040.3],
  [1268.7, 1062.8], [1300.2, 1073.6], [1297.4, 1148.6], [1256.8, 1183.4], [1239.4, 1181.6],
  [1197.4, 1149.7], [1186.9, 1098.6], [1153.7, 1041.4], [986.3, 1039.6], [980.4, 1003.0],
  [943.5, 996.9], [818.7, 1027.8], [798.4, 1043.8], [734.9, 962.4], [694.5, 930.5],
  [109.0, 724.0], [28.2, 702.8], [52.7, 642.4], [108.9, 578.4], [173.4, 576.4],
  [357.5, 460.7], [396.6, 384.3], [422.2, 360.6], [392.9, 308.4], [373.8, 328.0],
  [325.7, 286.0], [331.5, 234.5], [319.1, 217.4], [344.0, 201.0], [337.6, 182.5],
  [373.0, 182.9], [383.0, 243.6], [435.1, 353.2], [408.6, 219.1],
] as const

function pointInPolygon(x: number, z: number, poly: readonly (readonly [number, number])[]): boolean {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], zi = poly[i][1]
    const xj = poly[j][0], zj = poly[j][1]
    const intersects = (zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi || 1e-12) + xi
    if (intersects) inside = !inside
  }
  return inside
}

export interface QixingScenicSite {
  readonly id: string
  readonly name: string
  readonly seal: string
  readonly note: string
  /** Walkable stand / trigger point [x, z] in world meters. */
  readonly x: number
  readonly z: number
  /** Focal scenic subject [x, y, z] for camera/walker alignment. */
  readonly lookAt: readonly [number, number, number]
  readonly radius: number
  readonly pitch: number
  readonly bestHour: number
}

export type QixingLeisureHookKind = 'rest' | 'pond_feed' | 'stele_rubbing' | 'tea_stall'

export interface QixingLeisureHook {
  readonly id: string
  readonly kind: QixingLeisureHookKind
  readonly name: string
  readonly seal: string
  readonly x: number
  readonly z: number
  readonly radius: number
  /** Enabled now vs. reserved extensible anchor for future casual activities. */
  readonly enabled: boolean
  readonly note: string
}

/** Six grounded Seven Star Park scenic stations ordered along the natural Huaqiao -> Camel -> Beilin loop. */
export const QIXING_SITES: readonly QixingScenicSite[] = [
  {
    id: 'huaqiao-east',
    name: '花桥东口',
    seal: '桥',
    note: '跨小东江入七星园，景石桂荫迎客。',
    x: 451.0,
    z: 368.5,
    lookAt: [453.0, 156.8, 366.0],
    radius: 13,
    pitch: 0.08,
    bestHour: 9.5,
  },
  {
    id: 'huaxia-plaza',
    name: '华夏之光广场',
    seal: '光',
    note: '十二开间花岗岩彩石浮雕墙，午后斜阳质感最明。',
    x: 571.0,
    z: 407.0,
    lookAt: [591.5, 158.0, 381.0],
    radius: 22,
    pitch: 0.07,
    bestHour: 16.5,
  },
  {
    id: 'valley-bridges',
    name: '揽胜亭双桥',
    seal: '亭',
    note: '南北石桥渡水入心岛，六角重檐映碧潭。',
    x: 661.2,
    z: 644.6,
    lookAt: [654.0, 157.8, 636.0],
    radius: 14,
    pitch: 0.09,
    bestHour: 10.0,
  },
  {
    id: 'camel-lookout',
    name: '观驼亭',
    seal: '驼',
    note: '壶山赤霞隔潭相望，薄暮灯影与倒影同框。',
    x: 868.0,
    z: 839.0,
    lookAt: [828.5, 168.0, 797.1],
    radius: 16,
    pitch: 0.14,
    bestHour: 17.5,
  },
  {
    id: 'tuofeng-gate',
    name: '七星驼峰门',
    seal: '峰',
    note: '七星景区正门重檐牌坊，入夜宫灯暖照。',
    x: 756.0,
    z: 937.5,
    lookAt: [753.5, 158.0, 930.2],
    radius: 14,
    pitch: 0.12,
    bestHour: 19.5,
  },
  {
    id: 'guihai-beilin',
    name: '桂海碑林门',
    seal: '碑',
    note: '月牙山麓古石刻门廊，桂影清幽。',
    x: 100.5,
    z: 694.5,
    lookAt: [107.4, 154.2, 690.9],
    radius: 13,
    pitch: 0.1,
    bestHour: 15.0,
  },
] as const

/**
 * Active rest anchors & reserved casual gameplay hooks inside Seven Star Park.
 * All anchors obey Violence Scale A and remain strictly outside campus quiet zones.
 */
export const QIXING_LEISURE_HOOKS: readonly QixingLeisureHook[] = [
  {
    id: 'rest-lansheng-pavilion',
    kind: 'rest',
    name: '揽胜亭小憩',
    seal: '憩',
    x: 654.0,
    z: 636.0,
    radius: 3.6,
    enabled: true,
    note: '湖心六角亭长椅小憩，恢复体力。',
  },
  {
    id: 'rest-guantuo-pavilion',
    kind: 'rest',
    name: '观驼亭小憩',
    seal: '憩',
    x: 874.5,
    z: 839.0,
    radius: 3.6,
    enabled: true,
    note: '临水观驼亭倚栏小憩，恢复体力。',
  },
  {
    id: 'rest-huaxia-bench',
    kind: 'rest',
    name: '广场石凳小憩',
    seal: '憩',
    x: 560.8,
    z: 391.6,
    radius: 3.6,
    enabled: true,
    note: '桂荫石凳稍作歇息，恢复体力。',
  },
  {
    id: 'rest-east-ring',
    kind: 'rest',
    name: '普陀东环石凳',
    seal: '憩',
    x: 822.9,
    z: 533.9,
    radius: 4.0,
    enabled: true,
    note: '普陀山麓环道林荫小憩，恢复体力。',
  },
  // Extensible future casual hooks (inactive in UI until their mini-game module attaches via `qixing:hook`).
  {
    id: 'hook-pond-koi',
    kind: 'pond_feed',
    name: '谷地水塘观鱼位',
    seal: '鱼',
    x: 660.5,
    z: 645.0,
    radius: 5.0,
    enabled: false,
    note: '预留：湖畔喂鱼与水纹观景轻互动挂钩。',
  },
  {
    id: 'hook-beilin-rubbing',
    kind: 'stele_rubbing',
    name: '桂海碑林拓碑位',
    seal: '拓',
    x: 112.0,
    z: 686.0,
    radius: 5.0,
    enabled: false,
    note: '预留：碑刻赏读与纸拓轻互动挂钩。',
  },
  {
    id: 'hook-camel-tea',
    kind: 'tea_stall',
    name: '观驼亭油茶位',
    seal: '茶',
    x: 867.0,
    z: 848.5,
    radius: 5.0,
    enabled: false,
    note: '预留：桂花油茶休憩摊位轻互动挂钩。',
  },
] as const

export function isInsideQixingPark(x: number, z: number): boolean {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return false
  if (
    x < QIXING_PARK_BOUNDS.minX ||
    x > QIXING_PARK_BOUNDS.maxX ||
    z < QIXING_PARK_BOUNDS.minZ ||
    z > QIXING_PARK_BOUNDS.maxZ
  ) {
    return false
  }
  if (!pointInPolygon(x, z, QIXING_PARK_POLYGON)) return false
  return !isPointInQuietZone(x, z)
}

/**
 * Yaw in Guilin walker convention where forward sightline points along (-sin(yaw), -cos(yaw)),
 * matching `web/src/play/spots.ts` `yawToward` and `walker.face(yaw, pitch)`.
 */
export function yawToTarget(fromX: number, fromZ: number, toX: number, toZ: number): number {
  return Math.atan2(-(toX - fromX), -(toZ - fromZ))
}

export function findNearestQixingSite(x: number, z: number): {site: QixingScenicSite; distance: number} | null {
  let best: {site: QixingScenicSite; distance: number} | null = null
  for (const site of QIXING_SITES) {
    const dist = Math.hypot(x - site.x, z - site.z)
    if (dist <= site.radius && (!best || dist < best.distance)) {
      best = {site, distance: dist}
    }
  }
  return best
}

export function findNearestQixingRest(x: number, z: number): {hook: QixingLeisureHook; distance: number} | null {
  let best: {hook: QixingLeisureHook; distance: number} | null = null
  for (const hook of QIXING_LEISURE_HOOKS) {
    if (!hook.enabled) continue
    const dist = Math.hypot(x - hook.x, z - hook.z)
    if (dist <= hook.radius && (!best || dist < best.distance)) {
      best = {hook, distance: dist}
    }
  }
  return best
}

export function nextQixingSite(currentId: string): QixingScenicSite {
  const idx = QIXING_SITES.findIndex(s => s.id === currentId)
  return QIXING_SITES[(idx + 1 + QIXING_SITES.length) % QIXING_SITES.length]
}
