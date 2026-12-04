/**
 * IDOK-644 · 公交连续过渡（主城站台一侧）。
 *
 * 上车：车门关上 → 大巴起步驶出站台、从机位旁开过、驶向街口；机位升起目送 → 车窗遮罩接上（加载园区）。
 * 返程：车窗遮罩揭开 → 大巴从街口驶入、刹停、开门 → 玩家在车门外落地、交还步行。
 * 只算姿态与机位（纯函数），runtime 每帧驱动站台大巴与主城相机；`instant` / 减少动态效果时整段跳过。
 */
import * as THREE from 'three'
import { MLD_STOP as S } from './contract.ts'
import { dockedDoorLocal } from './station.ts'
import type { MldBusPose } from './schedule.ts'

export type CityCutKind = 'depart' | 'arrive'

const smooth = (x: number) => {
  const t = Math.min(1, Math.max(0, x))
  return t * t * (3 - 2 * t)
}
const easeOutCubic = (x: number) => 1 - (1 - Math.min(1, Math.max(0, x))) ** 3

/** 上车段：关门 0.9 s → 1.1 s 起步（匀加速），4.4 s 时遮罩开始盖。 */
export const DEPART = { doorS: 0.9, rollS: 1.1, accel: 3.2, veilAtS: 4.1 } as const
/** 返程段：3.0 s 从 34 m 外刹停，3.25 s 起开门，4.3 s 交还步行。 */
export const ARRIVE = { rollS: 3.0, from: 34, doorAtS: 3.25, doorS: 0.8, doneS: 4.3 } as const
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

export function arriveBusPose(t: number): MldBusPose {
  const u = Math.min(1, Math.max(0, t / ARRIVE.rollS))
  const s = -ARRIVE.from * (1 - easeOutCubic(u))
  return {
    visible: true,
    s,
    door: smooth((t - ARRIVE.doorAtS) / ARRIVE.doorS),
    alpha: 1,
    speed: (ARRIVE.from * 3 * (1 - u) ** 2) / ARRIVE.rollS,
    braking: u > 0.3,
  }
}

/** 停站候客（门开）。 */
export const DOCKED_OPEN: MldBusPose = { visible: true, s: 0, door: 1, alpha: 1, speed: 0, braking: true }

const v = new THREE.Vector3()
const look = new THREE.Vector3()
const lerp = (a: number, b: number, w: number) => a + (b - a) * w

/** 大巴车头（站台局部 x）。车身长 12 m，车头朝 +x。 */
const busFront = (s: number) => S.dockX + s + 6

/**
 * 主城机位（站台局部 → 世界）：写进 camera 的 position / quaternion，不碰投影。
 * - depart：街对面 3/4 前侧机位，大巴 + 候车亭 + 专线招牌同框；起步后机位横移、升起，跟着车尾目送它沿街驶离。
 * - arrive：站台西端迎着街口，看大巴驶入、从身旁滑过刹停；开门时机位沿车身推向车门，随后交还步行跟拍。
 *   （车门在站台一侧，所以返程机位留在站台侧；上车段看车身与站牌，门已在车里关上。）
 */
export function cityCamera(kind: CityCutKind, t: number, s: number, frame: THREE.Object3D, laneY: (lx: number) => number, camera: THREE.Camera): void {
  const center = S.dockX + s
  if (kind === 'depart') {
    const slide = smooth((t - 1.3) / 3.2)
    const rise = smooth((t - 1.6) / 2.6)
    // 低机位仰拍：车身显得高大，地平线压低、多留天空与站牌；起步后升高目送。
    v.set(6.5 + slide * 5, 1.3 + rise * 1.9, S.laneZ - 8.8)
    look.set(S.dockX + 0.5 + s * 0.85, laneY(Math.round(center)) + 1.6 - rise * 0.15, S.laneZ + 1)
  } else {
    const door = dockedDoorLocal()
    const push = smooth((t - ARRIVE.doorAtS + 0.4) / (ARRIVE.doneS - ARRIVE.doorAtS + 0.4))
    // 机位贴车道一侧（z ≤ −0.45）：站台桂花树池在 (−6.2, 1.3)、树冠 1.6–2.9 m 高，原机位从冠里穿过。
    v.set(lerp(-8.5, -4.6, push), lerp(2.0, 1.8, push), lerp(-0.75, -0.45, push))
    const front = busFront(s)
    look.set(lerp(front - 1, door.x + 0.6, push), lerp(laneY(Math.round(front)) + 1.5, 1.35, push), lerp(S.laneZ + 0.2, door.z - 0.5, push))
  }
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
