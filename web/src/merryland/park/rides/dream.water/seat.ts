import * as THREE from 'three'
import type { SeatFn } from '../../life/seats.ts'

type Point = readonly [number, number, number]
export const WATER_CAPACITY = 20
export const RIDE_SECONDS = 40

/** 槽面和乘客共用同一档折线，低模弦线内侧也不会悬空。 */
export function blueSlide(mobile: boolean): Point[] {
  const n = mobile ? 16 : 24
  const points: Point[] = Array.from({ length: n + 1 }, (_, i) => {
    const u = i / n
    const a = -Math.PI / 2 + 2.5 * Math.PI * u
    return [6.2 * Math.sin(a), 9.2 - 8.6 * u, -2 + 6.2 * Math.cos(a)]
  })
  points.push([2, 0.45, 4.2])
  return points
}

/** 折线各腿按弧长分配时间；首尾沿西栏内侧排成两列，避开操作亭。 */
export function waterSeat(site: THREE.Matrix4, mobile: boolean): SeatFn {
  const points: THREE.Vector3[] = []
  const times: number[] = []
  function leg(end: number, path: readonly Point[]) {
    const start = times.at(-1) ?? 0
    const origin = points.length
    let length = 0
    for (const p of path) {
      const v = new THREE.Vector3(...p)
      if (points.length) length += v.distanceTo(points[points.length - 1])
      points.push(v)
      times.push(length)
    }
    for (let i = origin; i < times.length; i++) times[i] = start + (end - start) * times[i] / length
  }
  leg(7, [[-9.8, 1.6, 0], [-9.8, 1.6, -10.6]])
  leg(15, [[-9.6, 1.6, -10.6], [-0.6, 10.6, -10.6]])
  leg(22, [[0.5, 10.6, -10.2], [0.5, 10.6, -5.9], [-1.2, 10.6, -4.6], [-3.9, 10.6, -2], [-5.6, 10.6, -2]])
  const slide = blueSlide(mobile).map(([x, y, z]): Point => [x, y + 0.95, z])
  leg(23.5, [slide[0]])
  leg(31.5, slide.slice(1))
  leg(33, [[2.7, 0.9, 4.6]])
  leg(39, [[2.5, 1.45, 6.8], [-3.4, 1.6, 7.6], [-9.8, 1.6, 8.2]])
  leg(46, [[-9.8, 1.6, 0.8]])

  function at(t: number, out: THREE.Vector3) {
    if (t > 23.5 && t < 31.5) {
      const u = (t - 23.5) / 8
      t = 23.5 + 8 * u * (0.7 + 0.3 * u)
    }
    const i = times.findIndex(time => time >= t)
    if (i < 0) return out.copy(points[points.length - 1])
    if (i === 0) return out.copy(points[0])
    return out.lerpVectors(points[i - 1], points[i], (t - times[i - 1]) / (times[i] - times[i - 1]))
  }
  const behind = new THREE.Vector3()
  const legacy = new WeakMap<THREE.Vector3, { start: number; last: number }>()
  return (clock, eye, fwd, ctx) => {
    let elapsed: number
    if (ctx) {
      elapsed = ctx.stage === 'landed' ? RIDE_SECONDS : ctx.rideT
    } else {
      // 老入口没有阶段信息；输出向量属于该乘客，停读或时钟回拨即重新上座。
      let trip = legacy.get(eye)
      if (!trip || clock < trip.last || clock - trip.last > 0.75) {
        trip = { start: clock, last: clock }
        legacy.set(eye, trip)
      }
      trip.last = clock
      elapsed = clock - trip.start
    }
    const slot = (ctx?.slot ?? 0) % WATER_CAPACITY
    const u = Math.max(0, Math.min(1, elapsed / RIDE_SECONDS))
    const t = 6 * slot / (WATER_CAPACITY - 1) + RIDE_SECONDS * u
    at(t, eye)
    // 岸边两列错身，进楼梯和滑槽前收为单列。
    const bank = Math.min(1, Math.max(0, 7 - t, t - 39))
    eye.x += (slot % 2 ? 0.24 : -0.24) * bank
    eye.applyMatrix4(site)
    at(t + 0.4, fwd).sub(at(t - 0.4, behind))
    fwd.y *= 0.45
    fwd.transformDirection(site)
    return true
  }
}
