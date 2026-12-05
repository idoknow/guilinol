import * as THREE from 'three'
import type { SeatFn } from '../../life/seats.ts'
import { rideDuration } from '../../play/ride-flow.ts'
import { SURF_CYCLE, SURF_SEAT_EYE } from '../../lands/pacific/boats.ts'

type PoseFn = (phase: number, boat: number, out: THREE.Matrix4) => void

/**
 * V2 拾珠偏航：插件在玩家本班乘坐段把 on 置真，写入载客船（0 号）此刻的右偏量 lat（米）与侧倾 roll（弧度）。
 * boatPose 对 0 号船在水道位姿上再乘一次局部平移 / 滚转；船体网格、座位眼位、V2-A 上座乘客都读 boatPose，所以一起动。
 * on 为假（默认）时 boatPose 与 V1 逐位一致。片区 boats.ts 不用改。
 */
export const surfHelm: { on: boolean; lat: number; roll: number } = { on: false, lat: 0, roll: 0 }

export interface SurfDispatch {
  /** 船体位姿（含 0 号船偏航）。 */
  boatPose(t: number, boat: number, out: THREE.Matrix4): void
  /** 0 号船此刻在水道周期上的相位（秒，0 = 码头）；乘坐段外恒 0。 */
  phaseAt(t: number): number
  /** 水道原始位姿（不含偏航），phase 与 surfPose 同口径。 */
  readonly pose: PoseFn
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
  let start = -Infinity
  let lastTime = -Infinity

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
    out.set(x, SURF_SEAT_EYE.eye[1], z).applyMatrix4(matrix)
    target.set(...SURF_SEAT_EYE.look).transformDirection(matrix)
    const dt = t - lastTime
    if (dt < 0 || dt > 0.25) heading.copy(target)
    else if (dt > 0) heading.lerp(target, 1 - Math.exp(-dt / 0.13)).normalize()
    fwd.copy(heading)
    lastTime = t
    return true
  }
  const api: SurfDispatch = { boatPose, phaseAt, pose, seat }
  surfLive.current = api
  return api
}
