import { MLD_SITES } from '../../../contract.ts'
import type { SeatFn } from '../../life/seats.ts'
import { rideDuration } from '../../play/ride-flow.ts'
import { groundHeight } from '../../terrain.ts'

const site = MLD_SITES.yuelao
export const CAPACITY = 12
const duration = rideDuration(45)
// 正阶进殿，绕过供案从西门下阶，沿北岸看三重檐，到东岸交回出口闸。
// 首段多留四米正阶供后排候场；末段是东岸平地，各排到出口的连线均在岸上。
const path = [
  [0, 0, 7.55], [0, 0, 5.8], [0, .75, 4.92], [0, .75, 3.15],
  [0, .75, 1.4], [-.22, .75, .73], [-.77, .75, .2], [-1.5, .75, 0],
  [-4.75, .75, -.12], [-5.14, .5, -.32], [-5.43, .1, -.68], [-5.48, 0, -1.18], [-5.32, 0, -1.7],
  [-4.64, 0, -3.25], [-3.2, 0, -4.65], [-1.65, 0, -5.2],
  [0, 0, -5.35], [1.65, 0, -5.2], [3.2, 0, -4.65], [4.65, 0, -4.05],
  [5.28, 0, -3.2], [5.28, 0, -.65], [5.28, 0, 1.65],
] as const
const distances = [0]
for (let i = 1; i < path.length; i++) {
  const a = path[i - 1], b = path[i]
  distances.push(distances[i - 1] + Math.hypot(b[0] - a[0], b[2] - a[2]))
}
const end = distances[distances.length - 1]
const ramp = (u: number) => u * (.85 + .15 * u * (3 - 2 * u))
/** 岸上回望阁檐的抬头量（叠在 .55 上；离阁心 ≈ 5.3 m 时仰 ≈ 15°）。 */
const LOOK_UP = .85

function point(d: number, axis: 0 | 1 | 2) {
  let i = 1
  while (i < path.length - 1 && d > distances[i]) i++
  const u = (d - distances[i - 1]) / (distances[i] - distances[i - 1])
  return path[i - 1][axis] + (path[i][axis] - path[i - 1][axis]) * u
}

export const tourSeat: SeatFn = (_t, eye, forward, ctx) => {
  const slot = ctx?.slot ?? 0
  if (!Number.isInteger(slot) || slot < 0 || slot >= CAPACITY) return false
  let t = 0
  if (ctx?.stage === 'ride') t = Math.min(duration, Math.max(0, ctx.rideT))
  if (ctx?.stage === 'landed') t = duration
  // 两列六排由窄闸进出，参观时拉成单列；每个 slot 的里程单调递增。
  const row = Math.floor(slot / 2)
  const entry = distances[3] - row * .85
  const arrival = end - row * .85
  const first = distances[3] + .5 + (CAPACITY - 1 - slot) * 1.98
  const last = first + 3.4
  const joining = ramp(Math.min(1, t / 10))
  const leaving = ramp(Math.max(0, (t - 15) / (duration - 15)))
  const d = t < 10 ? entry + (first - entry) * joining
    : t < 15 ? first + (last - first) * (t - 10) / 5
    : last + (arrival - last) * leaving
  const side = (slot % 2 === 0 ? -.42 : .42) * (1 - joining + leaving)
  const dx = point(d + .7, 0) - point(d - .7, 0)
  const dz = point(d + .7, 2) - point(d - .7, 2)
  const norm = Math.hypot(dx, dz)
  const x = point(d, 0) - side * dz / norm
  const z = point(d, 2) + side * dx / norm
  eye.set(site.x + x, groundHeight(site.x, site.z) + 1.6 + point(d, 1), site.z + z)
  // 殿内看金身，沿岸回望阁檐，连续改变视线目标。岸上仰角收到 ≈ 15°（V2-CAMFIX：原 +3 仰 35° 正对挑檐底梁），看全首层立面和下两重檐。
  const outside = Math.min(1, Math.max(0, (Math.hypot(x, z) - 3) / 2))
  forward.set(-x, .55 + outside * LOOK_UP, -2.25 * (1 - outside) - z).normalize()
  return true
}

/** 27 秒殿内巡礼三幕（与 oracle.ts 状态机同边界）：0..9s 敬香聚气，9..17s 摇筒问卜，17s 起环岛放灯；越界 / 非法取端点幕。 */
export function tourPhase(rideT: number): 'incense' | 'oracle' | 'lantern' {
  if (!Number.isFinite(rideT) || rideT < 9) return 'incense'
  if (rideT < 17) return 'oracle'
  return 'lantern'
}
