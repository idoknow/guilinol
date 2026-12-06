/**
 * IDOK-644 V2 人群脚高：NPC 显示位按需重取脚下地面高（`crowd.ts` 逐人调用）。
 * - 平地每走 FOOT_FLAT_M 才取一次 floorAt（省调用）。
 * - 台阶 / 陡坡（量到的坡度 > FOOT_STEEP_SLOPE）每走 FOOT_STEEP_M 就取，脚高逐帧跟地，不再一顿一顿。
 * - 平地那一步顺着走向往前探 FOOT_FLAT_M：前面要上下台阶就提前改密取，进台阶第一步不跳一大截。
 * 位移用 |dx| + |dz|（与旧版 0.3 m 门限同口径），坡度用水平直线距离。
 */

export const FOOT_FLAT_M = 0.3
export const FOOT_STEEP_M = 0.02
export const FOOT_STEEP_SLOPE = 0.12

/** 逐人状态（按 agent.id 下标）；x / z 初值 Infinity = 还没取过。 */
export interface FootState {
  readonly x: Float32Array
  readonly z: Float32Array
  readonly y: Float32Array
  readonly steep: Uint8Array
}

export function makeFootState(n: number): FootState {
  return {
    x: new Float32Array(n).fill(Infinity),
    z: new Float32Array(n).fill(Infinity),
    y: new Float32Array(n),
    steep: new Uint8Array(n),
  }
}

/** i 号人站在 (x, z) 时的脚下地面高；该重取才调 floor。 */
export function footFloor(s: FootState, i: number, x: number, z: number, floor: (x: number, z: number) => number): number {
  const dx = x - s.x[i]
  const dz = z - s.z[i]
  const moved = Math.abs(dx) + Math.abs(dz)
  if (!(moved > FOOT_FLAT_M || (s.steep[i] === 1 && moved > FOOT_STEEP_M))) return s.y[i]
  const y = floor(x, z)
  let steep = 1
  if (Number.isFinite(moved)) {
    // 首次取（moved = Infinity）没有走向可探：先按陡处密取一步，下一步再判
    const h = Math.hypot(dx, dz)
    steep = Math.abs(y - s.y[i]) > FOOT_STEEP_SLOPE * h ? 1 : 0
    if (!steep) {
      const k = FOOT_FLAT_M / h
      steep = Math.abs(floor(x + dx * k, z + dz * k) - y) > FOOT_STEEP_SLOPE * FOOT_FLAT_M ? 1 : 0
    }
  }
  s.x[i] = x
  s.z[i] = z
  s.y[i] = y
  s.steep[i] = steep
  return y
}
