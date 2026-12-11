/**
 * IDOK-644 V2 人群脚高：NPC 显示位按需重取脚下地面高（`crowd.ts` 逐人调用）。
 * - 平地每走 FOOT_FLAT_M 才取一次 floorAt，同时往半距前、前、左、右各探一次（身后就是上一个取样点）：身边 0.3 m 内有台阶
 *   （含路口拐弯踏上去）或窄棱就改密取，进台阶第一步不跳一大截。平地每 0.3 m 共 5 次 floorAt。
 *   取舍（原 4 次）：seatx 把 6 次减到 4 次，减掉的是身后两探（纯冗余）；这次 +1 补的是真缺口——只探 +0.3 m 时，宽 < 0.3 m 的
 *   窄棱整个夹在取样点与前探点之间就看不见，脚陷进棱里（离地可达棱高），密取时也会因此提前退回稀取。加半距探后前方格距 0.15 m，
 *   露出门限以上部分宽 ≥ 0.15 m 的棱（约 0.19 m 高、≥ 0.2 m 宽的三角棱）一定探到；更窄的低于采样分辨率，归地形侧修。
 *   平地 +25%，仍少于 seatx 前的 6 次。
 * - 台阶 / 陡坡（量到的坡度 > FOOT_STEEP_SLOPE）每走 FOOT_STEEP_M 就取，脚高逐帧跟地。0.01 m ≤ 最慢步速 0.77 m/s 在 60 fps 的
 *   每帧位移 0.0128 m，慢走也每帧重取；原 0.02 m 时慢走隔帧取，坡约 5.8 的窄棱上脚高隔帧跳 0.148 m（地面自身每帧 0.074 m）。
 *   陡处代价封顶每人每帧 1 次（台阶口那几帧连前探至多 5 次），与 1.65 m/s 在 60 fps 本来就付的一样。
 * - 跨度 > FOOT_JUMP_M（重生 / 落站台 / 出圈再进）不拿两点连线判坡，改探东南西北各 FOOT_FLAT_M（罕见事件，不加半距）。
 * - 地形尖棱本身（china-west-postern 西 3 m 园路）不在这里修，归地形小遗留单。
 * 位移用 |dx| + |dz|（与旧版 0.3 m 门限同口径），坡度用水平直线距离。
 */

export const FOOT_FLAT_M = 0.3
export const FOOT_STEEP_M = 0.01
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

/** 走过来的（ux, uz 走向单位向量）：半距前（0.5 × FOOT_FLAT_M、半门限）与前、左、右（FOOT_FLAT_M）各探一次（身后 0.3 m 就是上一个取样点，已知平）。 */
function stairAhead(x: number, z: number, y: number, ux: number, uz: number, floor: (x: number, z: number) => number): number {
  const r = FOOT_FLAT_M
  if (Math.abs(floor(x + ux * r * 0.5, z + uz * r * 0.5) - y) > PROBE_DY * 0.5) return 1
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
