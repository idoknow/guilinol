/**
 * 飞艇冲浪船（12-10 重做，照实拍：橘红敞篷长船、4 排 × 4 座藏青长凳、黄扶杆、黑胶防撞圈、船头上翘带编号牌）。
 *
 * 部件局部系：原点 = 槽心（trackPose 已抬 0.05），+z = 船头 / 前进方向，+x = 左舷，y 向上。
 * 船内外都是实心盒子拼的，片区 partRig 烘焙一次、每帧只改矩阵；座位眼位表和画船用同一组常数。
 */
import type * as THREE from 'three'
import type {Kit} from '../../../kit.ts'

const HULL = 0xe8642c
const HULL_D = 0xc24c1e
const BUMPER = 0x262626
const RIM = 0xf4ead2
const FLOOR = 0x3a3f47
const BENCH = 0x24468a
const BENCH_D = 0x1b3568
const BAR = 0xf2c81e
const PLATE = 0xf6ecd4
const DIGIT = 0x1f2d4a

export const SURF_ROWS = 4
export const SURF_COLS = 4
export const SURF_SEATS = SURF_ROWS * SURF_COLS
/** 座面顶高（船局部 y）。 */
export const SURF_SEAT_TOP = 0.53
/** 坐姿眼高（船局部 y）。 */
export const SURF_EYE_Y = 1.32
/** 扶杆：在本排座位前 BAR_DZ、高 BAR_Y（第 0 排装在船头立柱上，其余装在前一排靠背后面）。 */
export const SURF_BAR_DZ = 0.46
export const SURF_BAR_Y = 0.88
/** 第一视角视线（船局部，略低头看前方水槽）。 */
export const SURF_LOOK: readonly [number, number, number] = [0, -0.06, 1]

/** 第 r 排座位中心 z（0 = 最前排）。 */
export const surfRowZ = (r: number): number => 1.35 - r * 0.98
/** 第 c 列座位中心 x（0 = 最左舷）。 */
export const surfColX = (c: number): number => (1.5 - c) * 0.42

/** 座位 i（0..15，行优先：0–3 第一排）的眼位（船局部）。 */
export function surfSeatEye(i: number, out: THREE.Vector3): THREE.Vector3 {
  const k = ((Math.floor(i) % SURF_SEATS) + SURF_SEATS) % SURF_SEATS
  return out.set(surfColX(k % SURF_COLS), SURF_EYE_Y, surfRowZ(Math.floor(k / SURF_COLS)))
}

/** 七段数码：a 顶 b 右上 c 右下 d 底 e 左下 f 左上 g 中。 */
const SEGS: Readonly<Record<number, string>> = {1: 'bc', 2: 'abged', 3: 'abgcd'}

function digit(k: Kit, n: number): void {
  const L = 0.15
  const W = 0.035
  const on = SEGS[n] ?? SEGS[1]!
  const at: Record<string, [number, number, number, number]> = {
    a: [0, L, L, W],
    g: [0, 0, L, W],
    d: [0, -L, L, W],
    b: [L / 2, L / 2, W, L],
    c: [L / 2, -L / 2, W, L],
    f: [-L / 2, L / 2, W, L],
    e: [-L / 2, -L / 2, W, L],
  }
  // 牌面朝 +z（船头外）：站在船前看牌的人面朝 −z，他的右手边 = +x（左舷），所以 b / c 在 +x
  for (const s of on) {
    const [x, y, w, h] = at[s]!
    k.box(DIGIT, w, h, 0.02, x, y, 0.025)
  }
}

/** 画一条船；num = 船号（1..3，画在船头牌上）。desk = 桌面档（多画扶杆立柱与船尾翘边）。 */
export function drawSurfBoat(k: Kit, num: number, desk: boolean): void {
  // 船身：船底 + 两舷 + 船尾板（敞篷，人坐在里面）；两舷一直接到船艏板，前甲板底下不漏空
  k.box(HULL, 1.92, 0.08, 5.55, 0, -0.02, 0.175)
  for (const e of [-1, 1]) k.box(HULL, 0.14, 0.88, 5.55, e * 0.89, 0.38, 0.175)
  k.box(HULL, 1.92, 0.88, 0.14, 0, 0.38, -2.53)
  // 黑胶防撞圈 + 舷沿米白压条
  k.box(BUMPER, 2.04, 0.16, 5.62, 0, 0.36, 0.2)
  for (const e of [-1, 1]) k.box(RIM, 0.2, 0.05, 5.4, e * 0.89, 0.84, 0.15)
  k.box(RIM, 1.92, 0.05, 0.2, 0, 0.84, -2.53)
  // 船头：敞口船艏舱（前排往前看是两道米白舷沿收向船艏板，不是一整块平甲板）+ 艏尖短盖 + 前倾船艏板 + 编号牌
  k.box(HULL, 1.92, 0.1, 0.42, 0, 0.72, 2.78, 0, -0.2)
  k.box(HULL_D, 1.92, 0.8, 0.14, 0, 0.46, 2.98, 0, 0.26)
  k.box(BUMPER, 2.0, 0.14, 0.2, 0, 0.3, 3.0)
  const plate = k.at(0, 0.52, 3.07, 0, 0.26)
  plate.box(PLATE, 0.5, 0.42, 0.03, 0, 0, 0)
  digit(plate, num)
  if (desk) k.box(HULL, 1.92, 0.16, 0.5, 0, 0.9, -2.3, 0, 0.18)
  // 舱底（脚踩这里：坐姿脚底 ≈ 座面 − 0.52）
  k.box(FLOOR, 1.64, 0.03, 5.1, 0, 0.025, 0.1)
  // 4 排藏青长凳：座面 + 后仰靠背；扶杆（第 0 排在船头立柱上，其余在前排靠背后）
  for (let r = 0; r < SURF_ROWS; r++) {
    const z = surfRowZ(r)
    k.box(BENCH, 1.64, 0.12, 0.46, 0, SURF_SEAT_TOP - 0.06, z - 0.05)
    k.box(BENCH_D, 1.64, SURF_SEAT_TOP - 0.16, 0.4, 0, (SURF_SEAT_TOP - 0.12) / 2 + 0.02, z - 0.08)
    k.box(BENCH, 1.64, 0.44, 0.1, 0, 0.74, z - 0.33, 0, -0.12)
    k.box(BAR, 1.5, 0.05, 0.05, 0, SURF_BAR_Y, z + SURF_BAR_DZ)
    if (r === 0 && desk)
      for (const e of [-1, 1]) k.box(BAR, 0.05, 0.4, 0.05, e * 0.72, SURF_BAR_Y - 0.2, z + SURF_BAR_DZ)
  }
}
