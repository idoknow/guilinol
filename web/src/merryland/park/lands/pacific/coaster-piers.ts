// @frame survey
/**
 * 破浪过山车立柱位（纯数据，node 可直接导入）：coaster.ts 照此立墩，排队迷宫规划预占同一份陆上墩碰撞。
 * 两档轨道采样密度 / 墩距不同，墩位不同；迷宫预占两档并集，两档迷宫框一致。
 */
import * as THREE from 'three'
import { MLD_SITES, type MldObstacle } from '../../../contract.ts'
import { isWater } from '../../../collision.ts'
import { BED_Y, groundHeight } from '../../terrain.ts'
import { pathClearance } from '../placing.ts'
import { COASTER_PTS } from './coaster-course.ts'
import { makeTrack, trackAt, type Track } from './track.ts'

/** 两档轨道（桌面每段 14 采样、移动 10）。 */
export function coasterTrack(desk: boolean): Track {
  return makeTrack(COASTER_PTS, true, desk ? 14 : 10)
}

/** 立柱落脚高：水面落湖床、陆地落地面。 */
export const pierFootY = (x: number, z: number): number => (isWater(x, z) ? BED_Y : groundHeight(x, z))

function inStation(x: number, z: number): boolean {
  const s = MLD_SITES.coasterStation
  return Math.abs(x - s.x) < s.hw + 0.5 && Math.abs(z - s.z) < s.hd + 0.5
}

export interface PierSpot {
  /** 墩距网格起点弧长（桌面隔一个墩配火山岩墩脚按它数）。 */
  readonly s0: number
  /** 实际落墩弧长（压园路 / 站房时沿轨挪过）。 */
  readonly s: number
  readonly x: number
  readonly z: number
  readonly yaw: number
  /** 墩顶（轨下 0.82 m）与落脚高、墩高。 */
  readonly top: number
  readonly g: number
  readonly h: number
  /** 陆上墩（进碰撞、清树）。 */
  readonly land: boolean
  /** 陆上墩碰撞半径（A 字架按外撇放大）。 */
  readonly r: number
}

/**
 * 墩距：桌面 6.5 m / 移动 13 m（V2-E：原 12 m → 桌面 2 倍，移动墩落在桌面墩网格的隔一个上，两档陆上墩同位、迷宫预占一份、两档迷宫框一致）。
 */
export const pierGap = (desk: boolean): number => (desk ? 6.5 : 13)

/** 立墩：墩距 pierGap；压园路 / 站房内就沿轨挪 ±1 … ±3 m，挪不开就跳过（跨度 ≤ 2 倍间距）；墩高 < 0.4 m 不立。 */
export function coasterPierSpots(tr: Track, desk: boolean): PierSpot[] {
  const out: PierSpot[] = []
  const P = new THREE.Vector3()
  const Q = new THREE.Vector3()
  const gap = pierGap(desk)
  for (let s0 = 0; s0 < tr.len; s0 += gap) {
    let s: number | null = null
    for (const d of [0, 1, -1, 2, -2, 3, -3]) {
      trackAt(tr, s0 + d, P)
      if (P.y < 1.0 || inStation(P.x, P.z)) break
      if (pathClearance(P.x, P.z) > 0.6) {
        s = s0 + d
        break
      }
    }
    if (s === null) continue
    trackAt(tr, s, P)
    trackAt(tr, s + 0.8, Q)
    const yaw = Math.atan2(Q.x - P.x, Q.z - P.z)
    const top = P.y - 0.82
    const g = pierFootY(P.x, P.z)
    const h = top - g
    if (h < 0.4) continue
    out.push({ s0, s, x: P.x, z: P.z, yaw, top, g, h, land: !isWater(P.x, P.z), r: h < 16 ? 0.45 : 0.6 + 0.07 * h * 0.6 })
  }
  return out
}

export function pierObstacle(p: PierSpot): MldObstacle {
  return { kind: 'circle', x: p.x, z: p.z, r: p.r, label: 'coaster-support' }
}

/** 两档陆上墩碰撞并集（迷宫规划预占）。 */
export function coasterPierObstacles(): MldObstacle[] {
  return [true, false].flatMap(desk => coasterPierSpots(coasterTrack(desk), desk).filter(p => p.land).map(pierObstacle))
}
