/**
 * 彩蛋 1 · 吉祥物偶遇（L1）：一只高精可互动的皮索在全园园路随机巡游；
 * 走近停下挥手，F 击掌（撒彩纸 + 星星），再 F 同框拍大片（5 套招牌 Pose 轮播、空格切换、P 拍票根彩蛋章）。
 *
 * - 造型升级：使用 life/mascot-rig.ts 高精卡通人偶骨架，含日常彩蛋（转圈/蹦跳/遮脸/气球星星眼）与粒子特效。
 * - 状态机继续复用 ./logic.ts（保持单测与 __mldEggs 探针 100% 兼容）。
 * - 声音（eggs/audio.ts）：击掌「啪」与彩纸迸出同帧；合影快门与切进合影镜头同帧。
 */
import * as THREE from 'three'
import { floorAt, isWater, walkable } from '../../../collision.ts'
import type { MldTier, PathQuery } from '../../core/types.ts'
import type { PhotoFrame } from '../../play/photo.ts'
import type { ToonSet } from '../../style/toon.ts'
import {
  MASCOT_PHOTO_POSES,
  MASCOT_PHOTO_POSE_LABEL,
  createMascotRig,
  type MascotAnimState,
  type MascotPhotoPose,
} from '../../life/mascot-rig.ts'
import { MASCOT_PHOTO_LINE, mascotBurstForPose } from '../../life/mascot.ts'
import {
  MASCOT_RULE,
  faceYaw,
  mascotBrain,
  mascotPrompt,
  pressMascot,
  rng,
  stepMascot,
  wrapAngle,
  type MascotBrain,
} from './logic.ts'
import type { EggSound } from './audio.ts'

/** 真实玩家对象（park/player.ts ParkPlayer）上本插件用到的部分；宿主类型只给了 GamePlayer，运行期按需探测。 */
export interface EggPlayer {
  readonly x: number
  readonly z: number
  readonly yaw?: number
  readonly heading?: number
  readonly photoActive?: boolean
  readonly camera?: THREE.PerspectiveCamera
  enterPhoto?(frame: PhotoFrame): void
  exitPhoto?(): void
}

const STRIDE_HZ = 0.64
const AUTO_POSE_S = 4.5
const PHOTOBOMB_M = 18
const BALLOON_M = 5.2
const PORTRAIT_OFFSET_M = 0.86
const PORTRAIT_BOOM_M = 3.65
const PORTRAIT_PITCH = 0.08
const IDLE_EGGS: readonly MascotAnimState[] = ['idle', 'spin', 'hop', 'peek']

export interface MascotEgg {
  readonly root: THREE.Group
  readonly brain: MascotBrain
  readonly pos: { x: number; z: number; ry: number }
  readonly triangles: number
  readonly photoPose: MascotPhotoPose
  hud(): { prompt: string; act: string } | null
  interact(): boolean
  /** 本插件发起的合影进行中（F 交给 PlaySession 退出）。 */
  readonly photo: boolean
  step(dt: number, show: number, night?: number): void
  cyclePose(): string | null
  snapPose(camX: number, camZ: number): { poseLabel: string; line: string } | null
  takeToast(): string | null
  /** 调试：瞬移到 (x, z) 附近的园路。 */
  warp(x: number, z: number): void
  reset(): void
  dispose(): { geometries: number; materials: number }
}

export function createMascotEgg(o: {
  toon: ToonSet
  tier: MldTier
  player: EggPlayer
  paths: PathQuery | null
  blocked: () => boolean
  hasBalloon?: () => boolean
  seed: number
  home: { x: number; z: number }
  sound?: EggSound
}): MascotEgg {
  const rig = createMascotRig(o.toon, { tier: o.tier, name: 'mld-mascot-egg' })
  const r = rng(o.seed)
  const brain = mascotBrain()
  const pos = { x: o.home.x, z: o.home.z, ry: 0 }
  let route: readonly (readonly [number, number])[] = []
  let leg = 0
  let wait = 0
  let waitEgg: MascotAnimState = 'idle'
  let waitEggT = 0
  let waitEggFx = false
  let eggCounter = 0
  let stride = 0
  let walkAmp = 0
  let walking = false
  let clock = 0
  let photoPoseIdx = 0
  let poseClock = 0
  let balloonT = 0
  let balloonCool = 0
  let toast: string | null = null
  let photoMine = false
  const P = o.player

  const currentPose = (): MascotPhotoPose => MASCOT_PHOTO_POSES[photoPoseIdx % MASCOT_PHOTO_POSES.length]!

  const snap = (x: number, z: number) => {
    const hit = o.paths?.nearest(x, z, 60)
    if (!hit || !o.paths) return { x, z }
    const p = o.paths.pointAt(hit.edge, hit.s)
    return { x: p.x, z: p.z }
  }

  function pickRoute(): void {
    route = []
    leg = 0
    const paths = o.paths
    if (!paths) return
    const nodes = paths.graph.nodes
    for (let tries = 0; tries < 12; tries++) {
      let tx: number
      let tz: number
      if (r() < 0.55) {
        const a = r() * Math.PI * 2
        const d = 25 + r() * 55
        const s = snap(P.x + Math.cos(a) * d, P.z + Math.sin(a) * d)
        tx = s.x
        tz = s.z
      } else {
        const n = nodes[Math.floor(r() * nodes.length)]!
        if (n.kind === 'pier' || n.kind === 'bus' || n.kind === 'entrance' || n.kind === 'gate') continue
        tx = n.x
        tz = n.z
      }
      const d = Math.hypot(tx - pos.x, tz - pos.z)
      if (d < 15 || d > 220) continue
      const rt = paths.route([pos.x, pos.z], [tx, tz], ['ferry', 'queue', 'stairs'])
      if (!rt || rt.points.length < 2) continue
      route = rt.points as readonly (readonly [number, number])[]
      return
    }
  }

  function walk(dt: number): void {
    walking = false
    if (wait > 0) {
      wait -= dt
      waitEggT += dt
      if (!waitEggFx && waitEggT > 0.35) {
        waitEggFx = true
        if (waitEgg === 'spin') rig.burstFx('confetti')
        else if (waitEgg === 'hop') rig.burstFx('stars')
      }
      return
    }
    if (leg >= route.length) {
      pickRoute()
      wait = route.length ? 1.8 + r() * 2.8 : 3.2
      eggCounter++
      waitEgg = IDLE_EGGS[eggCounter % IDLE_EGGS.length]!
      waitEggT = 0
      waitEggFx = false
      return
    }
    const [tx, tz] = route[leg]!
    const dx = tx - pos.x
    const dz = tz - pos.z
    const d = Math.hypot(dx, dz)
    const stepM = MASCOT_RULE.speed * dt
    if (d <= stepM) {
      pos.x = tx
      pos.z = tz
      leg++
      return
    }
    pos.x += (dx / d) * stepM
    pos.z += (dz / d) * stepM
    turnTo(faceYaw(dx, dz), dt, 6)
    walking = true
    stride = (stride + dt * STRIDE_HZ * Math.PI * 2) % (Math.PI * 2)
  }

  function turnTo(target: number, dt: number, rate: number): void {
    pos.ry = wrapAngle(pos.ry + wrapAngle(target - pos.ry) * Math.min(1, dt * rate))
  }

  /** 合影站位：玩家镜头右侧 0.92 m，微向内偏转 0.16 rad 亲密构图；那边是水 / 障碍就站左侧。 */
  function photoSpot(yaw: number): { x: number; z: number; side: 1 | -1 } {
    for (const side of [1, -1] as const) {
      const x = P.x + Math.cos(yaw) * PORTRAIT_OFFSET_M * side
      const z = P.z - Math.sin(yaw) * PORTRAIT_OFFSET_M * side
      if (!isWater(x, z) && walkable(x, z, 0.32)) return { x, z, side }
    }
    return { x: P.x + Math.cos(yaw) * PORTRAIT_OFFSET_M, z: P.z - Math.sin(yaw) * PORTRAIT_OFFSET_M, side: 1 }
  }

  // 出生点：家附近的园路。
  const s0 = snap(o.home.x, o.home.z)
  pos.x = s0.x
  pos.z = s0.z
  rig.update(0, pos.x, floorAt(pos.x, pos.z), pos.z, pos.ry, {
    mode: 'idle',
    modeT: 0,
    clock: 0,
    stride: 0,
    walkAmp: 0,
  })

  return {
    root: rig.root,
    brain,
    pos,
    triangles: rig.triangles,
    get photoPose() {
      return currentPose()
    },
    get photo() {
      return photoMine && !!P.photoActive
    },
    hud() {
      return mascotPrompt(brain)
    },
    interact() {
      const got = pressMascot(brain)
      if (got === 'five') {
        rig.burstFx('confetti')
        rig.burstFx('stars')
        o.sound?.clap(Math.hypot(P.x - pos.x, P.z - pos.z))
        toast = '和皮索击了个掌！再按 F 同框拍大片'
        return true
      }
      if (got === 'photo') {
        if (!P.enterPhoto) {
          brain.mode = 'bye'
          return true
        }
        const yaw = P.yaw ?? pos.ry
        const spot = photoSpot(yaw)
        pos.x = spot.x
        pos.z = spot.z
        pos.ry = wrapAngle(yaw - spot.side * 0.16)
        poseClock = 0
        P.enterPhoto({ yaw, pitch: PORTRAIT_PITCH, boom: PORTRAIT_BOOM_M, center: yaw, heading: yaw, free: true })
        o.sound?.shutter()
        rig.burstFx('stars')
        toast = '皮索已就位 · 空格换姿势 · P 拍票根 · F/走动退出'
        photoMine = true
        return true
      }
      return false
    },
    cyclePose() {
      photoPoseIdx = (photoPoseIdx + 1) % MASCOT_PHOTO_POSES.length
      poseClock = 0
      const p = currentPose()
      rig.burstFx(mascotBurstForPose(p))
      return `皮索换姿势 · ${MASCOT_PHOTO_POSE_LABEL[p]}`
    },
    snapPose(camX, camZ) {
      const p = currentPose()
      pos.ry = faceYaw(camX - pos.x, camZ - pos.z)
      rig.burstFx(p === 'heart' ? 'hearts' : 'stars')
      if (p !== 'heart') rig.burstFx('confetti')
      for (let k = 0; k < 2; k++) {
        rig.update(0.06, pos.x, floorAt(pos.x, pos.z), pos.z, pos.ry, {
          mode: 'photo',
          modeT: Math.max(brain.t, 0.35) + k * 0.06,
          clock: clock + k * 0.06,
          stride,
          walkAmp: 0,
          photoPose: p,
          lookYaw: 0,
          lookPitch: 0.04,
        })
      }
      return { poseLabel: MASCOT_PHOTO_POSE_LABEL[p], line: MASCOT_PHOTO_LINE[p] }
    },
    step(dt, show, night = 0) {
      const d = Math.min(Math.max(dt, 0), 0.1)
      clock += d
      balloonCool = Math.max(0, balloonCool - d)
      if (balloonT > 0) balloonT = Math.max(0, balloonT - d)
      rig.setNight(night)

      const dist = Math.hypot(P.x - pos.x, P.z - pos.z)
      const photo = photoMine && !!P.photoActive
      if (photoMine && !P.photoActive) photoMine = false
      const photobomb = !photo && !!P.photoActive && dist <= PHOTOBOMB_M
      stepMascot(brain, { dt: d, dist, blocked: o.blocked() && !photo, photo })

      if (photo || photobomb) {
        walking = false
        poseClock += d
        if (poseClock >= AUTO_POSE_S) {
          poseClock = 0
          photoPoseIdx = (photoPoseIdx + 1) % MASCOT_PHOTO_POSES.length
          rig.burstFx(mascotBurstForPose(currentPose()))
        }
        if (photobomb) {
          const camX = P.camera ? P.camera.position.x : P.x
          const camZ = P.camera ? P.camera.position.z : P.z
          turnTo(faceYaw(camX - pos.x, camZ - pos.z), d, 6)
        }
      } else if (brain.mode === 'roam') {
        if (o.hasBalloon?.() && !o.blocked() && dist <= BALLOON_M && balloonCool <= 0) {
          balloonT = 3.4
          balloonCool = 26
          rig.burstFx('stars')
          toast = '皮索星星眼盯着你的气球！走近按 F 击掌合影'
        }
        if (balloonT > 0) {
          walking = false
          turnTo(faceYaw(P.x - pos.x, P.z - pos.z), d, 5)
        } else {
          walk(d)
        }
      } else {
        walking = false
        if (brain.mode !== 'photo') turnTo(faceYaw(P.x - pos.x, P.z - pos.z), d, 5)
      }

      const visible = show > 0
      rig.root.visible = visible
      if (!visible) return

      walkAmp += ((walking ? 1 : 0) - walkAmp) * Math.min(1, d * 6)
      let animMode: MascotAnimState = 'idle'
      let animT = brain.t
      if (photo || photobomb) {
        animMode = 'photo'
        animT = poseClock
      } else if (balloonT > 0 && (brain.mode === 'roam' || brain.mode === 'greet')) {
        animMode = 'balloon'
        animT = 3.4 - balloonT
      } else if (brain.mode === 'roam') {
        animMode = walking ? 'walk' : waitEgg
        animT = walking ? clock : waitEggT
      } else {
        animMode = brain.mode
      }

      const lookYaw = dist < 14 && dist > 0.35 ? wrapAngle(faceYaw(P.x - pos.x, P.z - pos.z) - pos.ry) : 0
      const lookPitch = animMode === 'balloon' ? 0.34 : animMode === 'photo' ? 0.04 : 0.03
      rig.update(d, pos.x, floorAt(pos.x, pos.z), pos.z, pos.ry, {
        mode: animMode,
        modeT: animT,
        clock,
        stride,
        walkAmp,
        photoPose: currentPose(),
        lookYaw,
        lookPitch,
        viewM: P.camera ? Math.hypot(P.camera.position.x - pos.x, P.camera.position.z - pos.z) : dist,
      })
    },
    takeToast() {
      const s = toast
      toast = null
      return s
    },
    warp(x, z) {
      const s = snap(x, z)
      pos.x = s.x
      pos.z = s.z
      route = []
      leg = 0
      wait = 0
    },
    reset() {
      if (photoMine && P.photoActive) P.exitPhoto?.()
      photoMine = false
      brain.mode = 'roam'
      brain.t = 0
      brain.cool = 0
      balloonT = 0
      balloonCool = 0
      route = []
      leg = 0
      const s = snap(o.home.x, o.home.z)
      pos.x = s.x
      pos.z = s.z
    },
    dispose() {
      return rig.dispose()
    },
  }
}
