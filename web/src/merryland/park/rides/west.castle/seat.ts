import { Vector3 } from 'three'
import type { SeatFn } from '../../life/seats.ts'
import { groundHeight } from '../../terrain.ts'
import { act, seatedEnd } from './program.ts'
import { aisleX, chair, columns, floorAt, focus, hallDoor, rows, smooth, stageZ, walkSeconds, type P3 } from './stage.ts'

export { chair, columns, rows, stageZ }

// 与 magicCastle 的 place 原点（MLD_SITES.magicCastle）、faceRoad 一致，单测核对。
export const facadeYaw = Math.PI / 4
export const site = { x: 222, z: 58 }
/** 城堡地标局部 (lx, lz) → 世界 xz（+z = 立面朝外）。 */
export function siteXZ(lx: number, lz: number): [number, number] {
  const c = Math.cos(facadeYaw), s = Math.sin(facadeYaw)
  return [site.x + c * lx + s * lz, site.z - s * lx + c * lz]
}
export const hall = {
  x: 222 - 3.75 * Math.sin(facadeYaw),
  z: 58 - 3.75 * Math.cos(facadeYaw),
  yaw: facadeYaw + Math.PI / 2,
}
export function world(x: number, y: number, z: number, out = new Vector3()) {
  const c = Math.cos(hall.yaw), s = Math.sin(hall.yaw)
  return out.set(hall.x + c * x + s * z, y, hall.z - s * x + c * z)
}

/**
 * 进出口（城堡地标局部系）：左翼门楼红幕门进、最左岩壁拱门出，两门相距约 3 m，中间是队尾栏杆。
 * door = 门洞外沿，at = 站在门外的上 / 下客点。
 */
export const gate = { lx: -8.3, door: 1.8, at: 3.1 }
export const exitDoor = { lx: -5.4, door: 1.9, at: 3.2 }
export const loadAt = siteXZ(gate.lx, gate.at)
export const unloadAt = siteXZ(exitDoor.lx, exitDoor.at)

// 大厅里：左墙侧门进 → 左走道（沿阶梯上下）→ 本排前沿 → 落座；散场：起身 → 本排前沿 → 右走道 → 右墙幕门。
// 门槛在第 4 排台面高，走道段眼高按 floorAt 贴台阶。
const DOOR_IN: P3 = [-2.3, hallDoor.sill + 1.6, hallDoor.z]
const DOOR_OUT: P3 = [2.3, hallDoor.sill + 1.6, hallDoor.z]
const lane = aisleX

interface Route {
  readonly pts: readonly P3[]
  readonly lens: readonly number[]
  readonly total: number
}
function route(pts: P3[]): Route {
  const lens = pts.slice(1).map((p, i) => Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1], p[2] - pts[i][2]))
  return { pts, lens, total: lens.reduce((a, b) => a + b, 0) }
}
const N = rows * columns
const routes = Array.from({ length: N }, (_, slot) => {
  const c = chair(Math.floor(slot / columns), slot % columns)
  const standing = c.y - 0.35 + 1.6
  const front = c.z - 0.35
  const seat: P3 = [c.x, c.y + 0.82, c.z]
  return {
    seat,
    in: route([DOOR_IN, [-lane, standing, front], [c.x, standing, front], seat]),
    out: route([seat, [c.x, standing, front], [lane, standing, front], [lane, DOOR_OUT[1], hallDoor.z], DOOR_OUT]),
  }
})

/** 沿路线走 d 米：写 at，返回所在段号。 */
function walk(r: Route, d: number, at: number[]): number {
  let rest = Math.max(0, d)
  for (let i = 0; i < r.lens.length; i++) {
    const len = r.lens[i]
    if (rest <= len || i === r.lens.length - 1) {
      const u = len > 0 ? Math.min(1, rest / len) : 1
      const a = r.pts[i], b = r.pts[i + 1]
      for (let k = 0; k < 3; k++) at[k] = a[k] + (b[k] - a[k]) * u
      return i
    }
    rest -= len
  }
  return 0
}

const at = [0, 0, 0]
const look = new Vector3()
const ahead = [0, 0, 0]
const lookAt = world(focus.x, focus.y, focus.z)
/** 穿环（环在桌后 1.7–2.3 m）与大变活人（助手站在桌上）两幕视线抬高，前排也看得见环和人头；1.2 s 缓过去。 */
export const LOOK_LIFT = 0.33
const liftFrom = act('float').from - 0.4
const aim = new Vector3()
function aimAt(t: number) {
  aim.copy(lookAt)
  aim.y += LOOK_LIFT * smooth((t - liftFrom) / 1.2)
  return aim
}

/** 散场站位：出口拱门外 4 × 3 散开（0 号 = 门口正中）；玩家与 NPC 同座号同点（不叠在别人身上）；局部 x 不越过池沿、不靠近上客点。 */
function landedSpot(slot: number): [number, number] {
  if (slot === 0) return siteXZ(exitDoor.lx, exitDoor.door + 0.85)
  const k = (slot - 1) % 12
  return siteXZ(exitDoor.lx - 0.2 + ((k % 4) - 1.5) * 0.55, exitDoor.at + 0.1 + Math.floor(k / 4) * 0.55)
}
const outward = (() => {
  const [x0, z0] = siteXZ(0, 0), [x1, z1] = siteXZ(0, 1)
  return [x1 - x0, z1 - z0] as const
})()

/**
 * 座位（世界眼位 + 视线）：
 * - seating：门楼红幕门前（框架从上客点缓过来，红幕合上遮住穿墙）。
 * - ride 0–5.5 s 走进大厅落座，坐着看完五个戏法（到 seatedEnd ≈ 70 s），最后 5.5 s 从右墙幕门走出（program.ts）。
 * - landed：已在出口拱门外站着（红幕遮住换场），随后框架直线走到下客点出园。
 * NPC：入场最后一段 / 散场第一段画坐姿，其余站姿。
 */
export const castleSeat: SeatFn = (_t, eye, forward, ctx) => {
  const slot = (((ctx?.slot ?? 0) % N) + N) % N
  const stage = ctx?.stage ?? 'ride'
  if (stage === 'seating' || stage === 'landed') {
    const [x, z] = stage === 'seating' ? siteXZ(gate.lx, gate.door + 0.45) : landedSpot(slot)
    eye.set(x, groundHeight(x, z) + 1.6, z)
    const k = stage === 'seating' ? -1 : 1
    forward.set(outward[0] * k, -0.08, outward[1] * k).normalize()
    if (ctx?.npc) ctx.pose = 'walk'
    return true
  }
  const r = routes[slot]
  const t = ctx?.rideT ?? walkSeconds
  if (t < walkSeconds) {
    const i = walk(r.in, r.in.total * (t / walkSeconds), at)
    if (i < r.in.lens.length - 1) at[1] = floorAt(at[2]) + 1.6
    world(at[0], at[1], at[2], eye)
    if (ctx?.npc) ctx.pose = i === r.in.lens.length - 1 ? 'sit' : 'walk'
    forward.subVectors(lookAt, eye).normalize()
    return true
  }
  if (t < seatedEnd) {
    world(r.seat[0], r.seat[1], r.seat[2], eye)
    if (ctx?.npc) ctx.pose = 'sit'
    forward.subVectors(aimAt(t), eye).normalize()
    return true
  }
  const d = r.out.total * smooth((t - seatedEnd) / walkSeconds)
  const i = walk(r.out, d, at)
  if (i > 0) at[1] = floorAt(at[2]) + 1.6
  world(at[0], at[1], at[2], eye)
  if (ctx?.npc) ctx.pose = i === 0 ? 'sit' : 'walk'
  // 起身那一步还看台上，之后看走的方向
  if (i === 0) forward.subVectors(aimAt(t), eye).normalize()
  else {
    walk(r.out, d + 0.6, ahead)
    world(ahead[0], ahead[1], ahead[2], look)
    look.sub(eye)
    look.y = -0.12 * Math.hypot(look.x, look.z)
    forward.copy(look.lengthSq() > 1e-8 ? look.normalize() : look.set(outward[0], 0, outward[1]))
  }
  return true
}
