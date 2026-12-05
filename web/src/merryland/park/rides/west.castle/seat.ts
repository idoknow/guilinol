import { Vector3 } from 'three'
import type { SeatFn } from '../../life/seats.ts'

// 与 magicCastle 的 place 原点、faceRoad 及地面高一致，单测用实际地形核对。
export const facadeYaw = Math.PI / 4
export const hall = {
  x: 222 - 3.75 * Math.sin(facadeYaw),
  z: 58 - 3.75 * Math.cos(facadeYaw),
  yaw: facadeYaw + Math.PI / 2,
}
export const stageZ = -4.75
export const rows = 8
export const columns = 5

export function chair(row: number, column: number) {
  return {
    x: (column - 2) * 0.75,
    z: -2.85 + row * 0.87,
    y: 0.48 + row * 0.18,
  }
}

function world(x: number, y: number, z: number) {
  const c = Math.cos(hall.yaw), s = Math.sin(hall.yaw)
  return new Vector3(hall.x + c * x + s * z, y, hall.z - s * x + c * z)
}

// 洞口、侧走道、本排前沿、座面。散场沿原侧走道返回洞口，随后从独立下客点离开。
const mouth = world(-6.2, 1.6, 0)
const stage = world(0, 2.05, stageZ)
const routes = Array.from({ length: rows * columns }, (_, slot) => {
  const c = chair(Math.floor(slot / columns), slot % columns)
  const standing = c.y - 0.35 + 1.6
  const path = [mouth, world(-2.15, 1.6, 0), world(-2.15, standing, c.z - 0.35),
    world(c.x, standing, c.z - 0.35), world(c.x, c.y + 0.82, c.z)]
  const lengths = path.slice(1).map((p, i) => p.distanceTo(path[i]))
  return { path, lengths, total: lengths.reduce((a, b) => a + b, 0) }
})

const walkSeconds = 5.5
const showSeconds = 40 // show 的框架时长为 clamp(cycleS × 0.6, 18, 40)
export const castleSeat: SeatFn = (_t, eye, forward, ctx) => {
  const route = routes[(ctx?.slot ?? 0) % routes.length]
  const t = ctx?.rideT ?? walkSeconds
  const u = ctx && ctx.stage !== 'ride' ? 0 : Math.max(0, Math.min(1, t / walkSeconds, (showSeconds - t) / walkSeconds))
  let distance = route.total * u
  for (let i = 0; i < route.lengths.length; i++) {
    const length = route.lengths[i]
    if (distance <= length || i === route.lengths.length - 1) {
      eye.lerpVectors(route.path[i], route.path[i + 1], Math.min(distance / length, 1))
      break
    }
    distance -= length
  }
  forward.subVectors(stage, eye).normalize()
  return true
}
