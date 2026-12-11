/**
 * 流程项目 NPC 入队走法（L0 纯逻辑，零 THREE / DOM）：园路接入点 = 牌坊外点附近、直线进牌坊不穿栏不穿队的路点。
 * 不按上客闸找路点：闸在迷宫另一头，从闸边直线走去牌坊会斜穿整座迷宫和围栏（老板实机：外来游客钻进队伍又出去）。
 * 最近路点被站台围栏挡住（海盗船）就按距离往外找第一个畅通的；游客侧偏站位直线被挡，入队先回路中再进牌坊。
 */
import type {PathHit, PathQuery} from '../core/types.ts'
import type {XZ} from '../survey.ts'
import {ARCH_OUT_M, type JoinApproach, type RiderGeo} from '../play/ride-flow.ts'

/** 最近路点被挡时往外找畅通路点的半径（米）与沿边采样步长（米）。 */
const SCAN_M = 16
const SCAN_STEP_M = 0.5
/** 直线穿排队区的采样步长（米）。 */
const ZONE_STEP_M = 0.25

/** 牌坊外点（与 Rider 轨道起点同口径）。 */
export function archOutOf(geo: RiderGeo): XZ {
  return [geo.arch.x + Math.sin(geo.arch.yaw) * ARCH_OUT_M, geo.arch.z + Math.cos(geo.arch.yaw) * ARCH_OUT_M]
}

function crosses(px: number, pz: number, qx: number, qz: number, a: XZ, b: XZ): boolean {
  const side = (x1: number, z1: number, x2: number, z2: number, x3: number, z3: number) =>
    (x2 - x1) * (z3 - z1) - (z2 - z1) * (x3 - x1)
  return (
    side(a[0], a[1], b[0], b[1], px, pz) * side(a[0], a[1], b[0], b[1], qx, qz) < 0 &&
    side(px, pz, qx, qz, a[0], a[1]) * side(px, pz, qx, qz, b[0], b[1]) < 0
  )
}

function inZones(geo: RiderGeo, x: number, z: number): boolean {
  const zones = geo.queueZones
  if (!zones) return false
  for (const zn of zones) {
    const dx = x - zn.x
    const dz = z - zn.z
    const c = Math.cos(zn.yaw)
    const s = Math.sin(zn.yaw)
    if (Math.abs(dx * c - dz * s) < zn.hw && Math.abs(dx * s + dz * c) < zn.hd) return true
  }
  return false
}

/** (x,z) 直线走到牌坊外点：不穿本项目任何栏（围栏 / 引道侧栏 / 闸杆 / 迷宫栏 / 牌坊柱），不进排队区。 */
export function clearToArch(geo: RiderGeo, x: number, z: number): boolean {
  const [ax, az] = archOutOf(geo)
  for (const w of geo.walls ?? []) if (crosses(x, z, ax, az, w.a, w.b)) return false
  const n = Math.ceil(Math.hypot(ax - x, az - z) / ZONE_STEP_M)
  for (let k = 0; k < n; k++) if (inZones(geo, x + ((ax - x) * k) / n, z + ((az - z) * k) / n)) return false
  return true
}

/** 流程项目的园路接入点：牌坊外点最近的路点；它直线被挡就按距离往外找第一个畅通的；都不通退回最近路点。 */
export function flowJoinRoad(paths: PathQuery, geo: RiderGeo): PathHit | null {
  const [ax, az] = archOutOf(geo)
  const near = paths.nearest(ax, az)
  if (!near) return null
  const p0 = paths.pointAt(near.edge, near.s)
  if (clearToArch(geo, p0.x, p0.z)) return near
  const cand: {edge: number; s: number; d: number; x: number; z: number}[] = []
  paths.graph.edges.forEach((e, edge) => {
    for (let s = 0; s <= e.lengthM; s += SCAN_STEP_M) {
      const p = paths.pointAt(edge, s)
      const d = Math.hypot(p.x - ax, p.z - az)
      if (d <= SCAN_M) cand.push({edge, s, d, x: p.x, z: p.z})
    }
  })
  cand.sort((a, b) => a.d - b.d)
  const c = cand.find(c => clearToArch(geo, c.x, c.z))
  return c ? {edge: c.edge, s: c.s, lat: 0, dist: c.d} : near
}

/** NPC 从园路入队：自己站位直线进牌坊畅通就直走；被挡先回路中（接入点）再进牌坊。 */
export function joinVia(
  geo: RiderGeo,
  from: {readonly x: number; readonly z: number},
  roadX: number,
  roadZ: number,
): JoinApproach | undefined {
  if (clearToArch(geo, from.x, from.z) || !clearToArch(geo, roadX, roadZ)) return undefined
  return {via: [[roadX, roadZ]]}
}
