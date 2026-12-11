/**
 * IDOK-644 · 公交连续过渡（园区一侧）。
 *
 * 入园（第一人称下车）：车窗遮罩揭开时人已在停稳的专线大巴车门里 → 开门 → 走下三级踏步落地 → 缓转望向正门 →
 *       机位拉回第三人称跟拍，接 R1b-5 开场镜头。
 * 离园（第三人称上车过场）：玩家走到车门外 → 走上踏步进车厢 → 沿过道走到门侧靠窗座位坐下 → 关门 → 大巴起步驶离，
 *       车窗外机位目送靠窗坐着的人 → runtime 接车窗遮罩回桂林。走位、机位、眼位见 ../boarding.ts。
 *
 * 大巴就是落客区常驻的那辆（lands/gate returnStop），入园演完停在原位、门常开。只摆大巴、相机与借来的玩家角色；
 * 不改玩家碰撞，不改关卡数据；过场只是本地画面（联机里别人看到的仍是站在原地的你）。
 */
import * as THREE from 'three'
import type { BusModel } from '../bus.ts'
import { BUS } from '../bus.ts'
import {
  ALIGHT,
  ALIGHT_END,
  BOARD,
  alightDoor,
  alightEye,
  boardCamera,
  boardDoor,
  boardPose,
  boardRoll,
  camYawToward,
  mountBoardActor,
  type BoardActor,
  type BoardPose,
} from '../boarding.ts'
import { MLD_PARK, MLD_PARK_Y } from '../contract.ts'
import type { ParkPlayer } from './player.ts'

const smooth = (x: number) => {
  const t = Math.min(1, Math.max(0, x))
  return t * t * (3 - 2 * t)
}

/** 离园：玩家先自己走到车门外起步点（最多 2.4 s），再切进上车过场。 */
const APPROACH_MAX_S = 2.4
/** 上车起步点（大巴局部，= boarding 折线起点）。 */
const BOARD_FROM = { x: 3.3, z: -4.0 }

export interface ParkTransitOptions {
  bus: BusModel
  player: ParkPlayer
  camera: THREE.PerspectiveCamera
  /** 当前夜色 0–1（车灯）。 */
  night(): number
  /** 大巴在动：阴影要跟着刷新。 */
  onMove(): void
  /** 交还镜头那一刻：玩家转向正门、跟拍吊臂就位（不横摇，免得吊臂扫过车身）。 */
  intro(): void
}

export interface ParkTransit {
  /** 正在演（入园 / 离园）：期间不弹返程提示、不响应上车键。 */
  readonly active: boolean
  /** 放在 player.update 之后：推进大巴、玩家、机位。 */
  step(dt: number): void
  /** 入园：揭幕前调用，画面定在车门里；`start` resolve（遮罩开始淡出）才开门。演完 resolve。 */
  arrive(start?: Promise<unknown>): Promise<void>
  /** 离园：玩家上车坐下、大巴驶离；可以盖遮罩时 resolve（大巴继续开，直到园区被释放）。 */
  depart(): Promise<void>
  /** 拉回第三人称途中可跳完（下车第一人称段锁定，不跳）。 */
  skip(): void
}

type Phase = {
  kind: 'in' | 'out'
  t: number
  done: (() => void) | null
  held: boolean
  /** 离园：上车过场开始时刻（< 0 = 还在走向车门）。 */
  boardAt: number
  actor: BoardActor | null
}

export function createParkTransit(o: ParkTransitOptions): ParkTransit {
  const { bus, player, camera } = o
  const rest = { x: bus.group.position.x, y: bus.group.position.y, z: bus.group.position.z, yaw: bus.group.rotation.y }
  /** 机位是世界坐标：大巴挂在园区根节点下（根节点抬到 MLD_PARK_Y），局部 y 要加回去。 */
  const baseY = MLD_PARK_Y + rest.y
  const fwd = { x: -Math.sin(rest.yaw), z: -Math.cos(rest.yaw) }
  /** 车门一侧（大巴局部 +x）。 */
  const side = { x: Math.cos(rest.yaw), z: -Math.sin(rest.yaw) }
  /** 朝 (dx, dz) 走时的相机 yaw（玩家相机系 forward = (−sin, −cos)）。 */
  const yawToward = (dx: number, dz: number) => Math.atan2(-dx, -dz)

  let phase: Phase | null = null
  const calm = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
  let wheel = 0
  const camA = new THREE.Vector3()
  const quatA = new THREE.Quaternion()
  let handFrom = false
  const v = new THREE.Vector3()
  const look = new THREE.Vector3()
  const lv = new THREE.Vector3()
  const ll = new THREE.Vector3()
  const m = new THREE.Matrix4()
  const up = new THREE.Vector3(0, 1, 0)
  const q = new THREE.Quaternion()
  const ghost: BoardPose = { x: 0, y: 0, z: 0, face: 0, speed: 0, sit: 0 }

  /** 大巴局部（停靠位，d = 车身沿车头方向前移量）→ 世界。 */
  function toWorld(out: THREE.Vector3, d: number, x: number, y: number, z: number): THREE.Vector3 {
    const a = d - z
    return out.set(rest.x + fwd.x * a + side.x * x, baseY + y, rest.z + fwd.z * a + side.z * x)
  }
  function toLocal(wx: number, wz: number): { x: number; z: number } {
    const dx = wx - rest.x
    const dz = wz - rest.z
    return { x: dx * side.x + dz * side.z, z: -(dx * fwd.x + dz * fwd.z) }
  }
  const landing = toWorld(new THREE.Vector3(), 0, ALIGHT_END.x, 0, ALIGHT_END.z)
  const boardFrom = toWorld(new THREE.Vector3(), 0, BOARD_FROM.x, 0, BOARD_FROM.z)
  /** 落地后望向正门（大巴局部的相机 yaw）。 */
  const gateLocal = toLocal(MLD_PARK.gate.x, MLD_PARK.gate.z)
  const gateYawLocal = camYawToward(gateLocal.x - ALIGHT_END.x, gateLocal.z - ALIGHT_END.z)

  /** 大巴沿车身轴偏移 d（正 = 车头方向）。 */
  function placeBus(d: number, speed: number, dt: number, door01: number, braking: boolean): void {
    bus.group.position.set(rest.x + fwd.x * d, rest.y, rest.z + fwd.z * d)
    wheel += (speed * dt) / BUS.wheelR
    bus.setWheelSpin(wheel)
    bus.setDoor(door01)
    bus.setLights(o.night(), braking)
    bus.setFade(1)
    if (speed > 0.01) o.onMove()
  }

  function aim(): void {
    m.lookAt(v, look, up)
    q.setFromRotationMatrix(m)
    camera.position.copy(v)
    camera.quaternion.copy(q)
    camera.updateMatrixWorld()
  }

  function finishIn(): void {
    const p = phase
    phase = null
    handFrom = false
    player.stick(0, 0)
    player.concealed = false
    placeBus(0, 0, 0, 1, false)
    o.onMove()
    p?.done?.()
  }

  /** 第一人称眼位（下车后 t 秒）写进 v / look（世界）。 */
  function eye(t: number): void {
    alightEye(t, 0, gateYawLocal, calm, lv, ll)
    toWorld(v, 0, lv.x, lv.y, lv.z)
    toWorld(look, 0, ll.x, ll.y, ll.z)
  }

  function stepIn(p: Phase): void {
    const t = p.t
    bus.setDoor(alightDoor(t))
    if (t < ALIGHT.handAt) {
      eye(t)
      aim()
      return
    }
    // 交还：从落地眼位沿视线反方向拉回玩家自己的跟拍机位（player.update / intro 刚写进 camera）。
    if (!handFrom) {
      handFrom = true
      o.intro()
      eye(ALIGHT.handAt)
      aim()
      camA.copy(camera.position)
      quatA.copy(camera.quaternion)
      return
    }
    const w = smooth((t - ALIGHT.handAt) / ALIGHT.handS)
    camera.position.lerpVectors(camA, camera.position, w)
    camera.quaternion.slerpQuaternions(quatA, camera.quaternion, w)
    camera.updateMatrixWorld()
    // 镜头离开头部才现身，免得拉出途中看到脸的内侧。
    player.concealed = Math.hypot(camera.position.x - player.x, camera.position.z - player.z) < 0.9
    if (w >= 1) finishIn()
  }

  function beginBoarding(p: Phase): void {
    player.stick(0, 0)
    player.concealed = true
    const figure = player.lendFigure()
    if (figure) p.actor = mountBoardActor(figure, bus, toLocal(player.x, player.z))
    p.boardAt = p.t
  }

  function stepOut(p: Phase, dt: number): void {
    if (p.boardAt < 0) {
      // 走到车门外起步点：自动朝它慢走，走到（或超时）即切进上车过场。
      const dx = boardFrom.x - player.x
      const dz = boardFrom.z - player.z
      const dist = Math.hypot(dx, dz)
      if (dist > 0.45 && p.t < APPROACH_MAX_S) {
        const want = yawToward(dx, dz)
        const turn = Math.atan2(Math.sin(want - player.yaw), Math.cos(want - player.yaw))
        player.yaw += turn * Math.min(1, dt * 7)
        player.stick(0, Math.abs(turn) > 1.2 ? 0 : Math.min(0.6, 0.25 + dist * 0.12))
        bus.setDoor(1)
        return
      }
      beginBoarding(p)
    }
    const t = p.t - p.boardAt
    const roll = boardRoll(t)
    placeBus(roll.d, roll.speed, dt, boardDoor(t), t > BOARD.doorAt && t < BOARD.rollAt)
    const pose = p.actor ? p.actor.pose : boardPose(t, 0, ghost)
    p.actor?.update(t, dt, 0)
    boardCamera(t, roll.d, pose, 0, lv, ll, 1)
    toWorld(v, 0, lv.x, lv.y, lv.z)
    toWorld(look, 0, ll.x, ll.y, ll.z)
    aim()
    if (p.done && t >= BOARD.veilAt) {
      const done = p.done
      p.done = null
      done()
    }
  }

  return {
    get active() {
      return phase !== null
    },
    step(dt) {
      const p = phase
      if (!p) return
      // 遮罩还盖着：时间不走，每帧只重写机位（player.update 会覆盖相机）。
      const h = p.held ? 0 : Math.min(0.05, Math.max(0, dt))
      p.t += h
      if (p.kind === 'in') stepIn(p)
      else stepOut(p, h)
    },
    arrive(start) {
      return new Promise<void>(resolve => {
        phase?.done?.()
        player.skipIntro()
        player.place(landing.x, landing.z, yawToward(MLD_PARK.gate.x - landing.x, MLD_PARK.gate.z - landing.z), player.pitch)
        player.concealed = true
        player.stick(0, 0)
        handFrom = false
        placeBus(0, 0, 0, 0, false)
        o.onMove()
        const p: Phase = { kind: 'in', t: 0, done: resolve, held: !!start, boardAt: -1, actor: null }
        phase = p
        stepIn(p)
        void start?.then(() => {
          p.held = false
        })
      })
    },
    depart() {
      return new Promise<void>(resolve => {
        if (phase?.kind === 'in') finishIn()
        player.skipIntro()
        phase = { kind: 'out', t: 0, done: resolve, held: false, boardAt: -1, actor: null }
      })
    },
    skip() {
      const p = phase
      if (p?.kind !== 'in' || p.t < ALIGHT.handAt) return
      finishIn()
      player.skipIntro()
    },
  }
}
