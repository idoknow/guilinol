// 两轮车（电驴、共享电单车、自行车）跨上 / 跨下编排（IDOK-1227）。
// 跨上：走到车左边扶住车把（前 45 %）→ 右腿抬高从车座后面跨过去坐下（后 55 %）。
// 跨下：右腿从车座后面跨回来、站到车左边（前 55 %）→ 迈到落脚点、转向原来的朝向（后 45 %）。
// 只管展示；能不能骑走看 ridePose.mounted（模拟侧），跨下时的锁步行在 dismountLock。
import * as T from 'three'
import {RIDER_JOINT_NAMES, type RiderJointName, type RiderJoints} from './ebike-fx'
import {smooth, TWO_WHEEL_DISMOUNT} from './mount-seq'

type Rot = [number, number, number]
type Targets = Record<RiderJointName, Rot>

/** 车左侧站位（离座椅中心的横向距离，米）。 */
const SIDE_STEP = 0.46
const SPLIT = 0.45

const lerp = T.MathUtils.lerp
const shortestAngle = (from: number, to: number) => Math.atan2(Math.sin(to - from), Math.cos(to - from))
const tmpStand = new T.Vector3()

/** 车左侧站位：座椅正下方往左挪 SIDE_STEP，落在地面高度。 */
function standBeside(seat: T.Vector3, heading: number, groundY: number, out: T.Vector3) {
  return out.set(seat.x - Math.cos(heading) * SIDE_STEP, groundY, seat.z + Math.sin(heading) * SIDE_STEP)
}

/** 右腿跨过车座：抬高、外展、屈膝，上身前倾压住车把。 */
function swingRightLeg(joints: RiderJoints, swing: number) {
  if (swing <= 1e-4) return
  const tr = joints.ThighR?.rotation,
    sr = joints.ShinR?.rotation,
    to = joints.Torso?.rotation
  if (tr) {
    tr.x += swing * 0.95
    tr.z -= swing * 0.62
  }
  if (sr) sr.x -= swing * 0.95
  if (to) to.x -= swing * 0.22
}

/**
 * 跨上：`p` 是 0→1 的进度（已缓动），`targets` 是坐稳后的骑姿关节，`from` 是开始时的关节角。
 * 直接写人物位置、朝向和关节。
 */
export function poseTwoWheelMount(
  figure: T.Object3D,
  joints: RiderJoints,
  p: number,
  start: {pos: T.Vector3; yaw: number; rot: Map<RiderJointName, Rot>},
  seat: T.Vector3,
  groundY: number,
  heading: number,
  targets: Targets,
) {
  const stand = standBeside(seat, heading, groundY, tmpStand)
  const a = smooth(p / SPLIT),
    b = smooth((p - SPLIT) / (1 - SPLIT))
  if (p < SPLIT) {
    // 走到车左边：脚下按距离迈步，转向车头。
    const dist = Math.hypot(stand.x - start.pos.x, stand.z - start.pos.z)
    figure.position.set(lerp(start.pos.x, stand.x, a), lerp(start.pos.y, groundY, a), lerp(start.pos.z, stand.z, a))
    figure.rotation.set(0, start.yaw + shortestAngle(start.yaw, heading) * a, 0, 'YXZ')
    const phase = ((a * dist) / 1.2) * Math.PI * 2,
      amp = Math.min(1, dist / 0.25) * Math.sin(Math.PI * a),
      sl = Math.sin(phase)
    for (const name of RIDER_JOINT_NAMES) {
      const from = start.rot.get(name) ?? [0, 0, 0]
      joints[name]?.rotation.set(from[0] * (1 - a), from[1] * (1 - a), from[2] * (1 - a))
    }
    const reachBars = smooth((a - 0.4) / 0.6)
    const set = (name: RiderJointName, dx: number) => {
      const r = joints[name]?.rotation
      if (r) r.x += dx
    }
    set('ThighL', 0.45 * sl * amp)
    set('ThighR', -0.45 * sl * amp)
    set('ShinL', -0.5 * Math.max(0, Math.cos(phase)) * amp)
    set('ShinR', -0.5 * Math.max(0, -Math.cos(phase)) * amp)
    set('ArmL', targets.ArmL[0] * 0.75 * reachBars - 0.3 * sl * amp)
    set('ArmR', targets.ArmR[0] * 0.75 * reachBars + 0.3 * sl * amp)
    set('ForearmL', targets.ForearmL[0] * reachBars)
    set('ForearmR', targets.ForearmR[0] * reachBars)
    return
  }
  // 右腿跨过车座坐下：人从车左侧挪到座椅上，轻微向车身方向侧倾。
  const arc = Math.sin(Math.PI * b)
  figure.position.set(lerp(stand.x, seat.x, b), lerp(groundY, seat.y, b) + arc * 0.1, lerp(stand.z, seat.z, b))
  figure.rotation.set(0, heading, arc * 0.08, 'YXZ')
  for (const name of RIDER_JOINT_NAMES) {
    const [tx, ty, tz] = targets[name]
    const k = name === 'ArmL' || name === 'ArmR' ? 0.75 + 0.25 * b : name.startsWith('Forearm') ? 1 : b
    joints[name]?.rotation.set(tx * k, ty * k, tz * k)
  }
  swingRightLeg(joints, arc)
}

/** 跨下（展示 dt 推进）：从座椅跨到车左边，再迈到落脚点。 */
export function createTwoWheelDismount(figure: T.Object3D, joints: RiderJoints) {
  const from = new T.Vector3(),
    stand = new T.Vector3()
  const startRot = new Map<RiderJointName, Rot>()
  let elapsed = Infinity,
    heading = 0,
    fromYaw = 0
  return {
    get active() {
      return elapsed < TWO_WHEEL_DISMOUNT
    },
    /** seatPos / seatYaw：下车前人物在座椅上的展示位姿；bikeHeading：车头朝向。 */
    start(seatPos: T.Vector3, seatYaw: number, bikeHeading: number) {
      from.copy(seatPos)
      fromYaw = seatYaw
      heading = bikeHeading
      elapsed = 0
      for (const name of RIDER_JOINT_NAMES) {
        const r = joints[name]?.rotation
        startRot.set(name, r ? [r.x, r.y, r.z] : [0, 0, 0])
      }
    },
    reset() {
      elapsed = Infinity
    },
    /** 每帧；返回 true 的那一帧交还步行动画（只返回一次）。 */
    apply(currentFootPos: T.Vector3, targetYaw: number, dt: number): boolean {
      if (!(elapsed < TWO_WHEEL_DISMOUNT)) return false
      if (dt > 0) elapsed = Math.min(TWO_WHEEL_DISMOUNT, elapsed + Math.min(0.12, dt))
      const u = elapsed / TWO_WHEEL_DISMOUNT
      if (u >= 1) {
        elapsed = Infinity
        for (const name of RIDER_JOINT_NAMES) joints[name]?.rotation.set(0, 0, 0)
        figure.rotation.set(0, targetYaw, 0, 'YXZ')
        return true
      }
      const groundY = currentFootPos.y
      standBeside(from, heading, groundY, stand)
      const a = smooth(u / 0.55),
        b = smooth((u - 0.55) / 0.45)
      const arc = Math.sin(Math.PI * a)
      const x = lerp(lerp(from.x, stand.x, a), currentFootPos.x, b),
        z = lerp(lerp(from.z, stand.z, a), currentFootPos.z, b)
      figure.position.set(x, lerp(from.y, groundY, a) + arc * 0.08, z)
      const yawA = fromYaw + shortestAngle(fromYaw, heading) * a
      figure.rotation.set(0, yawA + shortestAngle(yawA, targetYaw) * b, -arc * 0.06, 'YXZ')
      for (const name of RIDER_JOINT_NAMES) {
        const [fx, fy, fz] = startRot.get(name) ?? [0, 0, 0]
        // 手在车把上留到最后才松开，腿先回来。
        const keep = name.startsWith('Arm') || name.startsWith('Forearm') ? 1 - smooth((u - 0.35) / 0.4) : 1 - a
        joints[name]?.rotation.set(fx * keep, fy * keep, fz * keep)
      }
      swingRightLeg(joints, arc)
      return false
    },
  }
}
export type TwoWheelDismount = ReturnType<typeof createTwoWheelDismount>
