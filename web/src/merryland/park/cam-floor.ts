/**
 * 镜头落点地形口径（V2-E §7-4 镜头避台）：相机中心最低世界高 = 地面 / 桥面 / 台边压顶矮墙顶 + CAM_GROUND_M，水面 + CAM_WATER_M。
 * 跟拍 clampCamera、臂长地形收短（cam-clear.terrainReach）、乘坐环绕镜头（ride-camera）同一口径；无 THREE / DOM，node 可测。
 * 压顶矮墙体不进镜头三角（走驳岸网格），条带 = 矮墙体外扩相机球半径，墙顶高同 landscape.buildParapets（台面在矮墙中线处 + 墙高）。
 */
import { MLD_PARK_Y, MLD_PLAYER } from '../contract.ts'
import { RELIEF_PARAPET_H, RELIEF_PARAPET_T, RELIEF_WALL_INNER, floorAt, isWater, reliefWalls } from '../collision.ts'
import { CAM_GROUND_M, CAM_WATER_M, ParapetIndex } from './cam-clear.ts'
import { WATER_Y, groundHeight } from './terrain.ts'

let parapets: ParapetIndex | null = null

/** 台边压顶矮墙顶高索引（懒建，与 collision.reliefWalls 同一张表）。 */
export function parapetIndex(): ParapetIndex {
  if (parapets) return parapets
  const mid = RELIEF_WALL_INNER - RELIEF_PARAPET_T / 2
  parapets = new ParapetIndex(
    reliefWalls().map(w => ({
      a: w.a,
      b: w.b,
      nx: w.nx,
      nz: w.nz,
      ya: groundHeight(w.a[0] - w.nx * mid, w.a[1] - w.nz * mid) + RELIEF_PARAPET_H,
      yb: groundHeight(w.b[0] - w.nx * mid, w.b[1] - w.nz * mid) + RELIEF_PARAPET_H,
    })),
    RELIEF_WALL_INNER - RELIEF_PARAPET_T,
    RELIEF_WALL_INNER,
    MLD_PLAYER.camRadius,
  )
  return parapets
}

/** 相机中心最低世界高（地形口径）。 */
export function cameraFloorAt(x: number, z: number): number {
  let g = floorAt(x, z)
  const top = parapetIndex().top(x, z)
  if (top > g) g = top
  const y = MLD_PARK_Y + g + CAM_GROUND_M
  const w = MLD_PARK_Y + WATER_Y + CAM_WATER_M
  return y < w && isWater(x, z) ? w : y
}
