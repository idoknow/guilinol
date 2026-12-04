/**
 * IDOK-644 V1 乘坐自由视角（玩家）：第一视角坐在座位上 / 环绕看座位，两种可切。
 *
 * - 鼠标 / 触屏拖屏照旧走 ParkPlayer.look（改 player.yaw / pitch）：第一视角 = 在座位朝向上叠加偏转；环绕 = 直接当吊臂角度。
 * - C 切第一视角 / 环绕，R 回正（偏转清零 / 环绕转到座位后方）。
 * - 进出座位时相机从原机位缓过去（0.7 s），不跳。
 */
import * as THREE from 'three'
import { MLD_PARK_Y } from '../contract.ts'
import type { ParkPlayer } from './player.ts'

export type RideCamMode = 'first' | 'orbit'

export interface RideCameraOptions {
  readonly mode?: RideCamMode
  /** 第一视角眼高修正（米，叠在座位眼位上；默认 0）。 */
  readonly eyeY?: number
  /** 环绕半径（米，默认 6）。 */
  readonly orbitM?: number
}

export interface RideCamera {
  readonly active: boolean
  readonly mode: RideCamMode
  /** 上座：记下当前机位做过渡起点，偏转清零。 */
  enter(o: RideCameraOptions): void
  /** 离座：交还跟拍相机（之后 post() 缓回）。 */
  exit(): void
  toggle(): void
  recenter(): void
  /** 乘坐中每帧：eye = 座位眼位（root 局部系），dir = 座位朝向（不必归一化，(0,0,0) = 保持上一帧）。 */
  frame(dt: number, eye: Readonly<THREE.Vector3>, dir: Readonly<THREE.Vector3>): void
  /** 离座后每帧（跟拍相机已摆好之后）：从最后的乘坐机位缓回。 */
  post(dt: number): void
}

const BLEND_S = 0.7
const ORBIT_PITCH = -0.28

export function createRideCamera(camera: THREE.PerspectiveCamera, player: ParkPlayer): RideCamera {
  let active = false
  let mode: RideCamMode = 'first'
  let eyeY = 0
  let orbitM = 6
  let yaw0 = 0
  let pitch0 = 0
  /** 过渡：起点机位 + 进度（≥ 1 = 不过渡）。 */
  let u = 1
  let outU = 1
  const fromP = new THREE.Vector3()
  const fromQ = new THREE.Quaternion()
  const dir = new THREE.Vector3(0, 0, -1)
  const euler = new THREE.Euler(0, 0, 0, 'YXZ')
  const toP = new THREE.Vector3()
  const toQ = new THREE.Quaternion()
  const ease = (k: number) => k * k * (3 - 2 * k)

  const baseYaw = () => Math.atan2(-dir.x, -dir.z)

  function snapshot(): void {
    fromP.copy(camera.position)
    fromQ.copy(camera.quaternion)
  }

  function recenter(): void {
    if (mode === 'first') {
      player.yaw = yaw0
      player.pitch = pitch0
    } else {
      player.yaw = baseYaw()
      player.pitch = ORBIT_PITCH
    }
  }

  return {
    get active() {
      return active
    },
    get mode() {
      return mode
    },
    enter(o) {
      mode = o.mode ?? 'first'
      eyeY = o.eyeY ?? 0
      orbitM = o.orbitM ?? 6
      yaw0 = player.yaw
      pitch0 = 0
      player.pitch = mode === 'first' ? 0 : ORBIT_PITCH
      active = true
      snapshot()
      u = 0
      outU = 1
    },
    exit() {
      if (!active) return
      active = false
      snapshot()
      outU = 0
    },
    toggle() {
      if (!active) return
      snapshot()
      u = 0
      mode = mode === 'first' ? 'orbit' : 'first'
      if (mode === 'first') {
        yaw0 = player.yaw
        pitch0 = 0
        player.pitch = 0
      } else {
        player.yaw = baseYaw()
        player.pitch = ORBIT_PITCH
      }
    },
    recenter() {
      if (active) recenter()
    },
    frame(dt, eye, d) {
      if (!active) return
      if (d.lengthSq() > 1e-8) dir.lerp(toP.copy(d).normalize(), 1 - Math.exp(-dt * 4)).normalize()
      const ex = eye.x
      const ey = eye.y + eyeY + MLD_PARK_Y
      const ez = eye.z
      if (mode === 'first') {
        const horiz = Math.hypot(dir.x, dir.z)
        const pitch = Math.max(-1.2, Math.min(1.2, Math.atan2(dir.y, horiz) - 0.08 + (player.pitch - pitch0)))
        euler.set(pitch, baseYaw() + (player.yaw - yaw0), 0)
        toP.set(ex, ey, ez)
      } else {
        const cp = Math.cos(player.pitch)
        toP.set(ex + Math.sin(player.yaw) * cp * orbitM, ey - Math.sin(player.pitch) * orbitM, ez + Math.cos(player.yaw) * cp * orbitM)
        euler.set(player.pitch, player.yaw, 0)
      }
      toQ.setFromEuler(euler)
      if (u < 1) {
        u = Math.min(1, u + dt / BLEND_S)
        const k = ease(u)
        camera.position.lerpVectors(fromP, toP, k)
        camera.quaternion.slerpQuaternions(fromQ, toQ, k)
      } else {
        camera.position.copy(toP)
        camera.quaternion.copy(toQ)
      }
      camera.updateMatrixWorld()
    },
    post(dt) {
      if (active || outU >= 1) return
      outU = Math.min(1, outU + dt / BLEND_S)
      const k = ease(outU)
      toP.copy(camera.position)
      toQ.copy(camera.quaternion)
      camera.position.lerpVectors(fromP, toP, k)
      camera.quaternion.slerpQuaternions(fromQ, toQ, k)
      camera.updateMatrixWorld()
    },
  }
}
