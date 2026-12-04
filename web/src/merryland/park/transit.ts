/**
 * IDOK-644 · 公交连续过渡（园区一侧）。
 *
 * 入园：车窗遮罩揭开时，同一辆专线大巴正驶入落客区 → 刹停开门 → 玩家（桂林 OL 同款角色）从车门走下来 →
 *       机位交还第三人称跟拍，接 R1b-5 开场镜头（先望天际线再转向正门）。
 * 离园：玩家走到车门上车 → 关门 → 大巴起步驶离落客区，机位目送 → runtime 接车窗遮罩回桂林。
 *
 * 大巴就是落客区常驻的那辆（lands/gate returnStop），演完停回原位、门常开。任何走动输入即跳过入园段。
 * 只摆大巴与相机、驱动玩家的「摇杆」；不改玩家碰撞，不改关卡数据。
 */
import * as THREE from 'three'
import type { BusModel } from '../bus.ts'
import { BUS } from '../bus.ts'
import { MLD_PARK, MLD_PARK_Y, MLD_PLAYER, returnDoorPoint } from '../contract.ts'
import type { ParkPlayer } from './player.ts'

const smooth = (x: number) => {
  const t = Math.min(1, Math.max(0, x))
  return t * t * (3 - 2 * t)
}
const easeOutCubic = (x: number) => 1 - (1 - Math.min(1, Math.max(0, x))) ** 3
const lerp = (a: number, b: number, w: number) => a + (b - a) * w
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))

/**
 * 入园段（秒）：驶入 3.4 → 开门 → 4.2 下车，下车起锁第一视角 3 s（前 1.3 s 走出车门、后段缓转望向正门；
 * 期间按键不跳过）→ 7.2 起 1.2 s 拉回第三人称跟拍。老板定：给后面项目的第一视角乘坐先「预热」。
 */
const IN = { from: 42, driveS: 3.4, doorS: 0.85, stepAtS: 4.2, stepS: 1.3, fpS: 3, handAtS: 7.2, handS: 1.2 } as const
/** 离园段（秒）：最多 2.4 s 转身走到车门 → 上车 → 关门 0.8 → 起步，3.0 s 后 runtime 盖遮罩。 */
const OUT = { walkMaxS: 2.4, doorS: 0.8, accel: 3.0, veilAfterS: 3.0 } as const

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
  /** 入园：揭幕前调用，画面定在驶入起点；`start` resolve（遮罩开始淡出）才开车。演完 resolve。 */
  arrive(start?: Promise<unknown>): Promise<void>
  /** 离园：玩家上车、大巴驶离；可以盖遮罩时 resolve（大巴继续开，直到园区被释放）。 */
  depart(): Promise<void>
  /** 跳到入园结束态（玩家按任意键 / 点屏）：车停好、人站在车门外、镜头直接交还，不再播开场。 */
  skip(): void
}

type Phase = { kind: 'in' | 'out'; t: number; done: (() => void) | null; rollAt: number; held: boolean }

export function createParkTransit(o: ParkTransitOptions): ParkTransit {
  const { bus, player, camera } = o
  const rest = { x: bus.group.position.x, y: bus.group.position.y, z: bus.group.position.z, yaw: bus.group.rotation.y }
  /** 机位是世界坐标：大巴挂在园区根节点下（根节点抬到 MLD_PARK_Y），局部 y 要加回去。 */
  const baseY = MLD_PARK_Y + rest.y
  const fwd = { x: -Math.sin(rest.yaw), z: -Math.cos(rest.yaw) }
  /** 车门一侧（大巴局部 +x）。 */
  const side = { x: Math.cos(rest.yaw), z: -Math.sin(rest.yaw) }
  const door = returnDoorPoint()
  /** 朝 (dx, dz) 走时的相机 yaw（玩家相机系 forward = (−sin, −cos)）。 */
  const yawToward = (dx: number, dz: number) => Math.atan2(-dx, -dz)

  let phase: Phase | null = null
  /** 入园段角色已走出车门（第一视角期间 concealed 仍为 true，不能拿它判断）。 */
  let stepped = false
  const calm = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
  let wheel = 0
  const camA = new THREE.Vector3()
  const quatA = new THREE.Quaternion()
  let handFrom = false
  const v = new THREE.Vector3()
  const look = new THREE.Vector3()
  const m = new THREE.Matrix4()
  const up = new THREE.Vector3(0, 1, 0)
  const q = new THREE.Quaternion()
  const eul = new THREE.Euler()

  /** 大巴沿车身轴偏移 d（正 = 车头方向）。 */
  function placeBus(d: number, speed: number, dt: number, door01: number, braking: boolean, alpha: number): void {
    bus.group.position.set(rest.x + fwd.x * d, rest.y, rest.z + fwd.z * d)
    wheel += (speed * dt) / BUS.wheelR
    bus.setWheelSpin(wheel)
    bus.setDoor(door01)
    bus.setLights(o.night(), braking)
    bus.setFade(alpha)
    if (speed > 0.01) o.onMove()
  }

  function parkBus(): void {
    bus.group.position.set(rest.x, rest.y, rest.z)
    bus.setDoor(1)
    bus.setFade(1)
    bus.setLights(o.night(), false)
    o.onMove()
  }

  /** 机位：车身局部（a = 车头方向，b = 车门侧）→ 世界。 */
  function busPoint(out: THREE.Vector3, d: number, a: number, b: number, y: number): THREE.Vector3 {
    return out.set(rest.x + fwd.x * (d + a) + side.x * b, baseY + y, rest.z + fwd.z * (d + a) + side.z * b)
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
    stepped = true
    player.stick(0, 0)
    player.concealed = false
    parkBus()
    p?.done?.()
  }

  function stepIn(p: Phase, dt: number): void {
    const t = p.t
    // 驶入：从 42 m 外刹停；前 0.6 s 淡入，免得车从远处物件里「长」出来。
    const u = t / IN.driveS
    const d = -IN.from * (1 - easeOutCubic(u))
    const speed = u < 1 ? (3 * IN.from * (1 - u) ** 2) / IN.driveS : 0
    const doorT = smooth((t - IN.driveS) / IN.doorS)
    placeBus(d, speed, dt, doorT, u > 0.35, smooth(t / 0.6))

    // 下车：车门开稳后角色朝车门外侧慢步走出（第一视角：身体先藏着，拉回第三人称时再现身）。
    if (t >= IN.stepAtS && !stepped) {
      stepped = true
      player.place(door.x - side.x * 0.6, door.z - side.z * 0.6, yawToward(side.x, side.z), player.pitch)
      player.stick(0, 0.42)
    }
    if (t >= IN.stepAtS + IN.stepS) player.stick(0, 0)
    if (t >= IN.stepAtS && t < IN.handAtS) {
      eyePose(t - IN.stepAtS)
      camera.position.copy(camA)
      camera.quaternion.copy(quatA)
      camera.updateMatrixWorld()
      return
    }

    // 机位：落客区车门侧、车头前方低机位，看车驶来刹停；开门后缓推向车门。
    const push = smooth((t - IN.driveS + 0.2) / 2.2)
    busPoint(v, 0, lerp(9.5, 6.2, push), lerp(7.8, 5.6, push), lerp(1.9, 1.75, push))
    const target = t < IN.stepAtS ? busPoint(look, d, 1.5, 0.6, 1.5) : look.set(player.x, baseY + 1.25, player.z)
    if (t < IN.stepAtS) {
      // 驶入段看车身，开门段把视线挪到车门。
      const w = smooth((t - IN.driveS + 0.4) / 1.0)
      target.set(lerp(target.x, door.x, w), lerp(target.y, baseY + 1.3, w), lerp(target.z, door.z, w))
    }
    if (t < IN.stepAtS) {
      aim()
      return
    }
    // 交还：从第一视角眼位沿视线反方向拉回玩家自己的跟拍机位（player.update / intro 刚写进 camera）。
    if (!handFrom) {
      handFrom = true
      o.intro()
      eyePose(IN.fpS)
      camera.position.copy(camA)
      camera.quaternion.copy(quatA)
      camera.updateMatrixWorld()
      return
    }
    const w = smooth((t - IN.handAtS) / IN.handS)
    camera.position.lerpVectors(camA, camera.position, w)
    camera.quaternion.slerpQuaternions(quatA, camera.quaternion, w)
    camera.updateMatrixWorld()
    // 镜头离开头部才现身，免得拉出途中看到脸的内侧。
    player.concealed = Math.hypot(camera.position.x - player.x, camera.position.z - player.z) < 0.9
    if (w >= 1) finishIn()
  }

  /** 第一视角眼位（下车后 s 秒）：走出车门时平视前方，随后 1.7 s 缓转、微仰望向正门。写进 camA / quatA。 */
  function eyePose(s: number): void {
    const out = yawToward(side.x, side.z)
    const gate = yawToward(MLD_PARK.gate.x - player.x, MLD_PARK.gate.z - player.z)
    const pan = calm ? 1 : smooth((s - IN.stepS) / (IN.fpS - IN.stepS))
    const walking = s < IN.stepS && !calm
    const bob = walking ? Math.sin(s * 11) * 0.018 : 0
    camA.set(player.x, baseY + MLD_PLAYER.eye + bob, player.z)
    eul.set(lerp(-0.05, 0.06, pan), out + wrap(gate - out) * pan, 0, 'YXZ')
    quatA.setFromEuler(eul)
  }

  function stepOut(p: Phase, dt: number): void {
    const t = p.t
    // 走到车门：自动朝车门慢走，到门口（或超时）即上车。
    if (p.rollAt < 0) {
      const dx = door.x - player.x
      const dz = door.z - player.z
      const dist = Math.hypot(dx, dz)
      if (dist > 0.45 && t < OUT.walkMaxS) {
        // 平滑转身朝车门（相机随之转），朝向差大时先转再走。
        const want = yawToward(dx, dz)
        const turn = Math.atan2(Math.sin(want - player.yaw), Math.cos(want - player.yaw))
        player.yaw += turn * Math.min(1, dt * 7)
        player.stick(0, Math.abs(turn) > 1.2 ? 0 : Math.min(0.6, 0.25 + dist * 0.12))
      } else {
        player.stick(0, 0)
        player.concealed = true
        p.rollAt = t
      }
      bus.setDoor(1)
      return
    }
    const since = t - p.rollAt
    const u = Math.max(0, since - OUT.doorS)
    const d = 0.5 * OUT.accel * u * u
    placeBus(d, OUT.accel * u, dt, 1 - smooth(since / OUT.doorS), since < OUT.doorS, 1)
    // 机位：车门侧后方，看车门关上、大巴向前驶离落客区。
    busPoint(v, 0, lerp(-3.5, -1, smooth(since / 3)), 7.2, lerp(1.8, 2.6, smooth((since - 0.6) / 2.4)))
    busPoint(look, d * 0.8, 1.5, 0.4, 1.5)
    aim()
    if (p.done && since >= OUT.veilAfterS) {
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
      if (p.kind === 'in') stepIn(p, h)
      else stepOut(p, h)
    },
    arrive(start) {
      return new Promise<void>(resolve => {
        phase?.done?.()
        player.skipIntro()
        player.place(door.x, door.z, yawToward(side.x, side.z), player.pitch)
        player.concealed = true
        player.stick(0, 0)
        handFrom = false
        stepped = false
        const p: Phase = { kind: 'in', t: 0, done: resolve, rollAt: -1, held: !!start }
        phase = p
        stepIn(p, 0)
        void start?.then(() => {
          p.held = false
        })
      })
    },
    depart() {
      return new Promise<void>(resolve => {
        if (phase?.kind === 'in') finishIn()
        player.skipIntro()
        phase = { kind: 'out', t: 0, done: resolve, rollAt: -1, held: false }
      })
    },
    skip() {
      const p = phase
      if (p?.kind !== 'in') return
      // 驶入段可跳：直接到下车那一刻；下车后 3 s 第一视角锁定，不跳；拉回第三人称途中可跳完。
      if (p.t < IN.stepAtS) {
        p.held = false
        p.t = IN.stepAtS
        bus.setFade(1)
        return
      }
      if (p.t < IN.handAtS) return
      finishIn()
      player.skipIntro()
    },
  }
}
