/**
 * IDOK-644 · 公交连续过渡（主城站台一侧）。
 *
 * 上车（board）：玩家（桂林 OL 同款角色）走上踏步进车厢、沿过道走到门侧靠窗座位坐下 → 关门 → 大巴起步驶出站台，
 *   站台上的机位透过车窗目送 → 车窗遮罩接上（加载园区）。走位与机位见 boarding.ts。
 *   角色没加载出来时退回 depart：人已在车里，车门关上、大巴驶出站台，街对面机位目送。
 * 返程（alight）：车窗遮罩揭开时人已在停稳的大巴车门里 → 开门 → 第一人称走下踏步落到站台 → 交还步行。
 * 只算姿态与机位（纯函数），runtime 每帧驱动站台大巴与主城相机；`instant` / 减少动态效果时整段跳过。
 */
import * as THREE from 'three'
import { ALIGHT_END, BOARD, alightDoor, alightEye, boardCamera, boardDoor, boardPose, boardRoll, camYawToward, type BoardPose } from './boarding.ts'
import type { BusModel } from './bus.ts'
import { MLD_STOP as S, yawFacing } from './contract.ts'
import type { MldBusPose } from './schedule.ts'

export type CityCutKind = 'depart' | 'board' | 'alight'

const smooth = (x: number) => {
  const t = Math.min(1, Math.max(0, x))
  return t * t * (3 - 2 * t)
}

/** 上车段：关门 0.9 s → 1.1 s 起步（匀加速），4.4 s 时遮罩开始盖。 */
export const DEPART = { doorS: 0.9, rollS: 1.1, accel: 3.2, veilAtS: 4.1 } as const
/** 返程落地后大巴再停一会儿再走（时刻表此刻没车时）：停 8 s → 关门 → 驶离淡出。 */
export const LINGER_S = 8

export function departBusPose(t: number, fadeOut = false): MldBusPose {
  const u = Math.max(0, t - DEPART.rollS)
  const s = 0.5 * DEPART.accel * u * u
  const alpha = fadeOut ? Math.min(1, Math.max(0, (S.leave - s) / S.fadeSpan)) : 1
  return {
    visible: alpha > 0.001,
    s,
    door: 1 - smooth(t / DEPART.doorS),
    alpha,
    speed: DEPART.accel * u,
    braking: t < DEPART.rollS,
  }
}

/** 上车过场：停靠位开着门 → 人上到踏步顶关门 → 坐稳后起步。 */
export function boardBusPose(t: number): MldBusPose {
  const r = boardRoll(t)
  return { visible: true, s: r.d, door: boardDoor(t), alpha: 1, speed: r.speed, braking: t > BOARD.doorAt && t < BOARD.rollAt }
}

/** 返程第一人称下车：停在站台、车门由关到开。 */
export function alightBusPose(t: number): MldBusPose {
  return { visible: true, s: 0, door: alightDoor(t), alpha: 1, speed: 0, braking: true }
}

/** 停站候客（门开）。 */
export const DOCKED_OPEN: MldBusPose = { visible: true, s: 0, door: 1, alpha: 1, speed: 0, braking: true }

const v = new THREE.Vector3()
const look = new THREE.Vector3()
const ghost: BoardPose = { x: 0, y: 0, z: 0, face: 0, speed: 0, sit: 0 }

/** 站台面在大巴局部系里的高度（大巴停靠时 bus.group.position.y = 车身相对站台地坪高度）。 */
export const platformG = (busY: number) => 0.12 - busY

/**
 * 上车机位：boarding 的停靠位局部（车身不动的那套坐标）→ 站台局部 → 世界。busY = 停靠时车身高度（站台局部）。
 * actor = 上车角色位姿（没有角色时按走位时间轴虚拟一个，机位照走）。
 */
export function cityBoardCamera(t: number, d: number, actor: BoardPose | null, busY: number, frame: THREE.Object3D, camera: THREE.Camera): void {
  const g = platformG(busY)
  boardCamera(t, d, actor ?? boardPose(t, g, ghost), g, v, look)
  v.set(S.dockX - v.z, v.y + busY, S.laneZ + v.x)
  look.set(S.dockX - look.z, look.y + busY, S.laneZ + look.x)
  frame.updateMatrixWorld()
  frame.localToWorld(v)
  frame.localToWorld(look)
  camera.position.copy(v)
  camera.lookAt(look)
  camera.updateMatrixWorld()
}

/** 返程下车：落地后沿站台朝车头方向、略偏离车身望出去（大巴局部方向）。 */
const ALIGHT_FACE = { x: 0.45, z: -1 }

/** 返程第一人称眼位：大巴停靠在站（bus.group 已摆好），大巴局部 → 世界。 */
export function cityAlightEye(t: number, bus: BusModel, calm: boolean, camera: THREE.Camera): void {
  const g = platformG(bus.group.position.y)
  alightEye(t, g, camYawToward(ALIGHT_FACE.x, ALIGHT_FACE.z), calm, v, look)
  bus.group.updateWorldMatrix(true, false)
  bus.group.localToWorld(v)
  bus.group.localToWorld(look)
  camera.position.copy(v)
  camera.lookAt(look)
  camera.updateMatrixWorld()
}

/**
 * 第一人称交还步行前：机位沿视线后退 1.5 m、抬 0.3 m（越肩），交接缓动从这里拉到跟拍位，
 * 不从眼位穿过刚现身的人物头部（主城步行人物现身即可见，没有园区那种近镜头藏身）。
 */
export function stepBackFromEye(camera: THREE.Camera): void {
  camera.getWorldDirection(v)
  camera.position.addScaledVector(v, -1.5)
  camera.position.y += 0.3
  camera.updateMatrixWorld()
}

/** 返程落点（世界）：下车终点，脚踩站台面；yaw 同眼位最后望的方向（宿主步行 yaw 口径）。 */
export function cityAlightLanding(bus: BusModel): { x: number; z: number; yaw: number } {
  const g = platformG(bus.group.position.y)
  bus.group.updateWorldMatrix(true, false)
  bus.group.localToWorld(v.set(ALIGHT_END.x, g, ALIGHT_END.z))
  bus.group.localToWorld(look.set(ALIGHT_END.x + ALIGHT_FACE.x, g, ALIGHT_END.z + ALIGHT_FACE.z))
  return { x: v.x, z: v.z, yaw: yawFacing(look.x - v.x, look.z - v.z) }
}

/**
 * 退回机位（角色没加载出来时的上车段，站台局部 → 世界）：街对面 3/4 前侧低机位，大巴 + 候车亭 + 专线招牌同框；
 * 起步后机位横移、升起，跟着车尾目送它沿街驶离。写进 camera 的 position / quaternion，不碰投影。
 */
export function cityCamera(t: number, s: number, frame: THREE.Object3D, laneY: (lx: number) => number, camera: THREE.Camera): void {
  const center = S.dockX + s
  const slide = smooth((t - 1.3) / 3.2)
  const rise = smooth((t - 1.6) / 2.6)
  v.set(6.5 + slide * 5, 1.3 + rise * 1.9, S.laneZ - 8.8)
  look.set(S.dockX + 0.5 + s * 0.85, laneY(Math.round(center)) + 1.6 - rise * 0.15, S.laneZ + 1)
  frame.updateMatrixWorld()
  frame.localToWorld(v)
  frame.localToWorld(look)
  camera.position.copy(v)
  camera.lookAt(look)
  camera.updateMatrixWorld()
}

/** 系统「减少动态效果」：换场直接走遮罩。 */
export function prefersCalm(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
}
