/**
 * 洞里走路：站在 floorY 上，台阶 0.45 m 以内能迈上去；碰洞壁（体素场）、石笋石柱和机关（圆）就贴着滑开；
 * 深水（没过膝）走不进去。固定步长推进，纯逻辑不引 three。
 */
import {floorY} from '../cave/field'
import {WATER_Y} from '../cave/layout'

export interface Circle {
  x: number
  z: number
  r: number
}

export interface MoveInput {
  /** 世界坐标里的想走方向（长度 0–1，摇杆半推就是慢走） */
  x: number
  z: number
  /** Shift / 摇杆推到底：快走，只比平常快一点（洞里地滑，不跑） */
  fast: boolean
}

const WALK = 2.4
const FAST = 3.0
const ACCEL = 14
const STEP_UP = 0.45
const BODY_R = 0.3
const WALL_CLEAR = 0.32
const DEEP = 0.38
const GRAVITY = 14

export function createPlayer(field: (x: number, y: number, z: number) => number, circles: readonly Circle[]) {
  const s = {x: 0, y: 0, z: 0, vx: 0, vz: 0, vy: 0, yaw: 0, speed: 0}
  // 上一步（插值用）
  const prev = {x: 0, y: 0, z: 0, yaw: 0}

  function wallFree(x: number, y: number, z: number): boolean {
    // 脚踝、腰、头三处离墙都要够远
    return (
      field(x, y + 0.45, z) < -WALL_CLEAR &&
      field(x, y + 1.1, z) < -WALL_CLEAR &&
      field(x, y + 1.65, z) < -WALL_CLEAR * 0.6
    )
  }
  function walkable(x: number, z: number): number | null {
    const f = floorY(x, z)
    if (WATER_Y - f > DEEP) return null
    if (f - s.y > STEP_UP) return null
    if (!wallFree(x, Math.max(f, s.y), z)) return null
    return f
  }
  function pushCircles(): void {
    for (const c of circles) {
      const dx = s.x - c.x,
        dz = s.z - c.z
      const d = Math.hypot(dx, dz)
      const m = c.r + BODY_R
      if (d < m && d > 1e-4) {
        const ox = s.x,
          oz = s.z
        s.x = c.x + (dx / d) * m
        s.z = c.z + (dz / d) * m
        if (walkable(s.x, s.z) === null) {
          s.x = ox
          s.z = oz
        }
      }
    }
  }

  return {
    state: s,
    prev,
    place(x: number, z: number, yaw: number): void {
      s.x = x
      s.z = z
      s.y = floorY(x, z)
      s.vx = s.vz = s.vy = 0
      s.yaw = yaw
      Object.assign(prev, {x: s.x, y: s.y, z: s.z, yaw: s.yaw})
    },
    fixedUpdate(dt: number, input: MoveInput): void {
      Object.assign(prev, {x: s.x, y: s.y, z: s.z, yaw: s.yaw})
      const mag = Math.min(1, Math.hypot(input.x, input.z))
      const top = (input.fast ? FAST : WALK) * mag
      const tx = mag > 0.02 ? (input.x / Math.max(mag, 1e-3)) * top : 0
      const tz = mag > 0.02 ? (input.z / Math.max(mag, 1e-3)) * top : 0
      const k = Math.min(1, ACCEL * dt)
      s.vx += (tx - s.vx) * k
      s.vz += (tz - s.vz) * k
      const nx = s.x + s.vx * dt,
        nz = s.z + s.vz * dt
      // 先整步，走不了再分轴贴墙滑
      if (walkable(nx, nz) !== null) {
        s.x = nx
        s.z = nz
      } else if (walkable(nx, s.z) !== null) {
        s.x = nx
        s.vz *= 0.5
      } else if (walkable(s.x, nz) !== null) {
        s.z = nz
        s.vx *= 0.5
      } else {
        s.vx *= 0.3
        s.vz *= 0.3
      }
      pushCircles()
      const floor = floorY(s.x, s.z)
      if (floor >= s.y) {
        s.y = floor
        s.vy = 0
      } else {
        // 下台阶：小坎直接贴地，大坎落下去
        if (s.y - floor < 0.12) s.y = floor
        else {
          s.vy -= GRAVITY * dt
          s.y = Math.max(floor, s.y + s.vy * dt)
          if (s.y === floor) s.vy = 0
        }
      }
      s.speed = Math.hypot(s.vx, s.vz)
      if (s.speed > 0.2) {
        const want = Math.atan2(s.vx, s.vz)
        let d = want - s.yaw
        d = Math.atan2(Math.sin(d), Math.cos(d))
        s.yaw += d * Math.min(1, dt * 12)
      }
    },
  }
}
