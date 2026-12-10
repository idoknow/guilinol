// 远端玩家上下车重演（IDOK-1227）。
// 联机位置走实时服的二进制快照，协议里没有动画阶段；这里在 vk 从空跳到载具（或反过来）的那一刻，
// 在本地用和自己上下车同一张时间表重演：汽车驾驶座走到车门 → 开门 → 入座 → 关门，下车反向；
// 两轮车跨上 / 跨下。乘客座位、船等其他载具照旧直接坐上去。
import * as T from 'three'
import {seatPoint, seatPose, type VehiclePose} from '../carpool/seats'
import {passengerArms} from '../helicopter/arms'
import type {AvatarRig} from './avatar-rig'
import type {DoorSide} from './car-door'
import {
  createDoorSlot,
  dismountSide,
  fitCarSink,
  headTopAbove,
  planCarMount,
  poseCarDismount,
  poseCarMount,
  type CarFrame,
  type CarMountPlan,
} from './driver-pose'
import {RIDER_JOINT_NAMES, type RiderJointName, type RiderJoints} from './ebike-fx'
import {CAR_DISMOUNT_TOTAL, carDismountPhase, carMountTotal, smooth, TWO_WHEEL_MOUNT} from './mount-seq'
import {createTwoWheelDismount, poseTwoWheelMount} from './two-wheel-pose'

/** vehicleModel 的静态车几何已乘上的缩放（与 car.ts 的 CAR_SCALE 一致）。 */
const STATIC_CAR_UNIT = 0.85
const TWO_WHEEL = new Set(['bike', 'sbike', 'bicycle'])
/** 插值出来的载具位姿离最新一包超过这个距离（米），就先用最新一包（刚上车时缓冲里还是步行样本）。 */
const CRAFT_LAG = 0.3

type Mode = '' | 'carIn' | 'carOut' | 'carTail' | 'bikeIn' | 'bikeOut'
type Rot = [number, number, number]

/** 最新一包里和上下车有关的字段（不经插值缓冲）。 */
export interface RemoteMountPacket {
  x: number
  y: number
  z: number
  yaw: number
  bx: number
  bz: number
  byaw: number
  vo?: number
}

export interface RemoteMountFrame {
  /** 远端角色根节点（位置、朝向）；`rig` 是它的骨架。 */
  root: T.Group
  rig: AvatarRig
  /** 这个人画的载具网格（vehicleModel）。 */
  vehicle: T.Mesh
  /** 当前载具种类（'' = 步行）、座位号、插值后的载具位姿、这个人是否在画载具。 */
  kind: string
  seat: number
  craft: VehiclePose | undefined
  draws: boolean
  latest: RemoteMountPacket
  knocked: boolean
  dt: number
}

export function createRemoteMount() {
  let seen = false,
    mode: Mode = '',
    elapsed = 0,
    prevKind = '',
    prevSeat = 0,
    prevDraws = false,
    side: DoorSide = -1,
    plan: CarMountPlan | null = null,
    arms: ReturnType<typeof passengerArms> | null = null,
    bikeKind = '',
    footYaw = 0,
    seatYaw = 0,
    headTop = 1.8
  const foot = new T.Vector3(),
    seat = new T.Vector3(),
    tmp = new T.Vector3()
  const lastCraft: VehiclePose = {x: 0, y: 0, z: 0, yaw: 0, pitch: 0, lean: 0, speed: 0}
  const latestCraft: VehiclePose = {x: 0, y: 0, z: 0, yaw: 0, pitch: 0, lean: 0, speed: 0}
  const car: CarFrame = {x: 0, y: 0, z: 0, heading: 0}
  const door = createDoorSlot()
  const noRot = new Map<RiderJointName, Rot>()
  const targets = Object.fromEntries(RIDER_JOINT_NAMES.map(name => [name, [0, 0, 0]])) as Record<RiderJointName, Rot>
  let twoWheel: ReturnType<typeof createTwoWheelDismount> | null = null

  const stop = () => {
    mode = ''
    plan = null
    door.close()
  }
  const frameOf = (v: VehiclePose) => Object.assign(car, {x: v.x, y: v.y, z: v.z, heading: v.yaw})
  /** 插值位姿追上最新一包之前先用最新一包，免得刚上车那几帧按旧样本规划路线。 */
  const settled = (craft: VehiclePose, p: RemoteMountPacket) => {
    Object.assign(latestCraft, {x: p.bx, y: p.y + (p.vo ?? 0), z: p.bz, yaw: p.byaw})
    return Math.hypot(craft.x - p.bx, craft.z - p.bz) < CRAFT_LAG ? craft : latestCraft
  }
  /** 读出骑稳后的关节角（seatPose 写完再拷出来）。 */
  const readTargets = (rig: AvatarRig) => {
    for (const name of RIDER_JOINT_NAMES) {
      const r = rig.joints[name]?.rotation
      const t = targets[name]
      t[0] = r?.x ?? 0
      t[1] = r?.y ?? 0
      t[2] = r?.z ?? 0
    }
  }

  function begin(f: RemoteMountFrame) {
    const {root, rig, kind, craft} = f
    stop()
    elapsed = 0
    if (f.knocked) return
    if (!prevKind && kind === 'car' && f.seat === 0 && f.draws && craft) {
      mode = 'carIn'
      plan = planCarMount(frameOf(settled(craft, f.latest)), foot, footYaw)
      side = plan.side
    } else if (!prevKind && TWO_WHEEL.has(kind) && f.seat === 0 && f.draws && craft) {
      mode = 'bikeIn'
      bikeKind = kind
    } else if (prevKind === 'car' && !kind && prevSeat === 0 && prevDraws) {
      mode = 'carOut'
      side = dismountSide(frameOf(lastCraft), f.latest)
    } else if (TWO_WHEEL.has(prevKind) && !kind && prevSeat === 0 && prevDraws) {
      mode = 'bikeOut'
      // 起点是上一帧的骑姿：先把坐姿写回骨架，跨下从这里过渡。
      seatPose(rig, prevKind, 0, 0, 0)
      twoWheel ??= createTwoWheelDismount(root, rig.joints as unknown as RiderJoints)
      twoWheel.start(seat, seatYaw, lastCraft.yaw)
    }
    if (mode === 'carIn' || mode === 'carOut') {
      // 编排函数从根节点找骨架（批量写关节）；伸手 IK 按骨骼名找，每次开始重建。
      root.userData.avatarRig ??= rig
      arms = passengerArms(root)
      // 坐姿下沉按这辆车的车顶和这个人的头高重新量（pose 里第一次拿到车身时定）。
      headTop = headTopAbove(root)
      car.sink = undefined
    }
  }

  /** 按当前模式摆一帧。'person' = 人由重演摆；'vehicle' = 人交还了、只剩车门在合；'' = 播完。 */
  function pose(f: RemoteMountFrame): 'person' | 'vehicle' | '' {
    const {root, rig, vehicle, craft, dt} = f
    if (dt > 0) elapsed += Math.min(0.12, dt)
    const host = {mesh: vehicle, unit: STATIC_CAR_UNIT}
    if (mode === 'carIn' && plan && craft && arms) {
      if (elapsed >= carMountTotal(plan.approach)) return ''
      const frame = frameOf(settled(craft, f.latest))
      fitCarSink(frame, vehicle, headTop)
      poseCarMount(root, rig.joints, arms, plan, elapsed, frame, door.use(host, side))
      return 'person'
    }
    if (mode === 'carOut' || mode === 'carTail') {
      if (elapsed >= CAR_DISMOUNT_TOTAL) return ''
      showParked(vehicle, lastCraft)
      if (mode === 'carTail') {
        door.use(host, side)?.set(carDismountPhase(elapsed).door)
        return 'vehicle'
      }
      if (!arms) return ''
      tmp.copy(root.position)
      const frame = frameOf(lastCraft)
      fitCarSink(frame, vehicle, headTop)
      const out = poseCarDismount(root, rig.joints, arms, side, elapsed, frame, tmp, f.latest.yaw, door.use(host, side))
      if (!out) return 'person'
      mode = 'carTail'
      return 'vehicle'
    }
    if (mode === 'bikeIn' && craft) {
      if (elapsed >= TWO_WHEEL_MOUNT) return ''
      const c = settled(craft, f.latest)
      seatPoint(bikeKind, 0, c, tmp)
      seatPose(rig, bikeKind, 0, 0, 0)
      readTargets(rig)
      const p = smooth(elapsed / TWO_WHEEL_MOUNT)
      poseTwoWheelMount(
        root,
        rig.joints as unknown as RiderJoints,
        p,
        {pos: foot, yaw: footYaw, rot: noRot},
        tmp,
        c.y,
        c.yaw,
        targets,
      )
      return 'person'
    }
    if (mode === 'bikeOut' && twoWheel) {
      showParked(vehicle, lastCraft)
      tmp.copy(root.position)
      return twoWheel.apply(tmp, f.latest.yaw, dt) ? '' : 'person'
    }
    return ''
  }

  return {
    /**
     * 每帧在载具和座位摆好之后、套坐姿之前调用。返回 true = 这一帧人由重演摆
     * （调用方别再套坐姿，车里的人也要显示）。
     */
    update(f: RemoteMountFrame): boolean {
      const {root, kind, craft} = f
      // 第一次看到这个人（刚进视野、已经在车上）：照现状接上，不重演上车。
      if (!seen) {
        seen = true
        prevKind = kind
        prevSeat = f.seat
        prevDraws = f.draws
      }
      if (kind !== prevKind) begin(f)
      else if (f.knocked && mode) stop()
      // 这一帧插值出来的落脚点 / 座位 / 车位姿，给下一次切换当起点（重演改写之前记）。
      if (!kind) {
        foot.copy(root.position)
        footYaw = root.rotation.y
      } else if (craft) {
        Object.assign(lastCraft, craft)
        if (!mode) {
          seat.copy(root.position)
          seatYaw = root.rotation.y
        }
      }
      prevKind = kind
      prevSeat = f.seat
      prevDraws = f.draws
      if (!mode) return false
      const state = pose(f)
      if (!state) stop()
      return state === 'person'
    },
    dispose: stop,
  }
}

/** 下车动画期间留着刚停下的车（远端下车后就不再上报那辆车了）。 */
function showParked(vehicle: T.Mesh, v: VehiclePose) {
  vehicle.visible = true
  vehicle.position.set(v.x, v.y, v.z)
  vehicle.rotation.set(0, v.yaw, 0, 'YXZ')
}

export type RemoteMount = ReturnType<typeof createRemoteMount>
