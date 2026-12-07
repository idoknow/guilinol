import { Vector3 } from 'three'
import type { SeatFn } from '../../life/seats.ts'
import { rideDuration } from '../../play/ride-flow.ts'
import { groundHeight } from '../../terrain.ts'
import flow from './flow.ts'

export const CAPACITY = 16
const DURATION = rideDuration(60)
const FLOOR = 0.45
export const SEGMENTS = 24
export const RADIUS = 1.64
const CENTER_Z = -0.12
const RISE = 3.05
const EYE = 1.6
/** 闸口候放行微俯（fwd.y，约 7°；V2-CAMFIX 第二段 A）。 */
const GATE_DIP = 0.12

// 双螺旋围绕水晶球，共用这条折线绘制坡面、取脚点。两层净高约 2 m。
export function rampPoint(side: number, i: number, radius = RADIUS): Vector3 {
  const t = i / SEGMENTS
  const a = t * Math.PI * 2
  // 每半转接平一段：横桥与进出坡口的转身区同高，两股坡仍恒差半层。
  const halfTurn = SEGMENTS / 2
  const run = Math.max(0, Math.min(1, (i % halfTurn - 1) / (halfTurn - 2)))
  const rise = (Math.floor(i / halfTurn) + run) * RISE / 2
  return new Vector3(side * radius * Math.cos(a), FLOOR + rise, CENTER_Z - side * radius * Math.sin(a))
}

interface Frame { x: number; y: number; z: number; ry: number; ky?: number }

function polyline(points: Vector3[]) {
  const distances = [0]
  for (let i = 1; i < points.length; i++) distances.push(distances[i - 1] + points[i].distanceTo(points[i - 1]))
  const length = distances[distances.length - 1]
  return { length, sample(d: number, out: Vector3) {
    let i = 1
    while (i < distances.length - 1 && distances[i] < d) i++
    const f = Math.max(0, Math.min(1, (d - distances[i - 1]) / (distances[i] - distances[i - 1])))
    return out.lerpVectors(points[i - 1], points[i], f)
  } }
}

export function pandaSeat(frame: Frame): SeatFn {
  const c = Math.cos(frame.ry), s = Math.sin(frame.ry), ky = frame.ky ?? 1
  const world = (p: Vector3) => new Vector3(frame.x + c * p.x + s * p.z, frame.y + p.y * ky, frame.z - s * p.x + c * p.z)
  const gate = ([x, z]: readonly [number, number]) => new Vector3(x, groundHeight(x, z), z)
  const approach = (side: number) => [
    new Vector3(side * 0.52, 0.15, 3.35), new Vector3(side * 0.52, 0.30, 3.00),
    new Vector3(side * 0.52, FLOOR, 2.62),
    // 贴坡道外缘走到坡脚，避开低处的另一股坡面与双塔基座。
    ...[13, 28, 44, 60, 76, 90].map(degrees => {
      const a = degrees * Math.PI / 180
      return new Vector3(side * 2.32 * Math.sin(a), FLOOR, CENTER_Z + 2.32 * Math.cos(a))
    }),
    rampPoint(side, 0),
  ].map(world)
  const enter = polyline([gate(flow.load), ...approach(1)])
  const leave = polyline([...approach(-1).reverse(), gate(flow.unload)])
  const up = Array.from({ length: SEGMENTS + 1 }, (_, i) => world(rampPoint(1, i)))
  const down = Array.from({ length: SEGMENTS + 1 }, (_, i) => world(rampPoint(-1, SEGMENTS - i)))
  // 顶层横桥，底层从水晶球南侧绕回东坡。西坡脚也是出口分岔。
  const main = polyline([...up, ...down])
  const ring = polyline([...up, ...down, up[0]])
  const exitDistance = main.length
  const headway = ring.length / CAPACITY
  const sample = (d: number, end: number, out: Vector3) => {
    if (d <= 0) return enter.sample(enter.length + d, out)
    if (d >= end) return leave.sample(d - end, out)
    return ring.sample(d % ring.length, out)
  }
  const ahead = new Vector3(), behind = new Vector3()
  const mirror = world(new Vector3(0, 2, -3.05))
  const glance = new Vector3()
  const period = DURATION / 3
  const admissions = new Map<number, { distance: number; last: number }>()
  let previousT = -Infinity, legacyStart = 0
  return (t, eye, fwd, ctx) => {
    if (!ctx && (t < previousT || t - previousT > 0.75)) legacyStart = t
    previousT = t
    const seconds = ctx ? (ctx.stage === 'landed' ? DURATION : ctx.rideT) : t - legacyStart
    const slot = ctx?.slot ?? 0
    // 锁定进门时的园区时钟相位。不同帧按 F 的同班游客登廊后仍各占一个 slot。
    let entry = admissions.get(slot)
    if (!entry || seconds < entry.last) {
      const phase = ((t - seconds) % period + period) % period
      const distance = ((CAPACITY - 1 - slot % CAPACITY) * headway + phase / period * ring.length) % ring.length
      entry = { distance, last: seconds }
      if (!ctx || ctx.stage === 'ride') admissions.set(slot, entry)
    }
    if (ctx && ctx.stage !== 'ride') admissions.delete(slot)
    entry.last = seconds
    const start = entry.distance
    // 首尾按闸口收放队形；中段全员同速，slot 间隔为环长的 1/16。
    const midEnd = start + ring.length
    const end = midEnd + (exitDistance - start + ring.length) % ring.length
    const u = Math.min(1, Math.max(0, seconds / DURATION))
    let d: number
    // 闸口依次放行：同速前进、各自在 1/3 处到 start，已放行的前后恒隔整数个 headway（原线性散开头 5 s 间距 < 0.6 m，镜头钻进前一人头里）
    if (u < 1 / 3) d = Math.max(-enter.length, start - (ring.length + enter.length) * (1 - u * 3))
    else if (u < 2 / 3) d = start + ring.length * (u * 3 - 1)
    else d = midEnd + (end + leave.length - midEnd) * (u * 3 - 2)
    sample(d, end, eye)
    sample(d + 0.85, end, ahead)
    sample(d - 0.85, end, behind)
    fwd.subVectors(ahead, behind).normalize()
    // 门前不再仰看钟楼，改微俯（V2-CAMFIX：0.55 → 0.2 → 第二段 A −GATE_DIP；闸口候放行时平视仍把螺旋坡底扶手压进上沿约 1/3，微俯让塔内地面 / 坡脚占主体）；
    // 进门 2 m 内渐回平视，之后视线沿弯道，环绕 / 自由看交给通用相机。上坡视线放平（坡度抬头会把上一层坡底压进上半屏），下坡照旧随坡低头
    fwd.y = -GATE_DIP * Math.max(0, 1 - (d + enter.length) / 2) + Math.min(0, fwd.y) * 0.4
    eye.y += EYE
    // 横桥正中向魔镜偏转，保持向前分量；桥的两端自然回到行进方向。
    const fromCenter = Math.hypot(eye.x - frame.x, eye.z - frame.z)
    if (eye.y > frame.y + (FLOOR + RISE - 0.1) * ky + EYE && fromCenter < RADIUS) {
      const w = 1 - fromCenter / RADIUS
      fwd.lerp(glance.subVectors(mirror, eye).normalize(), 0.55 * w * w)
    }
    fwd.normalize()
    return true
  }
}
