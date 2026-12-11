/**
 * IDOK-644 · 专线大巴上下车编排（主城站台、园区返程站共用）。
 *
 * 上车（第三人称过场）：玩家从车门外起步 → 走上三级踏步进车厢 → 沿过道走到门侧靠窗座位坐下 → 关门 → 起步驶离。
 *   机位先在车门侧前方看人走上踏步、进门，再切到车厢前部（司机位旁）回望过道：人走到座位、转身坐下面朝镜头，
 *   大巴起步时窗外街景往后退。车厢镜不受候车亭顶棚 / 灯箱、站台路人遮挡。
 * 下车（第一人称）：站在车门内 → 开门 → 走下踏步落地 → 缓转望向前方；调用方接着交还第三人称。
 *
 * 全部用大巴局部系（BUS：原点车身中心正下方地面，车头 −z，+x 车门侧）。姿态、机位是纯函数；
 * 角色驱动器只摆一个挂在大巴组下的外层并推片段（角色句柄归调用方，不在这里 dispose）。
 * 主城（transit.ts / runtime.ts）与园区（park/transit.ts）各自把局部系换到世界、摆大巴与相机。
 */
import * as THREE from 'three'
import { BUS, BUS_CABIN, type BusModel } from './bus.ts'
import type { GlolMove, GlolPlayerHandle } from './park/life/glol-people.ts'

const HW = BUS.width / 2
const DOOR_Z = (BUS.door.z0 + BUS.door.z1) / 2
/** 坐姿人物原点（脚底）在坐垫面以下多少、往座位前方挪多少（同主城公交的坐姿标定）。 */
const SEAT_DROP = 0.52
const SEAT_FORWARD = 0.26
/** 门侧靠窗第 2 排（座椅面朝车头 −z）：车厢镜里只隔一排椅背，头肩和脸都看得清。 */
const SEAT = { x: 0.98, z: -2.78 }
/** 眼高（同园区玩家 MLD_PLAYER.eye）。 */
const EYE = 1.62

const clamp01 = (x: number) => Math.min(1, Math.max(0, x))
const smooth = (x: number) => {
  const t = clamp01(x)
  return t * t * (3 - 2 * t)
}
const lerp = (a: number, b: number, w: number) => a + (b - a) * w
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))
/** 朝 (dx, dz) 看时的相机 yaw（相机 forward = (−sin, −cos)）。 */
export const camYawToward = (dx: number, dz: number) => Math.atan2(-dx, -dz)

/**
 * 脚底高度（大巴局部）：车门井一带由外到内是站台面 g → 三级踏步 → 地板，每级边沿 0.14 m 内平滑抬脚；
 * 车门井以外，车身里是地板、车身外是 g。
 */
export function footY(x: number, z: number, g: number): number {
  const inWell = z > BUS.door.z0 - 0.05 && z < BUS.door.z1 + 0.05
  if (!inWell) return x < HW - 0.06 ? BUS_CABIN.floor : g
  const tops = [g, ...BUS_CABIN.steps, BUS_CABIN.floor]
  const edge = BUS_CABIN.stepEdge
  let y = g
  for (let i = 0; i < edge.length; i++) y += (tops[i + 1] - tops[i]) * smooth((edge[i] + 0.07 - x) / 0.14)
  return y
}

// ── 上车 ─────────────────────────────────────────────────────────────────

/** 走位折线（x, z, 本段步速 m/s）：门外起步 → 车门口 → 踏步顶 → 拐进过道 → 第 3 排前 → 侧身进座位。 */
const NODES: readonly (readonly [number, number, number])[] = [
  [3.3, -4.0, 1.6],
  [1.75, DOOR_Z, 1.25],
  [0.35, DOOR_Z, 1.1],
  [0.06, -4.45, 1.45],
  [0.06, SEAT.z - 0.39, 0.85],
  [SEAT.x, SEAT.z - 0.34, 0],
]
interface Seg {
  ax: number
  az: number
  bx: number
  bz: number
  t0: number
  dur: number
  speed: number
}
const SEGS: Seg[] = []
let walkEnd = 0
for (let i = 0; i + 1 < NODES.length; i++) {
  const [ax, az, speed] = NODES[i]
  const [bx, bz] = NODES[i + 1]
  const dur = Math.hypot(bx - ax, bz - az) / speed
  SEGS.push({ ax, az, bx, bz, t0: walkEnd, dur, speed })
  walkEnd += dur
}

/**
 * 上车时间轴（秒）：walkEnd ≈ 5.5 走到座位 → 0.65 s 坐下；人上到踏步顶就关门（0.8 s）；
 * 坐稳后 0.2 s 起步，再 2.2 s 调用方盖遮罩。cut = 机位从车门侧切到车窗外。
 */
export const BOARD = {
  walkEnd,
  sitS: 0.65,
  cut: SEGS[3].t0 + 0.15,
  doorAt: SEGS[2].t0 + 0.2,
  doorS: 0.8,
  rollAt: walkEnd + 0.85,
  accel: 2.6,
  veilAt: walkEnd + 0.85 + 2.2,
} as const

/** 起步后车身沿车头方向走了多远（m）与车速。 */
export function boardRoll(t: number): { d: number; speed: number } {
  const u = Math.max(0, t - BOARD.rollAt)
  return { d: 0.5 * BOARD.accel * u * u, speed: BOARD.accel * u }
}

/** 车门开合（1 全开）。 */
export const boardDoor = (t: number) => 1 - smooth((t - BOARD.doorAt) / BOARD.doorS)

export interface BoardPose {
  x: number
  y: number
  z: number
  /** 身体朝向（外层 rotation.y：0 = 面朝 +z）。 */
  face: number
  /** 步速（驱动走路片段）。 */
  speed: number
  /** 0 → 1：从站着到坐稳。 */
  sit: number
}

function along(t: number, g: number, out: { x: number; y: number; z: number }): void {
  const tt = Math.min(Math.max(0, t), walkEnd)
  let s = SEGS[SEGS.length - 1]
  for (const seg of SEGS) {
    if (tt < seg.t0 + seg.dur) {
      s = seg
      break
    }
  }
  const f = s.dur > 0 ? clamp01((tt - s.t0) / s.dur) : 1
  out.x = lerp(s.ax, s.bx, f)
  out.z = lerp(s.az, s.bz, f)
  out.y = footY(out.x, out.z, g)
}

const pa = { x: 0, y: 0, z: 0 }
const pb = { x: 0, y: 0, z: 0 }

/** 上车第 t 秒的角色位姿（大巴局部，随车走）。g = 车门外站立面的局部高度。 */
export function boardPose(t: number, g: number, out: BoardPose): BoardPose {
  if (t >= walkEnd) {
    // 坐下：转身面朝车头，原点落到坐垫前沿下方（坐姿片段把骨盆放到坐垫上）。
    const k = smooth((t - walkEnd) / BOARD.sitS)
    const last = NODES[NODES.length - 1]
    out.x = lerp(last[0], SEAT.x, k)
    out.y = lerp(BUS_CABIN.floor, BUS_CABIN.seatTop - SEAT_DROP, k)
    out.z = lerp(last[1], SEAT.z - SEAT_FORWARD, k)
    out.face = lerp(Math.PI / 2, Math.PI, k)
    out.speed = 0
    out.sit = k
    return out
  }
  along(t, g, out)
  // 朝向看前方一小段路：拐弯提前转身，不在折点上原地拧。
  along(t - 0.05, g, pa)
  along(t + 0.28, g, pb)
  out.face = Math.atan2(pb.x - pa.x, pb.z - pa.z)
  let seg = SEGS[SEGS.length - 1]
  for (const s of SEGS) {
    if (t < s.t0 + s.dur) {
      seg = s
      break
    }
  }
  out.speed = seg.speed
  out.sit = 0
  return out
}

/**
 * 上车机位（大巴停靠位局部系，不随车走；d = 起步后车身前移量）：写 pos / look。
 * - 车门镜：站台上车门侧前方低机位，人从右后方走来、走上踏步进门，画面重心压在车门上。
 * - 车厢镜：司机位右侧、仪表台后，随车走；回望过道跟着人走到座位、坐下，镜头极慢前推。
 * tight（0..1）：车门镜往车身收拢 1.1 m —— 园区广场人流多，机位与车门之间留给路人横穿的空当小一圈（主城站台给 0）。
 */
export function boardCamera(t: number, d: number, actor: BoardPose, g: number, pos: THREE.Vector3, look: THREE.Vector3, tight = 0): void {
  if (t < BOARD.cut) {
    const w = smooth(t / BOARD.cut)
    pos.set(lerp(4.7, 4.15, w) - 1.1 * tight, g + lerp(1.5, 1.42, w), lerp(-8.6, -7.85, w) + 0.35 * tight)
    look.set(lerp(actor.x, 1.3, 0.45), lerp(actor.y + 1.2, g + 1.45, 0.45), lerp(actor.z, DOOR_Z, 0.45))
    return
  }
  const push = smooth((t - BOARD.cut) / 4.5)
  pos.set(-0.3, BUS_CABIN.floor + 1.5, lerp(-5.22, -4.98, push) - d)
  look.set(lerp(actor.x, 0.5, 0.25), actor.y + lerp(1.3, 1.08, actor.sit), actor.z - d)
}

/** 上车角色：外层挂在大巴组下随车走，角色句柄放进去；每帧按时间轴摆位、推片段。 */
export interface BoardActor {
  readonly pose: BoardPose
  update(t: number, dt: number, g: number): void
  /** 从大巴上取下（句柄归调用方，不 dispose）。 */
  detach(): void
}

/** start：玩家实际起步点（大巴局部）；与折线起点的偏差在第一段路里渐渐收掉，不瞬移。 */
export function mountBoardActor(handle: GlolPlayerHandle, bus: BusModel, start?: { x: number; z: number }): BoardActor {
  const rig = new THREE.Group()
  rig.name = 'mld-board-actor'
  rig.add(handle.root)
  bus.group.add(rig)
  const pose: BoardPose = { x: 0, y: 0, z: 0, face: 0, speed: 0, sit: 0 }
  const move: GlolMove = { facing: 0, input: 1, turn: 0 }
  const ox = start ? start.x - NODES[0][0] : 0
  const oz = start ? start.z - NODES[0][1] : 0
  return {
    pose,
    update(t, dt, g) {
      boardPose(t, g, pose)
      const k = 1 - smooth(t / SEGS[0].dur)
      if (k > 0) {
        pose.x += ox * k
        pose.z += oz * k
      }
      rig.position.set(pose.x, pose.y, pose.z)
      rig.rotation.set(0, pose.face, 0)
      if (t >= walkEnd) handle.sit(dt)
      else {
        move.facing = pose.face
        handle.step(dt, pose.speed, false, move)
      }
    },
    detach() {
      rig.remove(handle.root)
      rig.removeFromParent()
    },
  }
}

// ── 下车（第一人称） ──────────────────────────────────────────────────────

/**
 * 下车时间轴（秒）：站在过道口看车门打开 0.7 s → 0.5 s 起走下踏步、落地再走两步（outEnd）→ 缓转望向前方 → handAt 调用方交还第三人称。
 */
export const ALIGHT = { doorS: 0.7, stepAt: 0.5, outEnd: 2.45, handAt: 3.5, handS: 1.2 } as const
/** 下车落地点（大巴局部）：车门外 1.2 m。 */
export const ALIGHT_END = { x: 2.5, z: DOOR_Z + 0.05 } as const

export const alightDoor = (t: number) => smooth(t / ALIGHT.doorS)

/**
 * 第一人称眼位（大巴局部）：写 eye、look（眼前 1 m 的注视点）。endYaw = 落地后转向的相机 yaw（大巴局部）。
 * calm（减少动态效果）：不晃头，直接面朝 endYaw。
 */
export function alightEye(t: number, g: number, endYaw: number, calm: boolean, eye: THREE.Vector3, look: THREE.Vector3): void {
  const w = smooth((t - ALIGHT.stepAt) / (ALIGHT.outEnd - ALIGHT.stepAt))
  const x = lerp(0.12, ALIGHT_END.x, w)
  const z = ALIGHT_END.z
  const walking = !calm && t > ALIGHT.stepAt && t < ALIGHT.outEnd
  const bob = walking ? Math.sin((t - ALIGHT.stepAt) * 10.5) * 0.02 * Math.sin(w * Math.PI) : 0
  eye.set(x, footY(x, z, g) + EYE + bob, z)
  const out = camYawToward(1, 0)
  const pan = calm ? 1 : smooth((t - ALIGHT.outEnd + 0.35) / (ALIGHT.handAt - ALIGHT.outEnd + 0.35))
  const yaw = out + wrap(endYaw - out) * pan
  // 下踏步时低头看脚下，落地后抬眼平视。
  const pitch = calm ? -0.04 : lerp(-0.3, -0.04, smooth((x - 0.9) / 1.2))
  const c = Math.cos(pitch)
  look.set(eye.x - Math.sin(yaw) * c, eye.y + Math.sin(pitch), eye.z - Math.cos(yaw) * c)
}
