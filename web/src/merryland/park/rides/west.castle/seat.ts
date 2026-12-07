import { Vector3 } from 'three'
import type { SeatFn } from '../../life/seats.ts'
import { along, cards, chair, columns, pickView, revealView, rows, showSeconds, spot, stageZ, tripPath, walkSeconds } from './stage.ts'

export { chair, columns, rows, stageZ }

// 与 magicCastle 的 place 原点、faceRoad 及地面高一致，单测用实际地形核对。
export const facadeYaw = Math.PI / 4
export const hall = {
  x: 222 - 3.75 * Math.sin(facadeYaw),
  z: 58 - 3.75 * Math.cos(facadeYaw),
  yaw: facadeYaw + Math.PI / 2,
}
export function world(x: number, y: number, z: number, out = new Vector3()) {
  const c = Math.cos(hall.yaw), s = Math.sin(hall.yaw)
  return out.set(hall.x + c * x + s * z, y, hall.z - s * x + c * z)
}

// 洞口、侧走道、本排前沿、座面。散场沿原侧走道返回洞口，随后从独立下客点离开。
const mouth = world(-6.2, 1.6, 0)
const stage = world(0, 2.05, stageZ)
// show 的框架时长为 clamp(cycleS × 0.6, 18, 40)，常数在 stage.ts。
const routes = Array.from({ length: rows * columns }, (_, slot) => {
  const c = chair(Math.floor(slot / columns), slot % columns)
  const standing = c.y - 0.35 + 1.6
  const path = [mouth, world(-2.15, 1.6, 0), world(-2.15, standing, c.z - 0.35),
    world(c.x, standing, c.z - 0.35), world(c.x, c.y + 0.82, c.z)]
  const lengths = path.slice(1).map((p, i) => p.distanceTo(path[i]))
  return { path, lengths, total: lengths.reduce((a, b) => a + b, 0) }
})

// V2 请上台：插件每帧写入被请上台的玩家座号、走出的米数和台上看哪张牌；座位函数据此接管位姿。
export const volunteer = { slot: -1, d: 0, look: -1, back: false }
const trips = Array.from({ length: rows * columns }, (_, slot) => tripPath(slot))
const at = [0, 0, 0]
const card = new Vector3()

/** 上台走位（大厅局部折线 → 世界眼位）；走路看前方，台上看帽、牌扇、魔术师中间（略跟高亮那张），揭牌后看帽口。 */
export function tripPose(slot: number, d: number, look: number, back: boolean, eye: Vector3, forward: Vector3) {
  const pts = trips[slot % trips.length]
  const [fx, fz] = along(pts, d, at)
  world(at[0], at[1], at[2], eye)
  const c = Math.cos(hall.yaw), s = Math.sin(hall.yaw)
  const onStage = Math.abs(at[0] - spot[0]) + Math.abs(at[2] - spot[2]) < 0.05
  const p0 = pts[0], p1 = pts[1]
  if (d < Math.hypot(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2])) {
    // 起身 / 落座这一步一直看台上，和就座视线接得上。
    forward.subVectors(stage, eye).normalize()
  } else if (onStage) {
    const v = look >= 0 ? pickView : revealView
    const k = look >= 0 ? cards[look] : v
    const f = look >= 0 ? pickView.follow : 0
    forward.subVectors(world(v.x + (k.x - v.x) * f, v.y + (k.y - v.y) * f, v.z + (k.z - v.z) * f, card), eye).normalize()
  } else {
    const sx = back ? -fx : fx, sz = back ? -fz : fz
    forward.set(c * sx + s * sz, -0.12, -s * sx + c * sz).normalize()
  }
}

export const castleSeat: SeatFn = (_t, eye, forward, ctx) => {
  const slot = (ctx?.slot ?? 0) % routes.length
  // 请上台只接管玩家（插件写的是玩家座号）；NPC 读座不进这支
  if (ctx?.stage === 'ride' && !ctx.npc && volunteer.slot === slot && volunteer.d > 0) {
    tripPose(slot, volunteer.d, volunteer.look, volunteer.back, eye, forward)
    return true
  }
  const route = routes[slot]
  const t = ctx?.rideT ?? walkSeconds
  const u = ctx && ctx.stage !== 'ride' ? 0 : Math.max(0, Math.min(1, t / walkSeconds, (showSeconds - t) / walkSeconds))
  let distance = route.total * u
  if (ctx?.npc) {
    // V2-RIDEPAX NPC：洞口 → 侧走道 → 本排前沿站着走（站姿眼位）；最后一段是背对椅背倒退落座，整段画坐姿、面朝舞台
    const sitAt = route.total - route.lengths[route.lengths.length - 1]
    ctx.pose = distance >= sitAt ? 'sit' : 'walk'
  }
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
