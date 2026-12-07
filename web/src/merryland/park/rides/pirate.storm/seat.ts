import { Matrix4 } from 'three'
import type { SeatFn } from '../../life/seats.ts'
import flow from './flow.ts'

// 前排左座优先，模型和乘客共用这张舱内座表。
export const stormChair = [1, 0].flatMap(row => [-0.42, 0.42].map(z => ({
  x: -0.35 + row * 0.62, y: -0.43 + row * 0.12, z,
})))

type Pose = (t: number, part: number, out: Matrix4) => void
type Center = { x: number; y: number; z: number }
const TAU = 2 * Math.PI
const ARM_COUNT = 6

/**
 * 环绕首选吊臂角（V2-CAMFIX，同 player.yaw）：吊臂在本舱舱口正前方（座位朝外），镜头回看同舱乘客和身后转盘；
 * 吊在座位后方会穿进舱背 / 吊臂 / 中心铰柱（partRig 活动件，不进镜头三角）。spin = 主盘转角（与座位同一时钟）。
 */
export function stormOrbitYaw(spin: (t: number) => number): (slot: number, t: number) => number {
  return (slot, t) => spin(t) + (Math.floor(slot / stormChair.length) % ARM_COUNT) * TAU / ARM_COUNT + Math.PI / 2
}

/** 沿平台外圈绕开中央铰柱，再跨入本舱；视线从舱口朝外，随座舱前后翻（不翻就盯着舱底 / 前排椅背）。 */
export function stormSeat(pose: Pose, center: Center, _spin: (t: number) => number): SeatFn {
  const mat = new Matrix4()
  const [lx, lz] = flow.load!
  const gateAngle = Math.atan2(lz - center.z, lx - center.x)
  const gateRadius = Math.hypot(lx - center.x, lz - center.z)
  const walks = new Map<number, { start: number; last: number; angle: number }>()
  return (t, eye, forward, ctx) => {
    const slot = ctx?.slot ?? 0
    const arm = Math.floor(slot / stormChair.length) % ARM_COUNT
    const chair = stormChair[slot % stormChair.length]
    pose(t, 1 + ARM_COUNT + arm, mat)
    eye.set(chair.x + 0.05, -0.2 + chair.y + 0.14 + 0.75, chair.z).applyMatrix4(mat)
    // 舱局部 +x = 舱口朝外：随主盘转、随座舱 ±60° 前后翻（V2-CAMFIX：原先只随主盘转，翻起来视线扎进舱底 / 前排椅背）
    forward.set(1, -0.08, 0).transformDirection(mat)

    let walk = walks.get(slot)
    if (ctx?.stage === 'seating' && (!walk || t < walk.last || t - walk.last > 1)) {
      walk = { start: t, last: t, angle: gateAngle }
      walks.set(slot, walk)
    }
    if (!walk) return true
    walk.last = t
    const elapsed = t - walk.start
    if (elapsed < 4 && elapsed >= 0 && ctx?.stage !== 'landed') {
      const target = Math.atan2(eye.z - center.z, eye.x - center.x)
      // 展开到上一帧附近，跨过 ±π 时不改变绕行方向。
      walk.angle += Math.atan2(Math.sin(target - walk.angle), Math.cos(target - walk.angle))
      const u = Math.min(1, elapsed / 3)
      const arc = gateAngle + (walk.angle - gateAngle) * u * u * (3 - 2 * u)
      const step = Math.max(0, elapsed - 3)
      const r = gateRadius + step * (Math.hypot(eye.x - center.x, eye.z - center.z) - gateRadius)
      const deckEye = center.y + 1.6 + 0.68 * Math.min(1, elapsed * 2)
      eye.set(center.x + r * Math.cos(arc), deckEye + step * (eye.y - deckEye), center.z + r * Math.sin(arc))
    } else if (ctx?.stage !== 'seating') {
      walks.delete(slot)
    }
    return true
  }
}
