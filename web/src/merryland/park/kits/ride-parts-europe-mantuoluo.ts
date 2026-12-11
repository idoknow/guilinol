// @frame plan
/**
 * IDOK-644 欧洲区 / 曼陀罗区共用的乘坐部件：步行参观的第一视角路线（registerTour）。
 * - 路线 = 按秒排的关键点（场地局部坐标 + 眼高 + 视线目标），位置走 Catmull-Rom、视线目标线性插值；
 * - 眼高按「当地地面 + ly」算（台阶 / 室内地坪写进 ly），视线目标高按场地基准高 + ly；
 * - 一趟参观的起点 = 座位函数两次调用间隔超过 SEAT_GAP_S 的那一帧（和 ride-session 的会话开始对齐）。
 */
import { registerSeat } from '../life/seats.ts'
import { groundHeight } from '../terrain.ts'

/** 两次座位调用间隔超过这么久 = 新一趟参观。 */
const SEAT_GAP_S = 0.75

/** 参观关键点：t 秒到 at（局部 x, 眼高, 局部 z），视线看 look（局部 x, 高, 局部 z）。 */
export interface TourKey {
  readonly t: number
  readonly at: readonly [number, number, number]
  readonly look: readonly [number, number, number]
}

/** 场地局部系：原点 (x, y, z)，局部 +z 朝 ry（与 kits/legacy.ts place / world 同一约定）。 */
export interface TourFrame {
  readonly x: number
  readonly y: number
  readonly z: number
  readonly ry: number
}

/** ride-session 参观时长：clamp(cycleS × 0.6, 18, 40)。 */
export function tourDuration(cycleS: number): number {
  return Math.min(40, Math.max(18, cycleS * 0.6))
}

const cr = (p0: number, p1: number, p2: number, p3: number, f: number) =>
  0.5 * (2 * p1 + (p2 - p0) * f + (2 * p0 - 5 * p1 + 4 * p2 - p3) * f * f + (3 * p1 - p0 - 3 * p2 + p3) * f * f * f)

/** 登记步行参观座位（keys 按 t 递增，首点 t = 0）。 */
export function registerTour(b: object, attractionId: string, o: TourFrame, keys: readonly TourKey[]): void {
  const n = keys.length
  if (n < 2) return
  const c = Math.cos(o.ry)
  const s = Math.sin(o.ry)
  let seatT = -Infinity
  let t0 = 0
  registerSeat(b, attractionId, (t, seat, fwd) => {
    if (!(t >= seatT && t - seatT < SEAT_GAP_S)) t0 = t
    seatT = t
    const u = Math.min(Math.max(t - t0, 0), keys[n - 1].t)
    let i = 0
    while (i < n - 2 && u > keys[i + 1].t) i++
    const a = keys[i]
    const z = keys[i + 1]
    const f = Math.min(1, Math.max(0, (u - a.t) / Math.max(1e-3, z.t - a.t)))
    const p0 = keys[Math.max(0, i - 1)].at
    const p3 = keys[Math.min(n - 1, i + 2)].at
    const lx = cr(p0[0], a.at[0], z.at[0], p3[0], f)
    const ly = cr(p0[1], a.at[1], z.at[1], p3[1], f)
    const lz = cr(p0[2], a.at[2], z.at[2], p3[2], f)
    const wx = o.x + lx * c + lz * s
    const wz = o.z - lx * s + lz * c
    seat.set(wx, groundHeight(wx, wz) + ly, wz)
    // 视线目标：段内平滑过渡
    const g = f * f * (3 - 2 * f)
    const tx = a.look[0] + (z.look[0] - a.look[0]) * g
    const ty = a.look[1] + (z.look[1] - a.look[1]) * g
    const tz = a.look[2] + (z.look[2] - a.look[2]) * g
    fwd.set(o.x + tx * c + tz * s - wx, o.y + ty - seat.y, o.z - tx * s + tz * c - wz)
    return true
  })
}
