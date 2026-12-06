// @frame survey
/**
 * 园路距离 / 朝路 / 路灯位（纯数据，node 可直接导入）。
 * landscape.ts 照这里的灯位画灯杆；迷宫先排，灯杆压到迷宫的那盏不立（queue-maze.ts mazeYield），其余灯位逐盏不变。
 */
import { MLD_SHOTS_ALL, MLD_SHOTS_LANDS, MLD_SHOTS_LANDS_6B, type MldObstacle } from '../../contract.ts'
import { deckAt, insideObstacle } from '../../collision.ts'
import { PLAN } from '../plan.ts'
import { distToPolyline, type XZ } from '../survey.ts'
import { signedLand, surfaceAt } from '../terrain.ts'
import { inGateSight } from '../lands/gate/spec.ts'
import { seeded } from '../core/streamer-logic.ts'
import { PATH_WIDTH_MAIN } from '../core/paths.ts'

export const PARK_ROADS: readonly (readonly XZ[])[] = PLAN.internalRoads

/** 园路半宽（= style/ground.ts ROAD_HALF，铺装着色器同宽）。 */
const ROAD_HALF = PATH_WIDTH_MAIN / 2

/** 到最近园路中线的距离（cap 内）。 */
export function roadDistance(x: number, z: number, cap = 12): number {
  let d = cap
  for (const l of PARK_ROADS) {
    d = Math.min(d, distToPolyline(l, x, z, d))
    if (d <= 0.01) break
  }
  return d
}

/** 占地朝向：16 个方向里离园路最近的那一侧（reach = 试探半径）。 */
export function faceRoad(x: number, z: number, reach: number): number {
  let best = 0
  let bestD = Infinity
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2
    const d = roadDistance(x + Math.sin(a) * reach, z + Math.cos(a) * reach, 60)
    if (d < bestD - 1e-3) {
      bestD = d
      best = a
    }
  }
  return best
}

/** 验收机位的相机水平位置 + 朝向（与 player.ts 机位求法一致：target 后退 boom·cos(pitch)）。 */
// R3b：机位 6–9 也计入（随机树 / 园路老灯不进 R3 机位前景）；R1b-6a：三区机位 17–22 同样让出近景；R1b-6b：23–28 同
export const SHOT_EYES = [...MLD_SHOTS_ALL, ...MLD_SHOTS_LANDS, ...MLD_SHOTS_LANDS_6B].map((s) => {
  const back = s.boom * Math.cos(s.pitch)
  return { x: s.x + Math.sin(s.yaw) * back, z: s.z + Math.cos(s.yaw) * back, fx: -Math.sin(s.yaw), fz: -Math.cos(s.yaw) }
})

/** 灯杆是否落在某个验收机位的前景画框里（前方 0–32 m、半视角 ≈ 50° 内）。 */
function inShotForeground(x: number, z: number): { lat: number; e: (typeof SHOT_EYES)[number] } | null {
  for (const e of SHOT_EYES) {
    const vx = x - e.x
    const vz = z - e.z
    const along = vx * e.fx + vz * e.fz
    if (along < -1 || along > 32) continue
    const lat = vx * e.fz - vz * e.fx
    if (Math.abs(lat) < Math.max(0, along) * 1.2 + 1.5) return { lat, e }
  }
  return null
}

export interface LampSpot {
  /** 杆脚。 */
  readonly x: number
  readonly z: number
  /** 灯头（杆脚朝路挑 0.62 m）。 */
  readonly hx: number
  readonly hz: number
  /** 路左法向（单位）与立杆侧别（±1）：杆在 n·side 一侧、灯头挑向路。 */
  readonly nx: number
  readonly nz: number
  readonly side: number
  /** 夜间闪烁相位（0–1）。 */
  readonly phase: number
}

/**
 * 园路路灯位：每条园路随机起步、26 m 一盏、左右交替，最多 150 盏；
 * 机位前景沿路法向外移 3.5 m，落水 / 上桥 / 离岸 < 1 m / 压路 / 挡正门视线 / 压已有碰撞的不立。
 */
export function lampSpots(extra: readonly MldObstacle[] = []): LampSpot[] {
  const out: LampSpot[] = []
  const rnd = seeded(913)
  const okAt = (x: number, z: number) =>
    surfaceAt(x, z) !== 'water' && !deckAt(x, z) && !insideObstacle(x, z, 1.6, extra) && signedLand(x, z, 3) >= 1 && roadDistance(x, z, 4) > ROAD_HALF + 0.4 &&
    !inGateSight(x, z, 0.8)
  for (const l of PARK_ROADS) {
    let acc = rnd() * 20
    for (let i = 0; i + 1 < l.length && out.length < 150; i++) {
      const [ax, az] = l[i]
      const [bx, bz] = l[i + 1]
      const len = Math.hypot(bx - ax, bz - az)
      if (len < 1e-3) continue
      const nx = -(bz - az) / len
      const nz = (bx - ax) / len
      while (acc < len) {
        const t = acc / len
        const side = out.length % 2 ? 1 : -1
        let x = ax + (bx - ax) * t + nx * side * (ROAD_HALF + 0.7)
        let z = az + (bz - az) * t + nz * side * (ROAD_HALF + 0.7)
        acc += 26
        // 机位前景灯杆：沿路法向外移 3.5 m（取离视轴更远的一侧），仍在前景 / 落点不可用则不立。
        const hit = inShotForeground(x, z)
        if (hit) {
          const away = Math.sign(hit.lat || 1) * Math.sign((nx * side) * hit.e.fz - (nz * side) * hit.e.fx || 1)
          x += nx * side * 3.5 * away
          z += nz * side * 3.5 * away
          if (inShotForeground(x, z)) continue
        }
        if (!okAt(x, z)) continue
        out.push({ x, z, hx: x - nx * side * 0.62, hz: z - nz * side * 0.62, nx, nz, side, phase: rnd() })
      }
      acc -= len
    }
  }
  return out
}

/** 路灯杆碰撞半径。 */
export const LAMP_R = 0.16

/** 路灯杆碰撞。 */
export function lampObstacle(s: LampSpot): MldObstacle {
  return { kind: 'circle', x: s.x, z: s.z, r: LAMP_R, label: 'lamp' }
}
