/**
 * 吉祥物巡游（L2）：沿片区卡给的折线往返慢走（0.9 m/s，大步慢频），两端停 6 s —— 转向玩家（25 m 内）挥手。
 * 与人群共用 crowd 材质（部位色全是顶点固定色，只借四肢摆动）；圆影由 crowd 写进同一张实例表。
 */
import * as THREE from 'three'
import { floorAt } from '../../collision.ts'
import type { XZ } from '../survey.ts'
import { addGuestAttributes, mascotGeometry, writeMatrix, type GuestAttrs } from './mesh.ts'

const SPEED = 0.9
const STRIDE_HZ = 0.62
const PAUSE_S = 6
const FACE_PLAYER_M = 25
const TURN_RATE = 3.2

export interface MascotWalker {
  readonly mesh: THREE.InstancedMesh
  readonly x: number
  readonly y: number
  readonly z: number
  /** t = 园区时钟（秒）；focus = 玩家脚底。 */
  step(dt: number, t: number, fx: number, fz: number): void
}

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))

export function createMascot(material: THREE.Material, route: readonly XZ[]): MascotWalker {
  const geo = mascotGeometry()
  const attrs: GuestAttrs = addGuestAttributes(geo, 1)
  // 固定色：上衣 / 裤染色不参与；aPants.w = −1 → 无帽码
  attrs.shirt.setXYZW(0, 1, 1, 1, 0)
  attrs.pants.setXYZW(0, 1, 1, 1, -1)
  const mesh = new THREE.InstancedMesh(geo, material, 1)
  mesh.name = 'mld-mascot'
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  mesh.frustumCulled = false
  mesh.castShadow = false
  mesh.receiveShadow = false

  const pts = route.length >= 2 ? route : [route[0] ?? [0, 0], route[0] ?? [0, 0]]
  const cum: number[] = [0]
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]))
  const total = Math.max(1e-3, cum[cum.length - 1])

  let s = 0
  // 首段停留结束时翻向 +1（从折线起点往前走）
  let dir: 1 | -1 = -1
  let pause = 2
  let phase = 0
  let amp = 0
  let yaw = 0
  let x = pts[0][0]
  let z = pts[0][1]
  let y = floorAt(x, z)
  let wave = 0

  const sample = (at: number, out: { x: number; z: number; dx: number; dz: number }) => {
    let k = 1
    while (k < cum.length - 1 && cum[k] < at) k++
    const a = pts[k - 1]
    const b = pts[k]
    const L = Math.max(1e-6, cum[k] - cum[k - 1])
    const f = Math.min(1, Math.max(0, (at - cum[k - 1]) / L))
    out.x = a[0] + (b[0] - a[0]) * f
    out.z = a[1] + (b[1] - a[1]) * f
    out.dx = (b[0] - a[0]) / L
    out.dz = (b[1] - a[1]) / L
  }
  const tmp = { x: 0, z: 0, dx: 0, dz: 1 }
  sample(0, tmp)
  yaw = Math.atan2(tmp.dx, tmp.dz)

  const write = (t: number) => {
    writeMatrix(mesh.instanceMatrix.array as Float32Array, 0, x, y, z, yaw, 1)
    mesh.instanceMatrix.needsUpdate = true
    const raiseZ = wave * (2.45 + 0.32 * Math.sin(t * 8))
    attrs.gait.setXYZW(0, phase, amp, 0, raiseZ)
    attrs.gait.needsUpdate = true
  }
  write(0)

  return {
    mesh,
    get x() {
      return x
    },
    get y() {
      return y
    },
    get z() {
      return z
    },
    step(dt, t, fx, fz) {
      const d = Math.min(Math.max(dt, 0), 0.1)
      let targetYaw = yaw
      if (pause > 0) {
        pause -= d
        amp += (0 - amp) * Math.min(1, d * 6)
        const toP = Math.hypot(fx - x, fz - z)
        if (toP < FACE_PLAYER_M && toP > 0.5) targetYaw = Math.atan2(fx - x, fz - z)
        wave += ((pause > 0.6 ? 1 : 0) - wave) * Math.min(1, d * 4)
        if (pause <= 0) dir = dir > 0 ? -1 : 1
      } else {
        s += dir * SPEED * d
        if (s >= total || s <= 0) {
          s = Math.min(total, Math.max(0, s))
          pause = PAUSE_S
        }
        sample(s, tmp)
        x = tmp.x
        z = tmp.z
        targetYaw = Math.atan2(dir * tmp.dx, dir * tmp.dz)
        amp += (0.34 - amp) * Math.min(1, d * 4)
        wave += (0 - wave) * Math.min(1, d * 6)
        phase = (phase + d * Math.PI * 2 * STRIDE_HZ) % (Math.PI * 2)
        y = floorAt(x, z)
      }
      yaw += wrap(targetYaw - yaw) * Math.min(1, d * TURN_RATE)
      write(t)
    },
  }
}
