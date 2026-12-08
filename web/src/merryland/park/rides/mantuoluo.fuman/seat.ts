// 局部 +z 指向红门与湖面。建筑、梯板与眼位共用这组尺寸。
import { MLD_SITES, localToWorld } from '../../../contract.ts'
import { groundHeight } from '../../terrain.ts'
import { rideHeightK } from '../../life/ride-phase.ts'
import type { SeatFn } from '../../life/seats.ts'
import { rideDuration } from '../../play/ride-flow.ts'

const site = MLD_SITES.fumanyuntian
export const HALL_YAW = site.rot + Math.PI
export const STAIR = { x: 3.58, back: -3.35, front: 2.5, high: 6.45, steps: 26 }
const floor = groundHeight(site.x, site.z)
const height = rideHeightK('fumanyuntian')
// 首层斜铺与两个门槛的地形相接。+z 一侧的前庭贴地，内侧渐高露出白石台基。
export const doorZ = 4.32
function terrainY(x: number, z: number) {
  const p = localToWorld(site.x, site.z, HALL_YAW, x, z)
  return (groundHeight(p.x, p.z) - floor + 0.04) / height
}
const sill = terrainY(0, doorZ)
const crossSlope = (terrainY(-2.84, doorZ) - sill) / -2.84
export function floorY(x: number, z: number) {
  return z > doorZ ? terrainY(x, z) : sill + x * crossSlope + (doorZ - z) * 0.28
}
export const CAPACITY = 20
const spacing = 1.7
/** 第一视角前视距离（米，沿走线）：折返排 1.72 m 排距内就看向下一排。 */
const LOOK_AHEAD = 2.4
const duration = rideDuration(60)
type Point = readonly [number, number, number]

// 红门和左前门都开到首层明间。闸后从门洞到各站位、离队到左前门均在两梯之间，
// 因而框架的直线过渡也不会抄近路穿墙。首尾两排折返线分别容得下整团。
const s = STAIR
const rows: Point[] = []
for (let row = 0; row < 5; row++) {
  const z = 3.45 - row * 1.72
  const x = row % 2 ? 2.68 : -2.68
  rows.push([x, floorY(x, z), z], [-x, floorY(-x, z), z])
}
const path: Point[] = [
  ...rows, [s.x, floorY(s.x, s.back), s.back], [s.x, s.high, s.front],
  [s.x, s.high, 3.17], [-s.x, s.high, 3.17], [-s.x, s.high, s.front],
  [-s.x, floorY(-s.x, s.back), s.back], ...rows.slice().reverse().map(([x, , z]): Point => [-x, floorY(-x, z), z]),
]
const viewStart = rows.length + 2
const ends = [0]
for (let i = 1; i < path.length; i++) {
  const a = path[i - 1], b = path[i]
  ends.push(ends[i - 1] + Math.hypot(b[0] - a[0], (b[1] - a[1]) * height, b[2] - a[2]))
}
const length = ends[ends.length - 1]
const hallC = Math.cos(HALL_YAW), hallS = Math.sin(HALL_YAW)
/** 走线取点写进 out（同 localToWorld 公式；V2-RIDEPAX：NPC 每帧多读几次，零分配）。 */
function sample(distance: number, out: { x: number; y: number; z: number }) {
  let i = 1
  while (i < ends.length - 1 && ends[i] < distance) i++
  const a = path[i - 1], b = path[i]
  const u = Math.max(0, Math.min(1, (distance - ends[i - 1]) / (ends[i] - ends[i - 1])))
  const lx = a[0] + (b[0] - a[0]) * u
  const lz = a[2] + (b[2] - a[2]) * u
  out.x = site.x + lx * hallC + lz * hallS
  out.z = site.z - lx * hallS + lz * hallC
  out.y = floor + (a[1] + (b[1] - a[1]) * u) * height + 1.6
  return out
}
const at = { x: 0, y: 0, z: 0 }
const aheadAt = { x: 0, y: 0, z: 0 }

export const tourSeat: SeatFn = (_t, out, fwd, ctx) => {
  const slot = Math.max(0, Math.min(CAPACITY - 1, ctx?.slot ?? 0))
  const u = ctx?.stage === 'landed' ? 1 : Math.min(1, (ctx?.rideT ?? 0) / duration)
  const train = (CAPACITY - 1) * spacing
  const distance = train - slot * spacing + u * (length - train)
  const p = sample(distance, at)
  // 视线看前方 LOOK_AHEAD 处的走线点（V2-CAMFIX）：折返排到头前就转向下一排 / 梯口，不再贴着端墙 0.6 m 看满屏墙。
  const ahead = sample(distance + LOOK_AHEAD, aheadAt)
  out.set(p.x, p.y, p.z)
  // 平座横行的一段转头朝湖，其余按前视点方向平滑。
  const view = Math.max(0, Math.min(1, (distance - ends[viewStart]) / 0.9, (ends[viewStart + 1] - distance) / 0.9))
  // 走线末端前视点收拢到脚下：退回身后半步的弦方向
  let ax = ahead.x - p.x, az = ahead.z - p.z
  if (Math.hypot(ax, az) < 0.3) {
    const behind = sample(distance - 0.65, aheadAt)
    ax = p.x - behind.x
    az = p.z - behind.z
  }
  const an = Math.hypot(ax, az) || 1
  fwd.set(ax / an * (1 - view) + Math.sin(HALL_YAW) * view, 0,
    az / an * (1 - view) + Math.cos(HALL_YAW) * view)
  return true
}
