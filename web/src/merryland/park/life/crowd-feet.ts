/**
 * IDOK-644 V2 人群脚高：NPC 显示位按需重取脚下地面高（`crowd.ts` 逐人调用）。
 * - 平地每走 FOOT_FLAT_M 才取一次 floorAt（省调用）。
 * - 台阶 / 陡坡（量到的坡度 > FOOT_STEEP_SLOPE）每走 FOOT_STEEP_M 就取，脚高逐帧跟地，不再一顿一顿。
 * - 判成平地那一步再往前、左、右各探 FOOT_FLAT_M（身后就是上一个取样点）：身边 0.3 m 内有台阶（含路口拐弯踏上去）就改密取，
 *   进台阶第一步不跳一大截；平地每 0.3 m 共 4 次 floorAt。跨度 > FOOT_JUMP_M（重生 / 落站台 / 出圈再进）不拿两点连线判坡，改探东南西北。
 * 位移用 |dx| + |dz|（与旧版 0.3 m 门限同口径），坡度用水平直线距离。
 */

export const FOOT_FLAT_M = 0.3
export const FOOT_STEEP_M = 0.02
export const FOOT_STEEP_SLOPE = 0.12
/** 两次取样跨度超过它就不是「走过来的」（瞬移 / 重入），连线坡度不作数。 */
export const FOOT_JUMP_M = 1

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
    steep = h <= FOOT_JUMP_M && Math.abs(y - s.y[i]) > FOOT_STEEP_SLOPE * h ? 1 : 0
    if (!steep) steep = h <= FOOT_JUMP_M ? stairAhead(x, z, y, dx / h, dz / h, floor) : stairNear(x, z, y, floor)
  }
  s.x[i] = x
  s.z[i] = z
  s.y[i] = y
  s.steep[i] = steep
  return y
}

const PROBE_DY = FOOT_STEEP_SLOPE * FOOT_FLAT_M

/** 走过来的（ux, uz 走向单位向量）：前、左、右各探 FOOT_FLAT_M（身后 0.3 m 就是上一个取样点，已知平）。 */
function stairAhead(x: number, z: number, y: number, ux: number, uz: number, floor: (x: number, z: number) => number): number {
  const r = FOOT_FLAT_M
  if (Math.abs(floor(x + ux * r, z + uz * r) - y) > PROBE_DY) return 1
  if (Math.abs(floor(x - uz * r, z + ux * r) - y) > PROBE_DY) return 1
  return Math.abs(floor(x + uz * r, z - ux * r) - y) > PROBE_DY ? 1 : 0
}

/** 瞬移来的（没有走向）：东南西北各探 FOOT_FLAT_M。 */
function stairNear(x: number, z: number, y: number, floor: (x: number, z: number) => number): number {
  const r = FOOT_FLAT_M
  if (Math.abs(floor(x + r, z) - y) > PROBE_DY) return 1
  if (Math.abs(floor(x - r, z) - y) > PROBE_DY) return 1
  if (Math.abs(floor(x, z + r) - y) > PROBE_DY) return 1
  return Math.abs(floor(x, z - r) - y) > PROBE_DY ? 1 : 0
}
