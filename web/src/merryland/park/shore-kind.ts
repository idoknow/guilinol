/**
 * 驳岸立面分类（V2-E §7-5b 临水驳岸统一）：`landscape.ts buildShoreWalls` 与单测同一函数。
 *
 * - 城台临水边（岸线施工高 ≥ TERRACE_SHORE_R，含台边放坡入水的一段）：一律石砌驳岸，色同台边挡土墙 / 压顶矮墙；
 *   台面抬多高都不算崖（中国城北缘 2.0 m、以后加高的台也一样）。
 * - 其余按自然岸高（岸顶 − 施工高）：< SHORE_CLIFF_H 为青灰条石低岸；峡谷里为红褐层理崖壁，别处为灰白灰岩崖壁。
 */
import { reliefHeight } from './relief.ts'
import { inCanyon } from './terrain.ts'

export type ShoreKind = 'quay' | 'terrace' | 'canyon' | 'lime'

/** 自然岸顶高到这个值（米）起按崖壁出。 */
export const SHORE_CLIFF_H = 2.2
/** 岸线两端施工高取大到这个值（米）起算城台驳岸：对岸被台边放坡带起的 ≤ 0.4 m 仍是低岸。 */
export const TERRACE_SHORE_R = 0.5

/** 城台驳岸立面：顶 = 压顶矮墙立面色，水线以下压暗；压顶条石同低岸。 */
export const TERRACE_SHORE_FACE = 0xb3a994
export const TERRACE_SHORE_WET = 0x6b6558

interface ShorePt {
  readonly x: number
  readonly y: number
  readonly z: number
}

/** 一段岸线 p → q（交点高 y = 地面网格高）的立面类别。 */
export function shoreKind(p: ShorePt, q: ShorePt): ShoreKind {
  const rp = reliefHeight(p.x, p.z)
  const rq = reliefHeight(q.x, q.z)
  if (Math.max(rp, rq) >= TERRACE_SHORE_R) return 'terrace'
  if (inCanyon((p.x + q.x) / 2, (p.z + q.z) / 2)) return 'canyon'
  return Math.max(p.y - rp, q.y - rq) < SHORE_CLIFF_H ? 'quay' : 'lime'
}

/** 带压顶条石、可并段的石砌岸（低岸 / 城台）。 */
export function isMasonryShore(kind: ShoreKind): boolean {
  return kind === 'quay' || kind === 'terrace'
}
