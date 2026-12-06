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
 * - 环绕吊臂不穿壳（V2 上下客验收）：同跟拍一套体块三角（player.rideArm → cam-clear.armReach）求臂最多伸多长，
 *   BoomSmoother 平滑收放、相机进了挡区当帧退出 —— 站台棚 / 挑檐 / 立面挡在臂上就收到壳前，镜头到人的线段不穿壳。
 * - 离座走线上（frame 给 feet）：环绕镜头中心另不低于脚下台面 + CAM_GROUND_M（甲板 / 出口坡；第一视角 = 人眼，本就高于台面，不套下限）；
 *   环绕臂收到 ≤ WALK_ORBIT_M（跟拍最近档），吊在人身后看他沿台沿 / 走道走，不伸进船体 / 飞椅这类不进镜头三角的活动件。
 */
import * as THREE from 'three'
import { MLD_PARK_Y, MLD_PLAYER } from '../contract.ts'
import { BoomSmoother, CAM_GROUND_M, newArmHit, type ArmHit, type ArmQuery } from './cam-clear.ts'

/** ride-camera 要的玩家接口（ParkPlayer 结构上满足；单测给桩）。 */
export interface RideCamPlayer {
  yaw: number
  pitch: number
  /** 地形口径的相机落点下限（世界高）。 */
  cameraFloor(x: number, z: number): number
  /** 环绕吊臂避壳（缺省 = 不查，臂长恒 orbitM）。walk = 离座走线上（加地形口径收臂）。 */
  rideArm?(q: ArmQuery, out: ArmHit, walk: boolean): ArmHit
}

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
  /**
   * 乘坐中每帧：eye = 座位眼位（root 局部系），dir = 座位朝向（不必归一化，(0,0,0) = 保持上一帧）。
   * feet = 离座走线上人的脚下台面高（root 局部系；缺省 = 坐着，不加台面下限）。
   */
  frame(dt: number, eye: Readonly<THREE.Vector3>, dir: Readonly<THREE.Vector3>, feet?: number): void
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
/** 离座走线上环绕臂上限（米）= 跟拍最近档（梦幻旅程馆内 orbitM 同值）。 */
const WALK_ORBIT_M = MLD_PLAYER.followMin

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

export function createRideCamera(camera: THREE.PerspectiveCamera, player: RideCamPlayer): RideCamera {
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
  /** 环绕吊臂：避壳查询 / 结果 / 平滑臂长（进座、切到环绕时落到 orbitM）。 */
  const arm: ArmQuery = { lx: 0, ly: 0, lz: 0, bx: 0, by: 0, bz: 0, boom: 0, feetY: 0, rx: 0, ry: 0, rz: 0, ux: 0, uy: 0, uz: 0 }
  const armHit = newArmHit()
  const boom = new BoomSmoother(6)
  /** 进座 / 切到环绕后的第一帧：臂长直接落到查壳结果（不从 orbitM 慢收，免得头几帧在壳里）。 */
  let snapBoom = true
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
      // 回正 = 方位角当帧换向：吊臂按新方向当帧查壳落位（同 toggle），不从旧臂长穿壳慢收
      snapBoom = true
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
      snapBoom = true
      pref = o.orbitYaw ?? null
      if (!Number.isFinite(player.yaw)) player.yaw = 0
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
        if (!Number.isFinite(player.yaw)) player.yaw = baseYaw()
        yaw0 = player.yaw
        pitch0 = 0
        player.pitch = 0
      } else {
        player.yaw = getPref() ?? baseYaw()
        player.pitch = ORBIT_PITCH
        resetOrbit()
        snapBoom = true
      }
    },
    recenter() {
      if (active) recenter()
    },
    frame(dt, eye, d, feet) {
      // 非有限输入不推进（不把镜头写成 NaN）：dt / 眼位坏了跳过这帧，拖拽角坏了回到进座角 / 默认俯角
      if (!active || !(dt >= 0 && dt < Infinity)) return
      if (!(Number.isFinite(eye.x) && Number.isFinite(eye.y) && Number.isFinite(eye.z))) return
      if (!Number.isFinite(player.yaw)) player.yaw = yaw0
      if (!Number.isFinite(player.pitch)) player.pitch = mode === 'first' ? 0 : ORBIT_PITCH
      if (Number.isFinite(d.x) && Number.isFinite(d.y) && Number.isFinite(d.z) && d.lengthSq() > 1e-8) {
        dir.lerp(toP.copy(d).normalize(), 1 - Math.exp(-dt * 4)).normalize()
      }
      const walking = feet !== undefined && Number.isFinite(feet)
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
        } else {
          // 没有首选角（项目没配 / 非离座段）：不跟、也不记拖拽；等首选角出现那帧从头判，不把旧角当成「刚拖过」
          touched = false
          returning = false
          idle = 0
          hasLast = false
        }
        const cp = Math.cos(player.pitch)
        const sp = Math.sin(player.pitch)
        const sy = Math.sin(player.yaw)
        const cy = Math.cos(player.yaw)
        // 吊臂方向 = 视线反向；撞壳就收到壳前（同跟拍 armReach + BoomSmoother）
        const bx = sy * cp
        const by = -sp
        const bz = cy * cp
        // 没注入 rideArm = 不查壳，臂长恒 orbitM（同改前）
        let reach = orbitM
        if (player.rideArm) {
          const want = walking ? Math.min(orbitM, WALK_ORBIT_M) : orbitM
          const q = arm
          q.lx = ex
          q.ly = ey
          q.lz = ez
          q.bx = bx
          q.by = by
          q.bz = bz
          // 查到现臂长为止：离座把臂从 orbitM 收到 3.2 m 的途中，3.2 m 外那段也要有挡区（相机在壳里就当帧退出）
          q.boom = snapBoom ? want : Math.max(want, boom.value)
          q.feetY = walking ? feet + MLD_PARK_Y : ey
          q.rx = cy
          q.ry = 0
          q.rz = -sy
          q.ux = sy * sp
          q.uy = cp
          q.uz = cy * sp
          const hit = player.rideArm(q, armHit, walking)
          const lim = Math.min(want, hit.reach)
          // dt = 0 帧（flow-session.update(0)）不推进平滑：BoomSmoother.step 遇 dt ≤ 0 会当帧 snap，收臂途中会一步到位
          reach = snapBoom ? boom.snap(lim) : dt > 0 ? boom.step(lim, hit.zones, hit.nz, dt, hit.by !== 0 && hit.reach < want + 1e-4) : boom.value
          snapBoom = false
        }
        toP.set(ex + bx * reach, ey + by * reach, ez + bz * reach)
        euler.set(player.pitch, player.yaw, 0)
      }
      // 下限只管环绕（第一视角 = 人眼，站着 / 坐着都高于台面）：地形口径；离座走线上再加脚下台面 + 余量（甲板高于地形时地形下限管不到）
      let floor = -Infinity
      if (mode === 'orbit') {
        floor = player.cameraFloor(toP.x, toP.z)
        if (walking) floor = Math.max(floor, (feet as number) + MLD_PARK_Y + CAM_GROUND_M)
      }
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
      if (active || outU >= 1 || !(dt >= 0 && dt < Infinity)) return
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
