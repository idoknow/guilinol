/**
 * IDOK-644 V1 乘坐全流程（玩家侧）：只管开了 flow 开关的项目（park/rides/<id>/index.ts 导出 flow）。
 *
 * 牌坊旁 / 迷宫里按 F 入队 → 跟 NPC 同一条队（sim.joinQueue）沿迷宫前移 → 轮到过上客闸走到上座点 → F 上座（10 s 不按自动）
 * → 乘坐自由视角（鼠标 / 触屏拖看，C 第一视角 ⇄ 环绕，R 回正）→ 到点 F 离座（20 s 自动）→ 下客站台 → 出口通道 → 单向出口闸 → 园路交还控制。
 * 全程不瞬移：位姿由 play/ride-flow.ts 状态机给（限速走折线、上下座位姿过渡），角色按脚本走（ParkPlayer.puppet）。
 * 排队中 F = 离队（沿迷宫走回牌坊外）。
 */
import * as THREE from 'three'
import { MLD_SITES, type MldSite } from '../contract.ts'
import { floorAt } from '../collision.ts'
import type { AttractionSpec, CrowdSim } from './core/types.ts'
import type { BigRideId, RideLayer } from './life/rides.ts'
import { npcSeatOf, SEATED_RIDES } from './life/seated.ts'
import type { SeatFn } from './life/seats.ts'
import type { RideFlowConfig } from './mods/host.ts'
import { createRider, FLOW_BIG, flowGeoExtra, npcBoardEnd, projectOn, makeTrack, rideDuration, withFlowGeo, type Pose, type Rider, type RiderEnv, type RiderGeo, type RideStage, type SeatCtx } from './play/ride-flow.ts'
import { rideMoving } from './life/ride-phase.ts'
import type { FlowPlayerMoving } from './life/sim.ts'
import type { ParkPlayer } from './player.ts'
import { createRideCamera, type RideCamera } from './ride-camera.ts'
import { groundHeight } from './terrain.ts'

/** 牌坊这么近可按 F 入队；已在迷宫折线上（0.9 m 内）也可。 */
const NEAR_M = 3.5
/** 站着的眼高（状态机 pose.y = 眼位，上下座过渡从站姿眼位到座位眼位）。 */
const STAND_EYE_M = 1.6
/** 骨骼座位点到眼位。 */
const BONE_EYE_M = 1.0
/** 摆动类：朝外看。 */
const FACE_OUT = new Set<BigRideId>(['pirateShip', 'bungee', 'screamSwing'])

export interface FlowProject {
  readonly spec: AttractionSpec
  readonly geo: RiderGeo
  readonly cfg: RideFlowConfig
}

export interface FlowSessionOptions {
  readonly projects: readonly FlowProject[]
  readonly sim: CrowdSim
  readonly player: ParkPlayer
  readonly camera: THREE.PerspectiveCamera
  readonly rides: RideLayer
  /** 片区登记的真实座位（attractionId → SeatFn）；cfg.seat 优先。 */
  readonly seats?: ReadonlyMap<string, SeatFn>
  readonly blocked: () => boolean
  /** 本地测试无等待模式：按 F 直接进入下一个流程；默认仅 localhost/127.0.0.1 + verify/fastFlow 开启，线上与单测恒 false。 */
  readonly fastFlow?: boolean
}

export interface FlowSession {
  update(dt: number, clock?: number): void
  hud(): string | null
  interact(): boolean
  readonly busy: boolean
  /** 探针：当前项目与阶段（idle = 不在流程里）。 */
  state(): { stage: RideStage; id: string | null; camera: 'first' | 'orbit' | null; slot: number }
  /** 触屏：互动键字（null = 这一阶段 F 不做事，藏键）与乘坐视角键（只在 ride / landed 给当前视角，其余 null）。 */
  touch(): FlowTouch
}

export interface FlowTouch {
  readonly act: string | null
  readonly cam: 'first' | 'orbit' | null
}

const sites = MLD_SITES as Record<string, MldSite>
const footR = (s: MldSite) => s.r ?? Math.max(s.hw ?? 4, s.hd ?? 4)

/** ③ 点 (x, z) 是否落在排队区（迷宫盒 / 进口窄道 / 牌坊盒 / 引道带）任一旋转矩形盒内（同 inZone 口径，零分配）。 */
export function inQueueArea(geo: RiderGeo, x: number, z: number): boolean {
  const zones = geo.queueZones
  if (!zones) return false
  for (let i = 0; i < zones.length; i++) {
    const zn = zones[i]
    const dx = x - zn.x
    const dz = z - zn.z
    const c = Math.cos(zn.yaw)
    const s = Math.sin(zn.yaw)
    if (Math.abs(dx * c - dz * s) < zn.hw && Math.abs(dx * s + dz * c) < zn.hd) return true
  }
  return false
}

/** 仅本地预览（127.0.0.1 / localhost）且非无头 webdriver 时按 ?fastFlow 或有效 ?verify 开启 F 无等待快进。 */
function defaultFastFlow(): boolean {
  if (typeof location === 'undefined') return false
  const host = location.hostname
  if (host !== '127.0.0.1' && host !== 'localhost') return false
  const qs = new URLSearchParams(location.search)
  const off = (v: string | null) => v === '0' || v === 'false'
  if (off(qs.get('fastFlow'))) return false
  if (qs.has('fastFlow')) return true
  if (typeof navigator !== 'undefined' && navigator.webdriver) return false
  return qs.has('verify') && !off(qs.get('verify'))
}

export function createFlowSession(o: FlowSessionOptions): FlowSession {
  const fastFlow = o.fastFlow ?? defaultFastFlow()
  const list = o.projects.filter(p => p.spec.kind !== 'stall')
  // V2 上下客几何（下座走线 / 甲板高 / V2-A NPC 走线 npcWalk / NPC 真座位 npcSeat）：按项目配置登记，sim 的 NPC rider 与渲染端 seated.ts 读同一份
  // 未配的同 id 清掉（重建会话 / 测试复跑不读上次残留）；npcBoardEnd（NPC 坐好时刻）同理整表清，新会话时钟可能归零
  npcBoardEnd.clear()
  const npcEye = new THREE.Vector3()
  const npcFwd = new THREE.Vector3()
  for (const p of list) {
    const id = p.spec.id
    // 座位表可能晚于会话登记，调用时再查 fn；两个暂存向量全项目共用，热路径零分配
    const npcSeat = SEATED_RIDES.has(id)
      ? (out: Pose, ctx: SeatCtx, t: number) => {
          const fn = p.cfg.seat ?? o.seats?.get(id)
          return !!fn && npcSeatOf(fn, id, ctx, t, floorAt, npcEye, npcFwd, out)
        }
      : undefined
    if (p.cfg.unseatPath || p.cfg.loadY !== undefined || p.cfg.npcWalk || npcSeat) {
      flowGeoExtra.set(id, { unseatPath: p.cfg.unseatPath, loadY: p.cfg.loadY, npcWalk: p.cfg.npcWalk, npcSeat })
    } else flowGeoExtra.delete(id)
  }
  const tracks = new Map(list.map(p => [p.spec.id, makeTrack([...p.geo.queue].reverse())]))
  const cam: RideCamera = createRideCamera(o.camera, o.player)
  let cur: FlowProject | null = null
  let rider: Rider | null = null
  let near: FlowProject | null = null
  let clock = 0
  let cool = 0
  let info = { ahead: 0, eta: 0 }
  const seatV = new THREE.Vector3()
  const fwdV = new THREE.Vector3()
  const prevSeat = new THREE.Vector3()
  const eyeV = new THREE.Vector3()
  let fresh = true
  /** V2 上下车时序（life/sim.ts flowPlayerMoving）：小设施玩家也问 rideMovingHook、也算进同班一起开；sim 没这个接口 = null（照旧）。 */
  const boardSim = o.sim as CrowdSim & { flowPlayerMoving?: FlowPlayerMoving }
  /** 上一步落座过渡已走完（seating 段位姿到座位），报给 sim。 */
  let settled = false
  /**
   * 本次落座过渡时长：上座那一刻取 rider.seatS（ride-flow 同一个 blendS，含 V2 甲板落座）。
   * 按时长判坐稳（不按位姿离座位多近：smoothstep 收尾很平，远座位高帧率下会提前几帧「到位」）。
   */
  let seatS = 0.8

  /** 座位：cfg.seat → 片区登记座位 → 大设施骨骼 → 解析圆环（转圈类兜底）。写 seatV（眼位）与 fwdV。 */
  function readSeat(p: FlowProject, ctx: SeatCtx): void {
    const fn = p.cfg.seat ?? o.seats?.get(p.spec.id)
    fwdV.set(0, 0, 0)
    if (fn && fn(clock, seatV, fwdV, ctx)) return
    const s = p.spec.site ? sites[p.spec.site] : undefined
    const bone = p.spec.site ? (FLOW_BIG[p.spec.site] as BigRideId | undefined) : undefined
    if (bone && o.rides.seatOf(bone, seatV)) {
      seatV.y += BONE_EYE_M
      if (FACE_OUT.has(bone) && s) fwdV.set(seatV.x - s.x, 0, seatV.z - s.z)
      return
    }
    if (!s) {
      seatV.set(rider!.pose.x, rider!.pose.y, rider!.pose.z)
      return
    }
    const R = footR(s) * 0.7
    const w = ctx.rideT * 0.45 + ctx.slot * 0.6
    seatV.set(s.x + Math.cos(w) * R, groundHeight(s.x, s.z) + 2.3, s.z + Math.sin(w) * R)
  }

  const env: RiderEnv & { moving: boolean | null; now: number } = {
    seat(out: Pose, ctx: SeatCtx) {
      if (!cur) return false
      readSeat(cur, ctx)
      out.x = seatV.x
      out.y = seatV.y
      out.z = seatV.z
      out.yaw = fwdV.lengthSq() > 1e-8 ? Math.atan2(-fwdV.x, -fwdV.z) : rider!.pose.yaw
      return true
    },
    moving: null,
    ground: (x, z) => floorAt(x, z) + STAND_EYE_M,
    now: 0,
  }

  function findNear(): FlowProject | null {
    const { x, z } = o.player
    let best: FlowProject | null = null
    let bd = Infinity
    for (const p of list) {
      const a = p.geo.arch
      const d = Math.hypot(a.x - x, a.z - z)
      const proj = projectOn(tracks.get(p.spec.id)!, x, z)
      // 有 queueZones 时严格按排队区盒判定，禁止隔栏杆靠 proj.d < 0.9 翻墙插队
      const inArea = p.geo.queueZones ? inQueueArea(p.geo, x, z) : proj.d < 0.9
      // 排队区内 / 轨道上优先于牌坊外；多个候选按投影距离最短选
      const score = inArea ? proj.d : 1e3 + d
      if ((inArea || d < NEAR_M) && score < bd) {
        bd = score
        best = p
      }
    }
    return best
  }

  function release(): void {
    if (cur && rider && !(cur.spec.site && FLOW_BIG[cur.spec.site])) {
      boardSim.flowPlayerMoving?.(cur.spec.id, rider, false, clock)
    }
    cam.exit()
    o.player.unpuppet()
    o.player.concealed = false
    cur = null
    rider = null
    settled = false
    cool = 1.2
  }

  function join(p: FlowProject): boolean {
    const x = o.player.x
    const z = o.player.z
    const track = tracks.get(p.spec.id)!
    const proj = projectOn(track, x, z)
    // ③ 排队区内（严格看 queueZones 防隔栏翻墙）：按物理剩余弧长就地插入；牌坊外：照旧排队尾
    const inArea = p.geo.queueZones ? inQueueArea(p.geo, x, z) : proj.d < 0.9 && proj.s > 0.5
    const slot = o.sim.joinQueue?.(p.spec.id, inArea ? Math.max(0, track.len - proj.s) : undefined)
    if (slot === undefined || slot < 0) return false
    cur = p
    const r = createRider(withFlowGeo(p.geo, p.spec.id), {
      rideS: rideDuration(p.spec.cycleS),
      onEvent: ev => {
        if (ev === 'seat') {
          seatS = r.seatS
          fresh = true
          o.player.concealed = true
          const c = p.cfg.camera
          // 环绕首选角：离座走线 / 台面段（standY 有限）= 人的走向（镜头吊在身后看他沿台沿走），其余 = 项目 orbitYaw（没配 = 无偏好，同改前）
          const { orbitYaw: fn, ...rest } = c ?? {}
          cam.enter({ ...rest, orbitYaw: () => (Number.isFinite(r.standY) ? r.pose.yaw : fn ? fn(r.slot, clock) : null) })
        } else if (ev === 'platform') {
          o.player.concealed = false
          cam.exit()
        }
      },
    })
    rider = r
    const pose = { x: o.player.x, y: floorAt(o.player.x, o.player.z) + STAND_EYE_M, z: o.player.z, yaw: Math.atan2(-Math.sin(o.player.heading), -Math.cos(o.player.heading)) }
    rider.join(pose, slot, inArea)
    // 牌坊内外统一首帧同步真实 qArc 与队距下限（避免牌坊外首帧按迷宫内 slot × 0.7 误估）
    const q = o.sim.playerQueue?.(rider.qArc)
    if (q && q.id === p.spec.id && !q.boarded) rider.setCap(q.capLeft ?? -Infinity)
    info = { ahead: slot, eta: 0 }
    return true
  }

  function stepFastForward(): void {
    if (!rider || !cur) return
    if (rider.stage === 'queue') o.sim.leaveQueue?.()
    const big = cur.spec.site ? FLOW_BIG[cur.spec.site] : undefined
    env.now = clock
    env.moving = big ? rideMoving(big, clock) : (boardSim.flowPlayerMoving?.(cur.spec.id, rider, settled, clock) ?? null)
    if (rider.fastForward(env)) {
      const p = rider.pose
      if (rider.stage === 'idle') {
        release()
        o.player.place(p.x, p.z, p.yaw)
      } else {
        o.player.puppet(p.x, p.z, Math.atan2(-Math.sin(p.yaw), -Math.cos(p.yaw)))
      }
    }
  }

  // 乘坐中 C / R；本地 fastFlow 下 N 随时无等待切下一流程（含被项目内置 F 小游戏接管的 ride 段）
  o.player.rideKeys = (code, down) => {
    if (fastFlow && rider && cur && code === 'KeyN') {
      if (down) stepFastForward()
      return true
    }
    if (!cam.active) return false
    if (code === 'KeyC') {
      if (down) cam.toggle()
      return true
    }
    if (code === 'KeyR') {
      if (down) cam.recenter()
      return true
    }
    return false
  }

  const name = () => cur?.spec.name ?? ''

  return {
    update(dt, now) {
      clock = now ?? clock + dt
      if (cool > 0) cool -= dt
      cam.post(dt)
      if (!rider || !cur) {
        near = o.blocked() || cool > 0 ? null : findNear()
        return
      }
      near = null
      if (rider.stage === 'queue') {
        const q = o.sim.playerQueue?.(rider.qArc) ?? null
        if (q && q.id === cur.spec.id && q.boarded) rider.admit(q.seat ?? 0)
        else if (q && q.id === cur.spec.id) {
          rider.setSlot(q.ahead)
          rider.setCap(q.capLeft ?? -Infinity)
          info = { ahead: q.ahead, eta: Math.ceil(q.etaS) }
        } else rider.leave()
      }
      const big = cur.spec.site ? FLOW_BIG[cur.spec.site] : undefined
      env.moving = big ? rideMoving(big, clock) : (boardSim.flowPlayerMoving?.(cur.spec.id, rider, settled, clock) ?? null)
      env.now = clock
      rider.step(dt, env)
      const st = rider.stage
      if (st === 'idle') {
        release()
        return
      }
      const p = rider.pose
      // 落座过渡走完（ride-flow blendU 累到 1 ⇔ seating 段 stageT 累到 seatS；1e-6 吸收累加误差）
      settled = st === 'seating' && rider.stageT >= seatS - 1e-6
      const riding = st === 'seating' || st === 'ride' || st === 'landed' || st === 'unseating'
      // 角色：走路阶段脚本走位；车上跟座位（流式 / 片区判定按玩家位置）
      o.player.puppet(p.x, p.z, Math.atan2(-Math.sin(p.yaw), -Math.cos(p.yaw)))
      if (riding) {
        if (fresh) {
          prevSeat.set(p.x, p.y, p.z)
          fresh = false
        }
        eyeV.set(p.x, p.y, p.z)
        // 座位朝向：rider.step 里读座位时已写 fwdV；离座过渡不读座位，按位移方向
        if (st === 'unseating') fwdV.set(0, 0, 0)
        if (fwdV.lengthSq() < 1e-8) fwdV.subVectors(eyeV, prevSeat)
        prevSeat.copy(eyeV)
        // 离座段：脚下台面 = 站姿眼位 − 站姿眼高（env.ground 已加 STAND_EYE_M），镜头不低于它 + 余量
        const stand = rider.standY
        cam.frame(dt, eyeV, fwdV, Number.isFinite(stand) ? stand - STAND_EYE_M : undefined)
      }
    },
    hud() {
      if (rider && cur) {
        if (fastFlow) {
          switch (rider.stage) {
            case 'queue':
              return `下一流程 · 直接上客（排第 ${info.ahead + 1} 位）`
            case 'gate':
              return `下一流程 · 直接上客 · ${name()}`
            case 'load':
              return `下一流程 · 立即上座 · ${name()}`
            case 'seating':
              return `下一流程 · 立即开玩 · ${name()}`
            case 'ride':
              return `C 换视角 · R 回正 · F 下车 · ${name()}`
            case 'landed':
              return `下一流程 · 立即离座 · ${name()}`
            case 'unseating':
            case 'exit':
            case 'leaving':
              return `下一流程 · 直接出站 · ${name()}`
            default:
              return null
          }
        }
        switch (rider.stage) {
          case 'queue':
            return `离队 · 前面 ${info.ahead} 人，约 ${info.eta} 秒`
          case 'load':
            return rider.canSeat(env) ? `上座 · ${name()}` : `等停稳 · ${name()}`
          case 'seating':
          case 'ride':
            return `C 换视角 · R 回正 · ${name()}`
          case 'landed':
            return rider.canUnseat(env) ? `离座 · ${name()}` : `等停稳 · ${name()}`
          default:
            return null
        }
      }
      return near ? `排队${near.spec.kind === 'show' || near.spec.kind === 'walkthrough' ? '参观' : '乘坐'} · ${near.spec.name}` : null
    },
    interact() {
      if (o.blocked()) return false
      if (rider && cur) {
        if (fastFlow) {
          stepFastForward()
          return true
        }
        switch (rider.stage) {
          case 'queue':
            o.sim.leaveQueue?.()
            rider.leave()
            return true
          case 'load':
            rider.seat(env)
            return true
          case 'landed':
            rider.unseat(env)
            return true
          default:
            // 过闸 / 车上 / 出站途中：F 不做别的事（不让别的互动抢走）
            return true
        }
      }
      const p = near
      return p ? join(p) : false
    },
    get busy() {
      return rider !== null
    },
    state() {
      return { stage: rider?.stage ?? 'idle', id: cur?.spec.id ?? null, camera: cam.active ? cam.mode : null, slot: rider?.slot ?? 0 }
    },
    touch() {
      const st = rider?.stage ?? 'idle'
      const act = fastFlow
        ? st === 'idle'
          ? null
          : st === 'ride'
            ? '下车'
            : '下一步'
        : st === 'queue'
          ? '离队'
          : st === 'load'
            ? '上座'
            : st === 'landed'
              ? '离座'
              : null
      return { act, cam: cam.active && (st === 'ride' || st === 'landed') ? cam.mode : null }
    },
  }
}
