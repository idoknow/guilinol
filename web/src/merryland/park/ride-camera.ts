/**
 * IDOK-644 V1 乘坐自由视角（玩家）：第一视角坐在座位上 / 环绕看座位，两种可切。
 *
 * - 鼠标 / 触屏拖屏照旧走 ParkPlayer.look（改 player.yaw / pitch）：第一视角 = 在座位朝向上叠加偏转；环绕 = 直接当吊臂角度。
 * - C 切第一视角 / 环绕，R 回正（偏转清零 / 环绕转到座位后方）。
 * - 进出座位时相机从原机位缓过去（0.7 s），不跳。
 * - 竖屏 / 窄屏第一视角：竖直 FOV 放宽到水平 ≥ FIRST_MIN_HFOV（上限 FIRST_MAX_VFOV），免得近处的马头 / 立柱 / 护杆占半屏；离座缓回原 FOV。
 * - 座位朝向自带俯角（dir.y < 0）就不再额外下压，免得近处车体压满下半屏。
 * - 环绕机位不入地（V2-E §7-4）：低于 player.cameraFloor（地面 / 桥面 / 压顶矮墙顶 + 0.5，水面 + 0.3）就抬上去并盯住座位眼位；
 *   第一视角就是座位眼位（含隧道 / 下沉段），不抬。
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
  /** 环绕首选吊臂角（rad，同 player.yaw；null = 无偏好 = 座位后方）。 */
  readonly orbitYaw?: () => number | null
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
/** 环绕首选方位：自由看容差（rad）、停手后缓回等待（s）、未拖缓跟 / 超限缓回速率（1/s）与收拢阈值（rad）。 */
const ORBIT_FREE_RAD = 1.0
const ORBIT_RETURN_IDLE_S = 1.2
const ORBIT_FOLLOW_K = 3
const ORBIT_RETURN_K = 2
const ORBIT_DONE_RAD = 0.02

function wrap(a: number): number {
  let x = (a + Math.PI) % (2 * Math.PI)
  if (x < 0) x += 2 * Math.PI
  return x - Math.PI
}
/** 座位没给俯角时第一视角略下看（rad）。 */
const FIRST_DIP = 0.08
/** 第一视角水平视角下限（度）与竖直视角上限（度）。 */
const FIRST_MIN_HFOV = 74
const FIRST_MAX_VFOV = 96

const DEG = Math.PI / 180

/** 第一视角竖直 FOV：横屏保持原值，窄屏放宽到水平 ≥ FIRST_MIN_HFOV。 */
export function firstPersonFov(baseV: number, aspect: number): number {
  if (!(aspect > 0)) return baseV
  const need = (2 * Math.atan(Math.tan((FIRST_MIN_HFOV * DEG) / 2) / aspect)) / DEG
  return Math.min(FIRST_MAX_VFOV, Math.max(baseV, need))
}

export function createRideCamera(camera: THREE.PerspectiveCamera, player: ParkPlayer): RideCamera {
  let active = false
  let mode: RideCamMode = 'first'
  let eyeY = 0
  let orbitM = 6
  let yaw0 = 0
  let pitch0 = 0
  let pref: (() => number | null) | null = null
  let touched = false
  let returning = false
  let idle = 0
  let lastYaw = 0
  let lastPitch = 0
  let hasLast = false
  /** 过渡：起点机位 + 进度（≥ 1 = 不过渡）。 */
  let u = 1
  let outU = 1
  /** 进座前的 FOV（离座缓回它）与过渡起点 FOV。 */
  let fov0 = camera.fov
  let fromFov = camera.fov
  const fromP = new THREE.Vector3()
  const fromQ = new THREE.Quaternion()
  const dir = new THREE.Vector3(0, 0, -1)
  const euler = new THREE.Euler(0, 0, 0, 'YXZ')
  const toP = new THREE.Vector3()
  const toQ = new THREE.Quaternion()
  const look = new THREE.Matrix4()
  const target = new THREE.Vector3()
  const ease = (k: number) => k * k * (3 - 2 * k)

  const baseYaw = () => Math.atan2(-dir.x, -dir.z)
  const getPref = (): number | null => {
    const v = pref?.() ?? null
    return v !== null && Number.isFinite(v) ? v : null
  }

  function resetOrbit(): void {
    touched = false
    returning = false
    idle = 0
    lastYaw = player.yaw
    lastPitch = player.pitch
    hasLast = true
  }

  function snapshot(): void {
    fromP.copy(camera.position)
    fromQ.copy(camera.quaternion)
    fromFov = camera.fov
  }

  function setFov(v: number): void {
    if (Math.abs(camera.fov - v) < 1e-3) return
    camera.fov = v
    camera.updateProjectionMatrix()
  }

  function recenter(): void {
    if (mode === 'first') {
      player.yaw = yaw0
      player.pitch = pitch0
    } else {
      player.yaw = getPref() ?? baseYaw()
      player.pitch = ORBIT_PITCH
      resetOrbit()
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
      pref = o.orbitYaw ?? null
      yaw0 = player.yaw
      pitch0 = 0
      if (mode === 'first') {
        player.pitch = 0
        touched = false
        returning = false
        idle = 0
        hasLast = false
      } else {
        const p = getPref()
        if (p !== null) player.yaw = p
        player.pitch = ORBIT_PITCH
        resetOrbit()
      }
      active = true
      // 离座缓回途中又上座：沿用原 FOV，别把半途值当基准
      if (outU >= 1) fov0 = camera.fov
      snapshot()
      u = 0
      outU = 1
    },
    exit() {
      if (!active) return
      active = false
      pref = null
      touched = false
      returning = false
      idle = 0
      hasLast = false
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
        player.yaw = getPref() ?? baseYaw()
        player.pitch = ORBIT_PITCH
        resetOrbit()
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
        const tilt = Math.atan2(dir.y, horiz)
        const pitch = Math.max(-1.2, Math.min(1.2, tilt - (tilt < -0.02 ? 0 : FIRST_DIP) + (player.pitch - pitch0)))
        euler.set(pitch, baseYaw() + (player.yaw - yaw0), 0)
        toP.set(ex, ey, ez)
      } else {
        const p = getPref()
        if (p !== null) {
          if (hasLast && (Math.abs(wrap(player.yaw - lastYaw)) > 1e-5 || Math.abs(player.pitch - lastPitch) > 1e-5)) {
            touched = true
            returning = false
            idle = 0
          } else {
            idle += dt
          }
          const delta = wrap(p - player.yaw)
          if (!touched) {
            player.yaw += delta * (1 - Math.exp(-dt * ORBIT_FOLLOW_K))
          } else {
            if (!returning && Math.abs(delta) > ORBIT_FREE_RAD && idle >= ORBIT_RETURN_IDLE_S - 1e-6) returning = true
            if (returning) {
              player.yaw += delta * (1 - Math.exp(-dt * ORBIT_RETURN_K))
              if (Math.abs(wrap(p - player.yaw)) < ORBIT_DONE_RAD) {
                touched = false
                returning = false
              }
            }
          }
          lastYaw = player.yaw
          lastPitch = player.pitch
          hasLast = true
        }
        const cp = Math.cos(player.pitch)
        toP.set(ex + Math.sin(player.yaw) * cp * orbitM, ey - Math.sin(player.pitch) * orbitM, ez + Math.cos(player.yaw) * cp * orbitM)
        euler.set(player.pitch, player.yaw, 0)
      }
      const floor = mode === 'orbit' ? player.cameraFloor(toP.x, toP.z) : -Infinity
      if (toP.y < floor) {
        // 抬高后仍盯住座位眼位（仰视时贴地掠过）
        toP.y = floor
        toQ.setFromRotationMatrix(look.lookAt(toP, target.set(ex, ey, ez), camera.up))
      } else toQ.setFromEuler(euler)
      const toFov = mode === 'first' ? firstPersonFov(fov0, camera.aspect) : fov0
      if (u < 1) {
        u = Math.min(1, u + dt / BLEND_S)
        const k = ease(u)
        camera.position.lerpVectors(fromP, toP, k)
        camera.quaternion.slerpQuaternions(fromQ, toQ, k)
        setFov(fromFov + (toFov - fromFov) * k)
      } else {
        camera.position.copy(toP)
        camera.quaternion.copy(toQ)
        setFov(toFov)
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
      setFov(fromFov + (fov0 - fromFov) * k)
      camera.updateMatrixWorld()
    },
  }
}
