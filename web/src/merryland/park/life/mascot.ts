/**
 * 吉祥物「皮索（PIXEL）」巡游与全园合影彩蛋（L2）：
 * - 升级为高精分层骨架（mascot-rig.ts）：晴空蓝绒毛大头熊 + 波点背带裤 + 棒球帽 + 四套表情 + 眨眼耳动 + 粒子特效。
 * - 日常彩蛋：端点停驻时轮播挥手、转圈撒彩纸、原地蹦跳、害羞遮脸；看到玩家牵气球会星星眼抬头指着看。
 * - 互动 & 拍照大加强：走近 F 击掌 → 再 F 同框拍大片（0.92 m 亲密站位 + 3.25 m 人像焦距 + 地标构图）；
 *   在任一合影点进入合影且皮索在 18 m 内也会主动抢镜摆 5 套招牌 Pose，支持空格切 Pose 与拍票根彩蛋章。
 */
import * as THREE from 'three'
import { floorAt, isWater, walkable } from '../../collision.ts'
import type { GuestAgent, MldTier } from '../core/types.ts'
import type { PhotoFrame } from '../play/photo.ts'
import type { ToonSet } from '../style/toon.ts'
import type { XZ } from '../survey.ts'
import {
  MASCOT_PHOTO_POSES,
  MASCOT_PHOTO_POSE_LABEL,
  createMascotRig,
  type MascotAnimState,
  type MascotPhotoPose,
} from './mascot-rig.ts'

const SPEED = 1.0
const STRIDE_HZ = 0.64
const PAUSE_S = 6.2
const FACE_PLAYER_M = 24
const TURN_RATE = 4.2
const GREET_M = 3.2
const LEAVE_M = 5.4
const BALLOON_M = 5.2
const PHOTOBOMB_M = 18
const AUTO_POSE_S = 4.2
const PORTRAIT_OFFSET_M = 0.86
const PORTRAIT_BOOM_M = 3.65
const PORTRAIT_PITCH = 0.08

export const MASCOT_PHOTO_LINE: Readonly<Record<MascotPhotoPose, string>> = {
  peace: '皮索元气比耶 · 今天也是满分游园',
  heart: '皮索头顶比心 · 把快乐装进口袋',
  jump: '皮索腾空抓拍 · 快乐起飞的一瞬',
  cool: '皮索压帽耍酷 · 园区最靓仔同框',
  hug: '皮索贴贴招手 · 笑满天首席合影搭子',
}

export function mascotBurstForPose(pose: MascotPhotoPose): 'stars' | 'hearts' | 'confetti' {
  if (pose === 'heart') return 'hearts'
  if (pose === 'jump' || pose === 'cool') return 'stars'
  return 'confetti'
}

/** 彩蛋插件（extra.eggs）向人群层暴露的游走皮索 + 气球状态桥，按 agents 实例注册、dispose 注销。 */
export interface ExtraMascotBridge {
  readonly x: number
  readonly z: number
  readonly photoActive: boolean
  hasBalloon(): boolean
  cyclePose(): string | null
  snapPose(camX: number, camZ: number): { poseLabel: string; line: string } | null
}

const extraMascots = new WeakMap<readonly GuestAgent[], ExtraMascotBridge>()

export function registerExtraMascot(agents: readonly GuestAgent[], bridge: ExtraMascotBridge): void {
  extraMascots.set(agents, bridge)
}

export function unregisterExtraMascot(agents: readonly GuestAgent[]): void {
  extraMascots.delete(agents)
}

export function getExtraMascot(agents: readonly GuestAgent[]): ExtraMascotBridge | null {
  return extraMascots.get(agents) ?? null
}

export interface MascotStepContext {
  readonly photoActive: boolean
  readonly camX: number
  readonly camZ: number
  readonly hasBalloon: boolean
  readonly blocked: boolean
}

export interface MascotPlayerLike {
  readonly x: number
  readonly z: number
  readonly yaw: number
  readonly photoActive: boolean
  enterPhoto(frame: PhotoFrame): void
}

export interface MascotLandmark {
  readonly x: number
  readonly z: number
}

export interface MascotWalker {
  readonly root: THREE.Group
  readonly x: number
  readonly y: number
  readonly z: number
  readonly yaw: number
  readonly triangles: number
  readonly photoPose: MascotPhotoPose
  readonly photoActive: boolean
  /** t = 园区时钟（秒）；fx/fz = 玩家脚底。 */
  step(dt: number, t: number, fx: number, fz: number, night: number, ctx: MascotStepContext): void
  hud(px: number, pz: number, blocked: boolean): { prompt: string; act: string } | null
  interact(player: MascotPlayerLike, landmarks?: readonly MascotLandmark[]): boolean
  cyclePose(): string | null
  snapPose(camX: number, camZ: number): { poseLabel: string; line: string } | null
  takeToast(): string | null
  dispose(): { geometries: number; materials: number }
}

type PatrolMode = 'patrol' | 'pause' | 'greet' | 'five' | 'ready' | 'photo' | 'balloon' | 'bye'
const IDLE_EGGS: readonly MascotAnimState[] = ['greet', 'spin', 'hop', 'peek']

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))

function pickPortraitYaw(player: MascotPlayerLike, landmarks?: readonly MascotLandmark[]): number {
  let yaw = wrap(player.yaw)
  if (landmarks && landmarks.length > 0) {
    let best: MascotLandmark | null = null
    let bestD = 45
    for (const lm of landmarks) {
      const d = Math.hypot(lm.x - player.x, lm.z - player.z)
      if (d >= 4 && d < bestD) {
        bestD = d
        best = lm
      }
    }
    if (best) {
      const lx = best.x - player.x
      const lz = best.z - player.z
      const cand = Math.atan2(-lx, -lz)
      const camX = player.x + Math.sin(cand) * PORTRAIT_BOOM_M
      const camZ = player.z + Math.cos(cand) * PORTRAIT_BOOM_M
      if (!isWater(camX, camZ) && walkable(camX, camZ, 0.28)) yaw = cand
    }
  }
  return yaw
}

function pickPhotoSpot(player: MascotPlayerLike, yaw: number): { x: number; z: number; side: 1 | -1 } {
  for (const side of [1, -1] as const) {
    const x = player.x + Math.cos(yaw) * PORTRAIT_OFFSET_M * side
    const z = player.z - Math.sin(yaw) * PORTRAIT_OFFSET_M * side
    if (!isWater(x, z) && walkable(x, z, 0.34)) return { x, z, side }
  }
  return {
    x: player.x + Math.cos(yaw) * PORTRAIT_OFFSET_M,
    z: player.z - Math.sin(yaw) * PORTRAIT_OFFSET_M,
    side: 1,
  }
}

export function createMascot(
  toon: ToonSet,
  route: readonly XZ[],
  opts?: { tier?: MldTier; name?: string },
): MascotWalker {
  const rig = createMascotRig(toon, { tier: opts?.tier, name: opts?.name ?? 'mld-mascot' })
  const pts = route.length >= 2 ? route : [route[0] ?? [0, 0], route[0] ?? [0, 0]]
  const cum: number[] = [0]
  for (let i = 1; i < pts.length; i++) {
    cum.push(cum[i - 1]! + Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]))
  }
  const total = Math.max(1e-3, cum[cum.length - 1]!)

  const sample = (at: number, out: { x: number; z: number; dx: number; dz: number }) => {
    let k = 1
    while (k < cum.length - 1 && cum[k]! < at) k++
    const a = pts[k - 1]!
    const b = pts[k]!
    const L = Math.max(1e-6, cum[k]! - cum[k - 1]!)
    const f = Math.min(1, Math.max(0, (at - cum[k - 1]!) / L))
    out.x = a[0] + (b[0] - a[0]) * f
    out.z = a[1] + (b[1] - a[1]) * f
    out.dx = (b[0] - a[0]) / L
    out.dz = (b[1] - a[1]) / L
  }

  const tmp = { x: 0, z: 0, dx: 0, dz: 1 }
  sample(0, tmp)

  let s = 0
  let dir: 1 | -1 = -1
  let mode: PatrolMode = 'pause'
  let modeT = 0
  let pauseLeft = 2.4
  let idleEggIdx = 0
  let idleEggFxDone = false
  let greetCool = 0
  let balloonCool = 0
  let awayT = 0
  let photoMine = false
  let photobomb = false
  let photoPoseIdx = 0
  let poseClock = 0
  let phase = 0
  let amp = 0
  let x = tmp.x
  let z = tmp.z
  let y = floorAt(x, z)
  let yaw = Math.atan2(tmp.dx, tmp.dz)
  let lastClock = 0
  let toast: string | null = null

  const setMode = (next: PatrolMode) => {
    mode = next
    modeT = 0
    awayT = 0
    idleEggFxDone = false
  }

  const currentPose = (): MascotPhotoPose => MASCOT_PHOTO_POSES[photoPoseIdx % MASCOT_PHOTO_POSES.length]!

  rig.update(0, x, y, z, yaw, { mode: 'idle', modeT: 0, clock: 0, stride: 0, walkAmp: 0 })

  return {
    root: rig.root,
    triangles: rig.triangles,
    get x() {
      return x
    },
    get y() {
      return y
    },
    get z() {
      return z
    },
    get yaw() {
      return yaw
    },
    get photoPose() {
      return currentPose()
    },
    get photoActive() {
      return mode === 'photo'
    },
    hud(px, pz, blocked) {
      if (blocked || photoMine) return null
      if (Math.hypot(px - x, pz - z) > GREET_M + 0.6) return null
      if (mode === 'greet' || mode === 'balloon' || mode === 'pause' || mode === 'patrol') {
        return { prompt: '和皮索击掌互动', act: '击掌' }
      }
      if (mode === 'ready') {
        return { prompt: '和皮索同框拍大片', act: '合影' }
      }
      return null
    },
    interact(player, landmarks) {
      if (Math.hypot(player.x - x, player.z - z) > GREET_M + 0.8) return false
      if (mode === 'greet' || mode === 'balloon' || mode === 'pause' || mode === 'patrol') {
        setMode('five')
        rig.burstFx('confetti')
        rig.burstFx('stars')
        toast = '和皮索击了个掌！再按 F 同框拍大片'
        return true
      }
      if (mode === 'ready') {
        const camYaw = pickPortraitYaw(player, landmarks)
        const spot = pickPhotoSpot(player, camYaw)
        x = spot.x
        z = spot.z
        y = floorAt(x, z)
        yaw = wrap(camYaw - spot.side * 0.16)
        photoMine = true
        photobomb = false
        poseClock = 0
        setMode('photo')
        player.enterPhoto({
          yaw: camYaw,
          pitch: PORTRAIT_PITCH,
          boom: PORTRAIT_BOOM_M,
          center: camYaw,
          heading: camYaw,
          free: true,
        })
        rig.burstFx('stars')
        toast = '皮索已就位 · 空格换姿势 · P 拍票根 · F/走动退出'
        return true
      }
      return false
    },
    cyclePose() {
      photoPoseIdx = (photoPoseIdx + 1) % MASCOT_PHOTO_POSES.length
      poseClock = 0
      const p = currentPose()
      rig.burstFx(mascotBurstForPose(p))
      if (mode !== 'photo') setMode('photo')
      return `皮索换姿势 · ${MASCOT_PHOTO_POSE_LABEL[p]}`
    },
    snapPose(camX, camZ) {
      const p = currentPose()
      yaw = Math.atan2(camX - x, camZ - z)
      if (mode !== 'photo') {
        photobomb = true
        setMode('photo')
      }
      rig.burstFx(p === 'heart' ? 'hearts' : 'stars')
      if (p !== 'heart') rig.burstFx('confetti')
      for (let k = 0; k < 2; k++) {
        rig.update(0.06, x, y, z, yaw, {
          mode: 'photo',
          modeT: Math.max(modeT, 0.35) + k * 0.06,
          clock: lastClock + k * 0.06,
          stride: phase,
          walkAmp: 0,
          photoPose: p,
          lookYaw: 0,
          lookPitch: 0.04,
        })
      }
      return { poseLabel: MASCOT_PHOTO_POSE_LABEL[p], line: MASCOT_PHOTO_LINE[p] }
    },
    takeToast() {
      const sOut = toast
      toast = null
      return sOut
    },
    step(dt, t, fx, fz, night, ctx) {
      const d = Math.min(Math.max(dt, 0), 0.1)
      lastClock = t
      modeT += d
      greetCool = Math.max(0, greetCool - d)
      balloonCool = Math.max(0, balloonCool - d)
      rig.setNight(night)

      const dist = Math.hypot(fx - x, fz - z)
      const facePlayerYaw = dist > 0.25 ? Math.atan2(fx - x, fz - z) : yaw
      const faceCamYaw = Math.hypot(ctx.camX - x, ctx.camZ - z) > 0.25 ? Math.atan2(ctx.camX - x, ctx.camZ - z) : facePlayerYaw

      // 1) 相机合影模式联动（含亲密同框 + 18 m 内地标合影主动抢镜摆 Pose）
      if (ctx.photoActive && (photoMine || dist <= PHOTOBOMB_M)) {
        if (mode !== 'photo') {
          photobomb = !photoMine
          poseClock = 0
          setMode('photo')
          rig.burstFx('stars')
        }
        poseClock += d
        if (poseClock >= AUTO_POSE_S) {
          poseClock = 0
          photoPoseIdx = (photoPoseIdx + 1) % MASCOT_PHOTO_POSES.length
          rig.burstFx(mascotBurstForPose(currentPose()))
        }
      } else if (mode === 'photo') {
        const wasMine = photoMine
        photoMine = false
        photobomb = false
        if (wasMine) {
          greetCool = 14
          setMode('bye')
        } else {
          setMode('patrol')
        }
      }

      // 2) 非合影态的状态推进
      if (mode !== 'photo') {
        if (mode === 'five') {
          if (modeT >= 1.25) setMode('ready')
        } else if (mode === 'ready') {
          awayT = dist > LEAVE_M ? awayT + d : 0
          if (ctx.blocked || awayT > 1.6 || modeT > 26) {
            greetCool = 10
            setMode('bye')
          }
        } else if (mode === 'greet') {
          awayT = dist > LEAVE_M ? awayT + d : 0
          if (ctx.blocked || awayT > 1.5 || modeT > 22) {
            greetCool = 8
            setMode('bye')
          } else if (ctx.hasBalloon && dist <= BALLOON_M && balloonCool <= 0) {
            balloonCool = 26
            setMode('balloon')
            rig.burstFx('stars')
            toast = '皮索星星眼盯着你的气球！走近按 F 击掌合影'
          }
        } else if (mode === 'balloon') {
          if (ctx.blocked || !ctx.hasBalloon || dist > LEAVE_M + 1 || modeT >= 3.6) {
            setMode(dist <= GREET_M && !ctx.blocked ? 'greet' : 'patrol')
          }
        } else if (mode === 'bye') {
          if (modeT >= 1.8) {
            setMode('patrol')
          }
        } else {
          // patrol / pause 下检测气球彩蛋与玩家走近
          if (!ctx.blocked && ctx.hasBalloon && dist <= BALLOON_M && balloonCool <= 0) {
            balloonCool = 26
            setMode('balloon')
            rig.burstFx('stars')
            toast = '皮索星星眼盯着你的气球！走近按 F 击掌合影'
          } else if (!ctx.blocked && greetCool <= 0 && dist <= GREET_M) {
            setMode('greet')
          }
        }
      }

      // 3) 位置、朝向与骨架动画态映射
      let targetYaw = yaw
      let animMode: MascotAnimState = 'idle'
      let lookYaw = 0
      let lookPitch = 0

      if (mode === 'photo') {
        targetYaw = photoMine ? yaw : faceCamYaw
        animMode = 'photo'
        amp += (0 - amp) * Math.min(1, d * 8)
        lookYaw = wrap(faceCamYaw - yaw)
        lookPitch = 0.04
      } else if (mode === 'greet' || mode === 'five' || mode === 'ready' || mode === 'balloon' || mode === 'bye') {
        targetYaw = facePlayerYaw
        animMode = mode
        amp += (0 - amp) * Math.min(1, d * 8)
        lookYaw = wrap(facePlayerYaw - yaw)
        lookPitch = mode === 'balloon' ? 0.34 : 0.05
      } else if (mode === 'pause') {
        pauseLeft -= d
        amp += (0 - amp) * Math.min(1, d * 6)
        const egg = IDLE_EGGS[idleEggIdx % IDLE_EGGS.length]!
        animMode = egg
        if (dist < FACE_PLAYER_M && dist > 0.5) {
          targetYaw = facePlayerYaw
          lookYaw = wrap(facePlayerYaw - yaw)
        }
        if (!idleEggFxDone && modeT > 0.45) {
          idleEggFxDone = true
          if (egg === 'spin') rig.burstFx('confetti')
          else if (egg === 'hop') rig.burstFx('stars')
        }
        if (pauseLeft <= 0) {
          dir = dir > 0 ? -1 : 1
          idleEggIdx = (idleEggIdx + 1) % IDLE_EGGS.length
          setMode('patrol')
        }
      } else {
        // patrol：若因合影偏离折线，先平滑走回当前折线点，不瞬移
        sample(s, tmp)
        const offX = tmp.x - x
        const offZ = tmp.z - z
        const offD = Math.hypot(offX, offZ)
        if (offD > 0.18) {
          const stepM = Math.min(offD, SPEED * 1.15 * d)
          x += (offX / offD) * stepM
          z += (offZ / offD) * stepM
          targetYaw = Math.atan2(offX, offZ)
        } else {
          s += dir * SPEED * d
          if (s >= total || s <= 0) {
            s = Math.min(total, Math.max(0, s))
            pauseLeft = PAUSE_S
            setMode('pause')
          }
          sample(s, tmp)
          x = tmp.x
          z = tmp.z
          targetYaw = Math.atan2(dir * tmp.dx, dir * tmp.dz)
        }
        y = floorAt(x, z)
        amp += (1 - amp) * Math.min(1, d * 5)
        phase = (phase + d * Math.PI * 2 * STRIDE_HZ) % (Math.PI * 2)
        animMode = mode === 'patrol' ? 'walk' : 'idle'
        if (dist < 10 && dist > 0.4) lookYaw = wrap(facePlayerYaw - yaw)
      }

      yaw = wrap(yaw + wrap(targetYaw - yaw) * Math.min(1, d * TURN_RATE))
      rig.update(d, x, y, z, yaw, {
        mode: animMode,
        modeT,
        clock: t,
        stride: phase,
        walkAmp: amp,
        photoPose: currentPose(),
        lookYaw,
        lookPitch,
        viewM: Math.hypot(ctx.camX - x, ctx.camZ - z),
      })
    },
    dispose() {
      return rig.dispose()
    },
  }
}
