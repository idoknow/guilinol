// 汽车上下车编排（IDOK-1227）：走到车门 → 伸手拉门 → 侧身钻进驾驶座 → 拉门关上；下车反过来：推门 → 转身迈出 → 门自己合上。
// 计时全在模拟侧（advanceMount / advanceDismount 在 fixedUpdate 里推进，?replay= 一致），这里只按时间读姿态。
// poseCarMount / poseCarDismount 是纯展示函数，本机玩家和远端玩家（net-players.ts）共用同一张时间表。
import * as T from 'three'
import {clearAvatarPose, getAvatarJoints, type AvatarJointMap} from './avatar-rig'
import {passengerArms} from '../helicopter/arms'
import {carConfig as ccfg} from './config'
import {CAR_SCALE} from '../drive/scale'
import {openCarDoor, type CarDoorRig, type DoorSide} from './car-door'
import {
  CAR_DISMOUNT_LOCK,
  CAR_DISMOUNT_TOTAL,
  carApproachSeconds,
  carDismountPhase,
  carMountPhase,
  carMountSeated,
  carMountTotal,
  smooth,
} from './mount-seq'

/** 车的位姿：x/y/z 是车底（地面）中心，heading 同 rides.heading（车头朝 -z 旋转 heading）。 */
export interface CarFrame {
  x: number
  y: number
  z: number
  heading: number
  /** 坐进座椅时人物原点相对车底下沉多少（负数），按车顶高度算（fitSeatSink）；缺省 SEAT_SINK。 */
  sink?: number
}
type P2 = readonly [number, number]
type XYZ = {x: number; y: number; z: number}

/** 车身坐标（米，已乘 CAR_SCALE）：x 向右、z 向车尾。 */
const STAND: P2 = [1.14, 0.2] // 车门外站位（×side）
const OPEN_BACK: P2 = [0.04, 0.1] // 拉门时往后让一小步
const GAP: P2 = [0.74, -0.2] // 门洞里的落脚点（×side）
const SEAT: P2 = [-0.36, -0.1] // 驾驶座（左舵，固定在左边）
const PASSENGER: P2 = [0.36, -0.1]
/** 坐进座椅时脚底（人物原点）相对车底下沉多少：坐垫顶 0.45 m，髋关节高约 0.92 m。 */
const SEAT_SINK = -0.4
/** 车顶矮、头会冒出车顶时最多再沉到这里（髋陷进坐垫，只有开着门那一下看得到）。 */
const SEAT_SINK_MIN = -0.65
/** 头顶（头发、帽子）离车顶外壳至少留这么多；车顶壳约 6 cm 厚，头顶藏在壳里，车外看不出来。 */
const ROOF_GAP = 0.05
const HALF_LEN = 2.05,
  HALF_W = 1.05

const SEATED = {thigh: 1.32, shin: -1.42, arm: 0.9, forearm: 0.35, torso: -0.06}

const shortestAngle = (from: number, to: number) => Math.atan2(Math.sin(to - from), Math.cos(to - from))
const lerp = T.MathUtils.lerp
const clamp01 = (v: number) => Math.min(1, Math.max(0, v))

function toWorld(car: CarFrame, lx: number, lz: number, out: T.Vector3) {
  const c = Math.cos(car.heading),
    s = Math.sin(car.heading)
  return out.set(car.x + lx * c + lz * s, car.y, car.z - lx * s + lz * c)
}
function toLocal(car: CarFrame, p: XYZ): [number, number] {
  const dx = p.x - car.x,
    dz = p.z - car.z,
    c = Math.cos(car.heading),
    s = Math.sin(car.heading)
  return [dx * c - dz * s, dx * s + dz * c]
}
/** 车身坐标里的朝向 (dx, dz) → 人物 rotation.y */
const localYaw = (car: CarFrame, dx: number, dz: number) => car.heading + Math.atan2(-dx, -dz)
const sinkOf = (car: CarFrame) => car.sink ?? SEAT_SINK

const roofRay = new T.Raycaster(),
  roofHits: T.Intersection[] = [],
  roofFrom = new T.Vector3(),
  down = new T.Vector3(0, -1, 0),
  headBox = new T.Box3(),
  headAt = new T.Vector3()

/** 驾驶座正上方车顶外壳离车底多高（一条竖直射线打车身网格）；没打到返回 null。 */
function roofOverSeat(body: T.Mesh, car: CarFrame): number | null {
  body.updateWorldMatrix(true, false)
  const p = toWorld(car, SEAT[0], SEAT[1], roofFrom)
  roofRay.set(p.setY(car.y + 4), down)
  roofHits.length = 0
  body.raycast(roofRay, roofHits)
  let top = -Infinity
  for (const hit of roofHits) top = Math.max(top, hit.point.y)
  return Number.isFinite(top) ? top - car.y : null
}

/** 人物原点到头顶（头部挂点上的头发、帽子）的高度，按人物现在的姿势量。 */
export function headTopAbove(figure: T.Object3D): number {
  const anchor = figure.getObjectByName('attach_head') ?? figure.getObjectByName('head')
  if (!anchor) return 1.8
  anchor.updateWorldMatrix(true, true)
  headBox.setFromObject(anchor)
  const top = headBox.isEmpty() ? anchor.getWorldPosition(headAt).y + 0.2 : headBox.max.y
  return top - figure.getWorldPosition(headAt).y
}

/** 坐姿下沉量：默认 SEAT_SINK；车顶装不下头就再往下沉（最多 SEAT_SINK_MIN），头顶不冒出车顶。 */
export function fitSeatSink(roof: number | null, headTop: number): number {
  if (roof === null) return SEAT_SINK
  return Math.max(SEAT_SINK_MIN, Math.min(SEAT_SINK, roof - ROOF_GAP - headTop))
}

/** 第一次拿到车身网格时按车顶定下这次上/下车的坐姿下沉，之后不再变（免得人上下跳）。射线没打到就下一帧再量。 */
export function fitCarSink(car: CarFrame, body: T.Mesh | null | undefined, headTop: number) {
  if (car.sink !== undefined || !body) return
  const roof = roofOverSeat(body, car)
  if (roof !== null) car.sink = fitSeatSink(roof, headTop)
}

/** 上车路线：从按下 F 的位置走到车门外站位；人在车头或车尾正前方时先绕到车角。 */
export interface CarMountPlan {
  side: DoorSide
  approach: number
  path: P2[]
  lengths: number[]
  total: number
  startYaw: number
  startY: number
}

export function planCarMount(car: CarFrame, foot: XYZ, yaw: number): CarMountPlan {
  const [lx, lz] = toLocal(car, foot)
  const side: DoorSide = lx > 0.3 ? 1 : -1
  const stand: P2 = [side * STAND[0], STAND[1]]
  const path: P2[] = [[lx, lz]]
  if (Math.abs(lx) < HALF_W && Math.abs(lz) > HALF_LEN - 0.3)
    path.push([side * (HALF_W + 0.2), Math.sign(lz) * (HALF_LEN + 0.15)])
  path.push(stand)
  const lengths: number[] = []
  let total = 0
  for (let i = 1; i < path.length; i++) {
    const d = Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1])
    lengths.push(d)
    total += d
  }
  return {side, approach: carApproachSeconds(total), path, lengths, total, startYaw: yaw, startY: foot.y}
}

function along(plan: CarMountPlan, s: number): [number, number, number, number] {
  let left = s
  for (let i = 0; i < plan.lengths.length; i++) {
    const len = plan.lengths[i]
    if (left <= len || i === plan.lengths.length - 1) {
      const [ax, az] = plan.path[i],
        [bx, bz] = plan.path[i + 1],
        t = len > 1e-6 ? clamp01(left / len) : 1
      return [lerp(ax, bx, t), lerp(az, bz, t), bx - ax, bz - az]
    }
    left -= len
  }
  const [x, z] = plan.path[plan.path.length - 1]
  return [x, z, 0, -1]
}

type PoseTable = Partial<Record<keyof AvatarJointMap, [number, number?, number?]>>
/** 一次写全部关节（没写的归零），蒙皮骨骼只重算一次；伸手 IK 要在这之后做。 */
function setJoints(figure: T.Group, j: AvatarJointMap, pose: PoseTable) {
  const rig = figure.userData.avatarRig as {batch?: (hold: boolean) => void} | undefined
  rig?.batch?.(true)
  for (const key of Object.keys(j) as (keyof AvatarJointMap)[]) {
    const v = pose[key]
    j[key]?.rotation.set(v?.[0] ?? 0, v?.[1] ?? 0, v?.[2] ?? 0)
  }
  rig?.batch?.(false)
}

function walkLegs(phase: number, amp: number) {
  const sl = Math.sin(phase),
    cl = Math.cos(phase)
  return {
    ThighL: [0.48 * sl * amp] as [number],
    ThighR: [-0.48 * sl * amp] as [number],
    ShinL: [-(0.12 + 0.62 * Math.max(0, cl)) * amp] as [number],
    ShinR: [-(0.12 + 0.62 * Math.max(0, -cl)) * amp] as [number],
    ArmL: [-0.32 * sl * amp, 0, 0.05] as [number, number, number],
    ArmR: [0.32 * sl * amp, 0, -0.05] as [number, number, number],
    ForearmL: [0.28] as [number],
    ForearmR: [0.28] as [number],
  }
}

function seatedJoints(lean = 0) {
  return {
    Torso: [SEATED.torso - lean] as [number],
    ThighL: [SEATED.thigh] as [number],
    ThighR: [SEATED.thigh] as [number],
    ShinL: [SEATED.shin] as [number],
    ShinR: [SEATED.shin] as [number],
    ArmL: [SEATED.arm] as [number],
    ArmR: [SEATED.arm] as [number],
    ForearmL: [SEATED.forearm] as [number],
    ForearmR: [SEATED.forearm] as [number],
  }
}

/** 站 ↔ 坐之间的过渡：sit 0 站直、1 坐好；duck 是钻门洞时的低头弯腰。 */
function crouchJoints(sit: number, duck: number, side: DoorSide) {
  const w = smooth(sit)
  return {
    Torso: [-0.42 * duck + SEATED.torso * w, 0, side * 0.1 * duck] as [number, number, number],
    Head: [0.22 * duck] as [number],
    ThighL: [SEATED.thigh * w + 0.2 * duck * (1 - w)] as [number],
    ThighR: [SEATED.thigh * smooth(sit * 1.15 - 0.15) + 0.2 * duck * (1 - w)] as [number],
    ShinL: [SEATED.shin * w - 0.3 * duck * (1 - w)] as [number],
    ShinR: [SEATED.shin * smooth(sit * 1.15 - 0.15) - 0.3 * duck * (1 - w)] as [number],
    ArmL: [0.35 + 0.55 * w] as [number],
    ArmR: [0.35 + 0.55 * w] as [number],
    ForearmL: [0.5 - 0.15 * w] as [number],
    ForearmR: [0.5 - 0.15 * w] as [number],
  }
}

type Arms = ReturnType<typeof passengerArms>
const tmpB = new T.Vector3(),
  tmpGrip = new T.Vector3()

function reach(arms: Arms, side: DoorSide, door: CarDoorRig | null) {
  if (!door) return
  const target = door.handle(tmpGrip)
  if (side < 0) arms.left(target)
  else arms.right(target)
}

/** 本机或远端上车姿态；返回 true = 已坐好关门（人物该藏起来）。 */
export function poseCarMount(
  figure: T.Group,
  joints: AvatarJointMap,
  arms: Arms,
  plan: CarMountPlan,
  elapsed: number,
  car: CarFrame,
  door: CarDoorRig | null,
): boolean {
  const s = carMountPhase(elapsed, plan.approach)
  door?.set(s.door)
  if (s.phase === 'done') return true
  const side = plan.side
  const faceDoor = localYaw(car, -side, -0.45)
  figure.rotation.x = figure.rotation.z = 0
  if (s.phase === 'approach') {
    const dist = smooth(s.u) * plan.total
    const [x, z, dx, dz] = along(plan, dist)
    const p = toWorld(car, x, z, tmpB)
    figure.position.set(p.x, lerp(plan.startY, car.y, s.u), p.z)
    const walkYaw = Math.hypot(dx, dz) > 1e-4 ? localYaw(car, dx, dz) : faceDoor
    const toWalk = plan.startYaw + shortestAngle(plan.startYaw, walkYaw) * smooth(s.u * 4)
    figure.rotation.y = toWalk + shortestAngle(toWalk, faceDoor) * smooth((s.u - 0.7) / 0.3)
    const amp = Math.min(1, dist / 0.25, (plan.total - dist) / 0.25)
    setJoints(figure, joints, walkLegs((dist / 1.25) * Math.PI * 2, Math.max(0, amp)))
    return false
  }
  if (s.phase === 'open') {
    const back = smooth((s.u - 0.35) / 0.65)
    const p = toWorld(car, side * (STAND[0] + OPEN_BACK[0] * back), STAND[1] + OPEN_BACK[1] * back, tmpB)
    figure.position.set(p.x, car.y, p.z)
    figure.rotation.y = faceDoor
    setJoints(figure, joints, {Torso: [-0.12 * smooth(s.u)], ThighL: [0.05], ShinL: [-0.08]})
    reach(arms, side, door)
    return false
  }
  if (s.phase === 'enter') {
    const u = s.u
    const target = side > 0 ? PASSENGER : SEAT
    // 先迈进门洞（转身背对座椅），再坐下、把腿收进来。
    const a = smooth(u / 0.45),
      b = smooth((u - 0.4) / 0.6)
    const gx = side * GAP[0],
      gz = GAP[1]
    const x = u < 0.45 ? lerp(side * (STAND[0] + OPEN_BACK[0]), gx, a) : lerp(gx, target[0], b)
    const z = u < 0.45 ? lerp(STAND[1] + OPEN_BACK[1], gz, a) : lerp(gz, target[1], b)
    const p = toWorld(car, x, z, tmpB)
    figure.position.set(p.x, car.y + sinkOf(car) * smooth((u - 0.3) / 0.6), p.z)
    // 转身：面朝车门 → 侧身（背朝车内）→ 面朝车头
    const sideways = localYaw(car, side, 0.25)
    const yawA = faceDoor + shortestAngle(faceDoor, sideways) * a
    figure.rotation.y = yawA + shortestAngle(yawA, car.heading) * b
    setJoints(figure, joints, crouchJoints((u - 0.25) / 0.75, Math.sin(Math.PI * clamp01(u * 1.1)), side))
    return false
  }
  // close：坐好，伸手把门拉上；右门上车的再挪到驾驶座。
  const slide = side > 0 ? smooth((s.u - 0.55) / 0.45) : 0
  const p = toWorld(car, side > 0 ? lerp(PASSENGER[0], SEAT[0], slide) : SEAT[0], SEAT[1], tmpB)
  figure.position.set(p.x, car.y + sinkOf(car), p.z)
  figure.rotation.y = car.heading
  setJoints(figure, joints, seatedJoints())
  if (s.u < 0.6) reach(arms, side, door)
  return false
}

/** 本机或远端下车姿态；返回 true = 已站到落脚点（推门 + 出车结束，门还在自己合）。 */
export function poseCarDismount(
  figure: T.Group,
  joints: AvatarJointMap,
  arms: Arms,
  side: DoorSide,
  elapsed: number,
  car: CarFrame,
  foot: XYZ,
  footYaw: number,
  door: CarDoorRig | null,
): boolean {
  const s = carDismountPhase(elapsed)
  door?.set(s.door)
  if (s.phase === 'close' || s.phase === 'done') return true
  figure.rotation.x = figure.rotation.z = 0
  if (s.phase === 'open') {
    const slide = side > 0 ? smooth(s.u / 0.5) : 0
    const p = toWorld(car, lerp(SEAT[0], PASSENGER[0], slide), SEAT[1], tmpB)
    figure.position.set(p.x, car.y + sinkOf(car), p.z)
    figure.rotation.y = car.heading
    setJoints(figure, joints, seatedJoints(0.08 * smooth(s.u)))
    reach(arms, side, door)
    return false
  }
  const u = s.u
  const from = side > 0 ? PASSENGER : SEAT
  const gx = side * GAP[0],
    gz = GAP[1]
  // 先转身把腿伸出门洞、起身，再迈到落脚点。
  const a = smooth(u / 0.5),
    b = smooth((u - 0.4) / 0.6)
  const p = toWorld(car, lerp(from[0], gx, a), lerp(from[1], gz, a), tmpB)
  const x = lerp(p.x, foot.x, b),
    z = lerp(p.z, foot.z, b)
  figure.position.set(x, lerp(car.y + sinkOf(car) * (1 - smooth((u - 0.2) / 0.55)), foot.y, b), z)
  const out = localYaw(car, side, -0.35)
  const yawA = car.heading + shortestAngle(car.heading, out) * a
  figure.rotation.y = yawA + shortestAngle(yawA, footYaw) * b
  setJoints(figure, joints, crouchJoints(1 - u / 0.75, Math.sin(Math.PI * clamp01(u * 1.15)), side))
  return false
}

/** 选下车门：落脚点在车身哪侧就开哪侧的门；正后方/正前方的落脚点走驾驶员门。 */
export function dismountSide(car: CarFrame, foot: XYZ): DoorSide {
  return toLocal(car, foot)[0] > 0.3 ? 1 : -1
}

interface DoorHost {
  mesh: T.Mesh
  unit: number
}

/** 开门套件跟着车身网格走：同一网格继续用，换了（溜车结束、动态车隐藏）就搬到新网格上。 */
export function createDoorSlot() {
  let rig: CarDoorRig | null = null,
    mesh: T.Mesh | null = null
  return {
    get rig() {
      return rig
    },
    use(host: DoorHost | null, side: DoorSide) {
      if (host?.mesh !== mesh || rig?.side !== side) {
        rig?.close()
        rig = host ? openCarDoor(host.mesh, side, host.unit) : null
        mesh = host?.mesh ?? null
      }
      return rig
    },
    close() {
      rig?.close()
      rig = null
      mesh = null
    },
  }
}

/**
 * 本机驾驶员。`dynamicBody()` 返回正在显示的动态车车身网格（玩家开的那辆车，车身坐标未缩放），没显示返回 null。
 * 下车时车门挂在动态车上（溜车）或停下的静态车上（startDismount 传进来）。
 */
export function createDriverPose(figure: T.Group, dynamicBody: () => T.Mesh | null) {
  const joints = getAvatarJoints(figure)
  let arms = passengerArms(figure)
  const door = createDoorSlot()
  const carNow: CarFrame = {x: 0, y: 0, z: 0, heading: 0}
  const dismountCar: CarFrame = {x: 0, y: 0, z: 0, heading: 0}
  const footNow = new T.Vector3()
  let plan: CarMountPlan | null = null
  let mountElapsed = Infinity,
    dismountElapsed = Infinity,
    dismountSideNow: DoorSide = -1,
    staticCar: T.Mesh | null = null,
    camArmOffset = 0,
    headTop = 1.8

  const mountTotal = () => (plan ? carMountTotal(plan.approach) : 0)
  const mounting = () => !!plan && mountElapsed < mountTotal()
  const dismounting = () => dismountElapsed < CAR_DISMOUNT_TOTAL
  let handedBack = true

  return {
    /** 已坐进驾驶座，可以开车（关门那 0.34 s 已经能起步）。 */
    get mounted() {
      return !plan || mountElapsed >= carMountSeated(plan.approach)
    },
    /** 上车或下车动画（含关门）还在播。 */
    get busy() {
      return mounting() || dismounting()
    },
    /** 下车推门 + 出车阶段：模拟侧据此锁步行输入。 */
    get exiting() {
      return dismountElapsed < CAR_DISMOUNT_LOCK
    },
    get mountSide() {
      return plan?.side ?? -1
    },
    startMount(footPos: XYZ, yaw: number, car: CarFrame) {
      plan = planCarMount(car, footPos, yaw)
      arms = passengerArms(figure)
      headTop = headTopAbove(figure)
      carNow.sink = undefined
      mountElapsed = 0
      dismountElapsed = Infinity
      door.close()
    },
    startDismount(carPos: XYZ, carHeading: number, active: boolean, landing: XYZ, parked: T.Object3D | null) {
      dismountCar.x = carPos.x
      dismountCar.y = carPos.y
      dismountCar.z = carPos.z
      dismountCar.heading = carHeading
      dismountSideNow = dismountSide(dismountCar, landing)
      staticCar = parked instanceof T.Mesh ? parked : null
      dismountElapsed = 0
      handedBack = false
      arms = passengerArms(figure)
      // 人在车里藏着、骨架是站姿（clearAvatarPose），这时量头高；车顶按要挂门的那辆车量。
      headTop = headTopAbove(figure)
      dismountCar.sink = undefined
      fitCarSink(dismountCar, dynamicBody() ?? staticCar, headTop)
      plan = null
      mountElapsed = Infinity
      door.close()
      figure.visible = active
      figure.rotation.x = figure.rotation.z = 0
    },
    reset(active = false) {
      plan = null
      mountElapsed = dismountElapsed = Infinity
      camArmOffset = 0
      staticCar = null
      door.close()
      figure.visible = active
      figure.rotation.x = figure.rotation.z = 0
      clearAvatarPose(figure)
    },
    /** fixedUpdate：上车计时。 */
    advanceMount(dt: number) {
      if (plan && mountElapsed < mountTotal()) mountElapsed = Math.min(mountTotal(), mountElapsed + Math.max(0, dt))
    },
    /** fixedUpdate：下车计时。 */
    advanceDismount(dt: number) {
      if (dismountElapsed < CAR_DISMOUNT_TOTAL)
        dismountElapsed = Math.min(CAR_DISMOUNT_TOTAL, dismountElapsed + Math.max(0, dt))
    },
    cameraArm(driving: boolean, dt: number, snap: boolean) {
      const target = driving ? ccfg.cameraArmOffset : 0
      if (snap && dt <= 0) camArmOffset = target
      else camArmOffset = T.MathUtils.damp(camArmOffset, target, driving ? 10 : 9, Math.min(0.12, Math.max(0, dt)))
      return camArmOffset
    },
    /** 车上每帧：carPos 是车底中心（可能就是 figure.position，先拷出来）。 */
    updateDriving(carPos: T.Vector3, heading: number, active: boolean) {
      carNow.x = carPos.x
      carNow.y = carPos.y
      carNow.z = carPos.z
      carNow.heading = heading
      if (plan && mountElapsed < mountTotal()) {
        const body = dynamicBody()
        const rig = door.use(body ? {mesh: body, unit: 1} : null, plan.side)
        fitCarSink(carNow, body, headTop)
        figure.visible = active
        if (!poseCarMount(figure, joints, arms, plan, mountElapsed, carNow, rig)) return
      }
      door.close()
      clearAvatarPose(figure)
      figure.visible = false
      figure.position.set(carNow.x, carNow.y, carNow.z)
      figure.rotation.set(0, heading, 0, 'YXZ')
    },
    /**
     * 下车后步行每帧。推门 + 出车阶段摆人物；到点那一帧返回 true，交还步行动画（只返回一次）；
     * 之后的关门段只把门合上。
     */
    applyDismount(currentFootPos: T.Vector3, targetYaw: number, _dt: number): boolean {
      if (!(dismountElapsed < Infinity)) return false
      const body = dynamicBody()
      const host = body ? {mesh: body, unit: 1} : staticCar ? {mesh: staticCar, unit: CAR_SCALE} : null
      const rig = door.use(host, dismountSideNow)
      fitCarSink(dismountCar, host?.mesh, headTop)
      footNow.copy(currentFootPos)
      let done = true
      if (handedBack) rig?.set(carDismountPhase(dismountElapsed).door)
      else
        done = poseCarDismount(
          figure,
          joints,
          arms,
          dismountSideNow,
          dismountElapsed,
          dismountCar,
          footNow,
          targetYaw,
          rig,
        )
      if (dismountElapsed >= CAR_DISMOUNT_TOTAL) {
        door.close()
        dismountElapsed = Infinity
        staticCar = null
      }
      if (done && !handedBack) {
        handedBack = true
        return true
      }
      return false
    },
  }
}
export type DriverPose = ReturnType<typeof createDriverPose>
