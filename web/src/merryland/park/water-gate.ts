/**
 * 水面倒影门控：主相机画面里看得见水，才画镜像 pass（桌面每帧 9–12 DC）。
 *
 * 在 4 m 地形缓存上做高度场光线步进：先落到水格的水面上即「看得见水」；先钻进陆地（被山坡 / 堤岸挡住）或出网格即看不见。
 * 只算地形遮挡、不算建筑和树，偏保守：误判只会多画一次倒影，不会漏掉画面里的水。
 */
import { GRID, WATER_Y, terrainCache } from './terrain.ts'

/** 屏幕采样（NDC）：横 9 列 × 纵 6 行，纵向只取地平线附近及以下（朝上的射线碰不到水面）。 */
export const GATE_NDC_X: readonly number[] = [-1, -0.75, -0.5, -0.25, 0, 0.25, 0.5, 0.75, 1]
export const GATE_NDC_Y: readonly number[] = [-1, -0.7, -0.45, -0.25, -0.1, 0.05]

/** 园区局部坐标（x / z 同规划系，y 相对园区根节点）下的一条视线是否落在可见水面上。d 须为单位向量。 */
export function rayHitsWater(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxT: number): boolean {
  if (oy <= WATER_Y || dy >= -1e-4) return false
  const tw = (oy - WATER_Y) / -dy
  if (tw > maxT) return false
  const { land, surf } = terrainCache()
  const { x0, z0, step, nx, nz } = GRID
  const cell = (x: number, z: number): number => {
    const i = Math.round((x - x0) / step)
    const j = Math.round((z - z0) / step)
    return i < 0 || j < 0 || i >= nx || j >= nz ? -1 : j * nx + i
  }
  for (let t = 0.5; t < tw; t += 1 + t * 0.02) {
    const k = cell(ox + dx * t, oz + dz * t)
    if (k < 0) return false
    if (surf[k] !== 0 && oy + dy * t < land[k]) return false
  }
  const k = cell(ox + dx * tw, oz + dz * tw)
  return k >= 0 && surf[k] === 0
}

/** 倒影至少要这么多条采样射线落水（9×6 = 54 条，≈ 画面 5%）：只露一条水缝时用天色兜底，省一整遍镜像 pass。 */
export const MIRROR_MIN_HITS = 3
/** 只数这么近的落水点（米）：远处湖面只从楼缝露一条细线（正门广场望向门楼后 180–255 m 的湖），
 *  掠射角下倒影本就接近天色，不值一整遍镜像 pass；以水为主体的机位落水点都在 90 m 内。 */
export const MIRROR_NEAR_M = 150
/** 倒影开 / 关渐变时长（秒）：走近水边时倒影淡入、离开时淡出，不突然蹦出来。 */
export const MIRROR_FADE_S = 0.35

/** 倒影权重一步：on = 该画倒影；返回 [0, 1]，0 时整遍镜像 pass 可省。 */
export function stepMirrorWeight(w: number, on: boolean, dt: number): number {
  const k = Math.max(0, dt) / MIRROR_FADE_S
  return on ? Math.min(1, w + k) : Math.max(0, w - k)
}
