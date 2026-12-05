import * as THREE from 'three'
import type { SeatFn } from '../../life/seats.ts'
import { rideDuration } from '../../play/ride-flow.ts'
import { SURF_CYCLE, SURF_SEAT_EYE } from '../../lands/pacific/boats.ts'
import flow from './flow.ts'
import { aimAt, planAim, type AimTable } from './aim.ts'

type PoseFn = (phase: number, boat: number, out: THREE.Matrix4) => void

/**
 * V2 拾珠偏航：插件在玩家本班乘坐段把 on 置真，写入载客船（0 号）此刻的右偏量 lat（米）与侧倾 roll（弧度）。
 * boatPose 对 0 号船在水道位姿上再乘一次局部平移 / 滚转；船体网格、座位眼位、V2-A 上座乘客都读 boatPose，所以一起动。
 * on 为假（默认）时 boatPose 与 V1 逐位一致。片区 boats.ts 不用改。
 */
export const surfHelm: { on: boolean; lat: number; roll: number } = { on: false, lat: 0, roll: 0 }

/**
 * V2 拾珠机位：插件在玩家本班乘坐段把 w 从 0 缓到 1（landed 起缓回 0），只作用于玩家那个座位（slot）。
 * w > 0 时座位眼位从前排座上抬到船头上方（SURF_HELM_CAM，船局部），俯 12° 看前方水道：水平朝向取船往后
 * ahead 几个时刻所在点的平均方向（≈ 航线前方 4–16 m）；落水左钩弯、回港急弯和进港再按 aim.ts 修正表转向水面
 * （偏航角速度 ≤ 90°/s），其余地方修正为 0。
 * w = 0（默认）时座位函数与 V1 逐位一致。
 */
export const surfCam: { w: number; slot: number } = { w: 0, slot: -1 }

/** 视线修正开关（默认开；`?verify` 探针 `__mldSurf.aim(false)` 关掉做同一班修前 / 修后对比）。 */
export const surfAim = { on: true }

/** 拾珠机位（船局部：+z 船头、+x 左舷）：眼高、前后、俯角（rad）、俯仰跟船的超前（秒）、看前方取的超前时刻（秒）。 */
export const SURF_HELM_CAM = { y: 2.6, z: 0.8, pitch: 0.21, lead: 0.38, ahead: [1.2, 2.2, 3.2, 4.2, 5.2] } as const
const CAM_EYE = new THREE.Vector3(0, SURF_HELM_CAM.y, SURF_HELM_CAM.z)
const SEAT_LOOK = new THREE.Vector3(...SURF_SEAT_EYE.look).normalize()
/** 乘坐相机第一视角的眼高修正（flow.camera.eyeY）。 */
const EYE_Y = flow.camera?.eyeY ?? 0

/**
 * 乘坐相机的复本：ride-camera 第一视角每帧 dir 按 1 − e^(−4 dt) 追座位朝向、眼 = 座位眼位 + eyeY（园区 root 局部）。
 * 座位函数每帧顺手算一份，插件按它把灯格匾挂在画面左下（view.ts plaqueMatrix）。on = 正在拾珠机位上；aim = 这一帧的视线修正（弧度）。
 */
export const surfView = { on: false, eye: new THREE.Vector3(), dir: new THREE.Vector3(0, 0, 1), aim: 0 }

export interface SurfDispatch {
  /** 船体位姿（含 0 号船偏航）。 */
  boatPose(t: number, boat: number, out: THREE.Matrix4): void
  /** 0 号船此刻在水道周期上的相位（秒，0 = 码头）；乘坐段外恒 0。 */
  phaseAt(t: number): number
  /** 水道原始位姿（不含偏航），phase 与 surfPose 同口径。 */
  readonly pose: PoseFn
  /** 拾珠机位视线修正表（首次用到时按水道排一次，约几十毫秒；插件排队时先排好）。 */
  aim(): AimTable
  readonly seat: SeatFn
}

/** 片区建好后登记的最新一份（插件按它取航线与船体矩阵；片区重建会覆盖）。 */
export const surfLive: { current: SurfDispatch | null } = { current: null }

const OFFSET = new THREE.Matrix4()
const ROLL = new THREE.Matrix4()

/** The boarding boat stays at the quay between dispatches. Its mesh and all eyes sample the same clock. */
export function surfDispatch(pose: PoseFn): SurfDispatch {
  const duration = rideDuration(50)
  const matrix = new THREE.Matrix4()
  const heading = new THREE.Vector3()
  const target = new THREE.Vector3()
  const ahead = new THREE.Matrix4()
  const look = new THREE.Vector3()
  let start = -Infinity
  let lastTime = -Infinity
  let table: AimTable | null = null
  const aim = () => (table ??= planAim((u, out) => pose(u, 0, out), CAM_EYE, SURF_HELM_CAM.ahead, duration / SURF_CYCLE, SURF_CYCLE))

  function phaseAt(t: number): number {
    const elapsed = t - start
    return elapsed >= 0 && elapsed < duration ? elapsed * SURF_CYCLE / duration : 0
  }

  function boatPose(t: number, boat: number, out: THREE.Matrix4) {
    // surfPose applies each boat’s offset on the loop. Keep all three on one clock.
    pose(phaseAt(t), boat, out)
    // V2 偏航：局部 +x 是船的左舷，右偏 lat 即沿 −x 平移；roll 绕船纵轴。
    if (boat === 0 && surfHelm.on) out.multiply(OFFSET.makeTranslation(-surfHelm.lat, 0, 0)).multiply(ROLL.makeRotationZ(surfHelm.roll))
  }

  const seat: SeatFn = (t, out, fwd, ctx) => {
    if (ctx?.stage === 'ride') start = t - ctx.rideT
    boatPose(t, 0, matrix)
    const slot = Math.max(0, Math.floor(ctx?.slot ?? 0)) % 16
    const x = -0.67 + (slot % 4) * 0.45
    const z = SURF_SEAT_EYE.eye[2] - Math.floor(slot / 4) * 1.05
    const w = surfCam.w > 0 && slot === surfCam.slot ? surfCam.w * surfCam.w * (3 - 2 * surfCam.w) : 0
    if (w > 0) {
      out.set(x, SURF_SEAT_EYE.eye[1], z).lerp(CAM_EYE, w).applyMatrix4(matrix)
      // 俯仰：lead 秒后的船身俯仰再低 12°（白槽俯冲时跟着低头）
      boatPose(t + SURF_HELM_CAM.lead, 0, ahead)
      const fe = ahead.elements
      const p = Math.asin(Math.max(-1, Math.min(1, fe[9] / (Math.hypot(fe[8], fe[9], fe[10]) || 1)))) - SURF_HELM_CAM.pitch
      // 朝向：往后几个时刻船所在点的平均方向（夹在本班终点内）；都太近（回港停稳）就用船向
      let hx = 0
      let hz = 0
      const last = start + duration - 1e-3
      for (const L of SURF_HELM_CAM.ahead) {
        boatPose(Math.min(t + L, last), 0, ahead)
        const dx = ahead.elements[12] - out.x
        const dz = ahead.elements[14] - out.z
        const l = Math.hypot(dx, dz)
        if (l > 1) {
          hx += dx / l
          hz += dz / l
        }
      }
      if (hx * hx + hz * hz < 1e-4) {
        hx = fe[8]
        hz = fe[10]
      }
      // 视线修正：本班开船后按相位查表（landed 缓回座位那 0.7 s 停在终点值）
      const elapsed = t - start
      const d = surfAim.on && elapsed >= 0 ? aimAt(aim(), Math.min(elapsed, duration) * SURF_CYCLE / duration) : 0
      surfView.aim = d
      if (d !== 0) {
        const c = Math.cos(d)
        const sn = Math.sin(d)
        const rx = hx * c + hz * sn
        hz = hz * c - hx * sn
        hx = rx
      }
      const hl = Math.hypot(hx, hz) || 1
      look.set((hx / hl) * Math.cos(p), Math.sin(p), (hz / hl) * Math.cos(p))
      target.copy(SEAT_LOOK).transformDirection(matrix).lerp(look, w).normalize()
    } else {
      out.set(x, SURF_SEAT_EYE.eye[1], z).applyMatrix4(matrix)
      target.set(...SURF_SEAT_EYE.look).transformDirection(matrix)
    }
    const dt = t - lastTime
    const snap = dt < 0 || dt > 0.25
    if (snap) heading.copy(target)
    else if (dt > 0) heading.lerp(target, 1 - Math.exp(-dt / 0.13)).normalize()
    fwd.copy(heading)
    lastTime = t
    // 乘坐相机复本（只给灯格匾定位用，不回写座位）
    if (snap) surfView.dir.copy(heading)
    else if (dt > 0) surfView.dir.lerp(heading, 1 - Math.exp(-dt * 4)).normalize()
    surfView.eye.copy(out)
    surfView.eye.y += EYE_Y
    surfView.on = w > 0
    if (w === 0) surfView.aim = 0
    return true
  }
  const api: SurfDispatch = { boatPose, phaseAt, pose, seat, aim }
  surfLive.current = api
  return api
}
