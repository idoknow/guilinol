/**
 * IDOK-644 V1 乘坐全流程（玩家侧）：只管开了 flow 开关的项目（park/rides/<id>/index.ts 导出 flow）。
 *
 * 12-10 晚 F 排队（老板：按 F 准备，到时间自动跟随前面，不和 NPC 打架穿帮；排到了自动上项目就不能按 F 取消）：
 * - 排队区里（queueZones：迷宫盒 / 进口窄道 / 牌坊盒 / 引道带）或牌坊 JOIN_NEAR_M 内（直线进牌坊不穿栏）按 F = 准备排队：
 *   sim.joinQueue 按身体弧长就地插入（牌坊外 = 含走到牌坊的路程），之后人被接管（puppet），沿迷宫自动跟着前一个人走
 *   （sim 给的 capLeft：前人身后 0.8 m；离得远小跑 QUEUE_JOG_MPS 跟上）。不自己走，不和 NPC 抢位 / 互推。
 * - 排队中 F = 离队（人原地交还控制，NPC 补位）。
 * - 放行（轮到你）起锁定：自动走过闸到上座点、停 LOAD_SEAT_S 自动上座，F 不能取消（吞掉）；乘坐中 C / R 换视角。
 * - 到点 F 离座（20 s 自动）：起身走线按跑速，走到下客站台交还控制，自己走出单向出口闸。
 * 入队 / 离队 / 放行 / 上座 / 离座 / 交还都发可同步的数据事件（onSync），shared() = 大家看得到的本人快照；本会话不接联机。
 *
 * 事件（名字和字段定死，别的会话只订阅、不改本文件；改字段同步 ARCHITECTURE.md D10）：
 * - onSync(FlowSyncEvent)：{ who:'self', id 项目, kind 'join'|'leave'|'admit'|'seat'|'unseat'|'release', queue 占着的队 id|null,
 *   arc 离队首闸弧长 m|-1, x, z, stage 事件后的阶段, seq 单调递增, t 会话时钟 s }。leave / release 一律 queue null、stage 'idle'、arc -1（收端清掉旧队位）；
 *   admit 后 stage 'gate'，还在闸前时 queue = 该项目、arc = 离闸剩余（收端照样当队里的人挡）。
 * - shared()：同一组字段的本人快照（FlowShared，复用同一个对象；idle 也给，stage 'idle' / queue null）。
 * - onCrowd(FlowCrowdEvent)：NPC 彩蛋用的两种接触信号，都在 update 里发、不另起循环（onSync / onCrowd 也可运行时 park.flow.listen({ sync, crowd }) 订阅）：
 *   'cut'   { queue, npc 下标, x, z 该 NPC 位置, arc 玩家弧长, t }：sim 报玩家越过某 NPC（flowPlayerPassed；F 排队按队序跟随，一般不发）；
 *           同一 NPC 2 s 内来回只发一次（每次越过都重新计时）。
 *   'shove' { npc 下标, x, z 该 NPC 位置, queue 该 NPC 所在队 id|null, speed 玩家 m/s, push 玩家被推开 m, t }：
 *           player.solidPeople 命中 NPC 且玩家在走（≥ 0.5 m/s）；同一 NPC 1.5 s 节流。
 * 联机真人：peers（play/peers.ts PeerHub）= 实体圆柱只挡不推 + sim 队里按弧长的虚位（本机玩家也停在弧长更靠前的真人身后 0.8 m）；没接 = 空表。
 */
import * as THREE from 'three'
import { MLD_PLAYER, MLD_SITES, type MldSite } from '../contract.ts'
import { floorAt } from '../collision.ts'
import type { AttractionSpec, CrowdSim } from './core/types.ts'
import type { BigRideId, RideLayer } from './life/rides.ts'
import { npcSeatOf, SEATED_RIDES, type FlowSeatBuf } from './life/seated.ts'
import type { SeatFn } from './life/seats.ts'
import type { RideFlowConfig } from './mods/host.ts'
import { ARCH_OUT_M, createRider, FLOW_BIG, FLOW_WALK_MPS, flowGeoExtra, npcBoardEnd, projectInto, makeTrack, rideDuration, withFlowGeo, type Pose, type Rider, type RiderEnv, type RiderGeo, type RideStage, type SeatCtx, type Track } from './play/ride-flow.ts'
import { rideMoving } from './life/ride-phase.ts'
import type { FlowFreeApi, FlowPlayerMoving } from './life/sim.ts'
import type { ParkPlayer } from './player.ts'
import { createRideCamera, type RideCamera } from './ride-camera.ts'
import { createPeerHub, peerOnFoot, type FlowPeer, type FlowPeerState, type PeerHub } from './play/peers.ts'
import { clearToArch } from './life/join-road.ts'
import { groundHeight } from './terrain.ts'

/** 站着的眼高（状态机 pose.y = 眼位，上下座过渡从站姿眼位到座位眼位）。 */
const STAND_EYE_M = 1.6
/** 骨骼座位点到眼位。 */
const BONE_EYE_M = 1.0
/** 摆动类：朝外看。 */
const FACE_OUT = new Set<BigRideId>(['pirateShip', 'bungee', 'screamSwing'])
/** 牌坊这么近（且直线走到牌坊外点不穿栏、不斜穿排队区）可按 F 排队；排队区里任意处都可以。 */
export const JOIN_NEAR_M = 3.5
/** 离队 / 走完后这么久内不再提示排队（防 F 连按刚离队又入队）。 */
const REJOIN_COOL_S = 0.5
/** 放行后到上座点停这么久自动上座（锁定段不用按 F）。 */
export const LOAD_SEAT_S = 0.5
/** 排队跟随：离队位 / 前人身后这么远就小跑跟上（QUEUE_JOG_MPS），近了按走速。 */
const QUEUE_CATCH_M = 3
export const QUEUE_JOG_MPS = 3.2
/** 自动过闸让人：前方这么远、±60° 内有上客 / 排队的人就降速，离他 CONE_STOP_M 停、再远 CONE_SPAN_M 全速。 */
const CONE_M = 2.5
const CONE_COS = 0.5
const CONE_STOP_M = 0.9
const CONE_SPAN_M = 1.2
/** 自动过闸被挡这么久还走不动就不再让（防死锁；前面的人也在走，通常一两秒就让开）。 */
const CONE_STUCK_S = 3
/** 只看离牌坊这么远以内的项目（再加排队区自身半径）。 */
const NEAR_PAD_M = 6
/** 插队信号：同一 NPC 这么久内来回越过只发一次（每次越过重新计时）。 */
export const CUT_QUIET_S = 2
/** 挤开信号：同一 NPC 节流；玩家至少这么快才算挤（站着被人蹭不算）；离推离前玩家位置这么近的 NPC 才算被挤的那个。 */
export const SHOVE_QUIET_S = 1.5
export const SHOVE_MIN_MPS = 0.5
const SHOVE_NEAR_M = 1.0

export interface FlowProject {
  readonly spec: AttractionSpec
  readonly geo: RiderGeo
  readonly cfg: RideFlowConfig
}

/**
 * 可同步的流程事件（谁 / 哪个项目 / 什么事 / 占着的队 / 弧长 / 位置 / 事件后阶段 / 版本号 / 时刻）：联机时广播给别人，本会话只发不收。
 * 字段口径见 play/peers.ts FlowPeerState（arc：已过闸 / 不在队里 = -1；t：会话时钟秒，同 update 的 clock）。
 */
export interface FlowSyncEvent extends Readonly<FlowPeerState> {
  readonly who: 'self'
  /** 事件所属项目 id。 */
  readonly id: string
  readonly kind: 'join' | 'leave' | 'admit' | 'seat' | 'unseat' | 'release'
}

/** 大家看得到的本人流程快照（复用同一个对象；idle 也给：id ''、stage 'idle'、queue null、arc -1）。远端拿去加上玩家 id 就是 FlowPeer。 */
export interface FlowShared extends FlowPeerState {
  /** 当前项目 id（idle = ''）。 */
  id: string
  /** 身体朝向（heading 系）。 */
  face: number
}

/** NPC 接触信号（给 NPC 路遇对话等只读订阅方）：插队越过 / 挤开。npc = sim.agents 下标。 */
export type FlowCrowdEvent =
  | { readonly kind: 'cut'; readonly queue: string; readonly npc: number; readonly x: number; readonly z: number; readonly arc: number; readonly t: number }
  | { readonly kind: 'shove'; readonly npc: number; readonly x: number; readonly z: number; readonly queue: string | null; readonly speed: number; readonly push: number; readonly t: number }

/** 事件订阅方（park.flow.listen；可多个，只读）。 */
export interface FlowListener {
  readonly sync?: (ev: FlowSyncEvent) => void
  readonly crowd?: (ev: FlowCrowdEvent) => void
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
  /** 可同步事件出口（联机时接广播）；缺省不发。 */
  readonly onSync?: (ev: FlowSyncEvent) => void
  /** NPC 接触信号出口（插队越过 / 挤开）；缺省不发。 */
  readonly onCrowd?: (ev: FlowCrowdEvent) => void
  /** 联机别的真人：PeerHub（park 建，同时包 player.solidPeople）或只给名单函数；缺省 = 空表（行为同改前）。 */
  readonly peers?: PeerHub | (() => readonly FlowPeer[])
}

export interface FlowSession {
  update(dt: number, clock?: number): void
  hud(): string | null
  interact(): boolean
  readonly busy: boolean
  /** 探针（本人）：当前项目与阶段（idle = 不在流程里）。 */
  state(): { stage: RideStage; id: string | null; camera: 'first' | 'orbit' | null; slot: number }
  /** 大家看得到的本人快照（联机广播用；idle 也给）。 */
  shared(): Readonly<FlowShared>
  /** 联机别的真人（联机层 `flow.peers.set(src)` 接入；没接 = 空表）。 */
  readonly peers: PeerHub
  /** 订阅 onSync / onCrowd 同一批事件（不改本文件也能接；返回退订）。 */
  listen(l: FlowListener): () => void
  /** 触屏：互动键字（null = 这一阶段 F 不做事，藏键；idle 在排队口 = 「排队」）、乘坐视角键（只在 ride / landed 给当前视角，其余 null）、本阶段人自己走（free）。 */
  touch(): FlowTouch
}

export interface FlowTouch {
  readonly act: string | null
  readonly cam: 'first' | 'orbit' | null
  /** 这一阶段玩家自己走：F 排队起全程接管（脚本走），恒 false；留字段给 UI（true = 摇杆、跑键照常）。 */
  readonly free: boolean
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

const PROJ = { s: 0, d: 0 }
/**
 * 自由排队判定（纯函数，零分配）：(x, z) 在排队区内就返回身体离队首的剩余弧长（投影到迷宫折线 track = 队尾 → 队首），否则 null。
 * 没有 queueZones 的项目：离折线 0.9 m 内且过了牌坊半米算在队里。
 */
export function queueJoinLeft(geo: RiderGeo, track: Track, x: number, z: number): number | null {
  if (geo.queueZones) {
    if (!inQueueArea(geo, x, z)) return null
    projectInto(track, x, z, PROJ)
  } else {
    projectInto(track, x, z, PROJ)
    if (!(PROJ.d < 0.9 && PROJ.s > ARCH_OUT_M * 0.5)) return null
  }
  return Math.max(0, track.len - PROJ.s)
}

/**
 * F 在这一刻做什么（纯函数）：排队中 = 离队；到点能离座 = 离座；放行后（过闸 / 上座点 / 车上 / 出站）锁定 = 不做事（F 被吞掉，不能取消）。
 * idle 时的「按 F 排队」由会话按附近项目判，不经这里。
 */
export function flowKeyAct(stage: RideStage, canUnseat: boolean): 'leave' | 'unseat' | null {
  if (stage === 'queue') return 'leave'
  if (stage === 'landed') return canUnseat ? 'unseat' : null
  return null
}

/** 这里按 F 能不能排这个项目（纯函数）：在排队区里，或离牌坊 JOIN_NEAR_M 内且直线走到牌坊外点不穿栏（clearToArch）。 */
export function canQueueAt(geo: RiderGeo, track: Track, x: number, z: number): boolean {
  if (queueJoinLeft(geo, track, x, z) !== null) return true
  return Math.hypot(geo.arch.x - x, geo.arch.z - z) < JOIN_NEAR_M && clearToArch(geo, x, z)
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
  /** 每个项目的粗筛圆（牌坊为心，排队区最远角 + NEAR_PAD_M）：每帧只对附近项目做盒判定。 */
  const reachR = list.map(p => {
    const a = p.geo.arch
    let r = 0
    for (const q of p.geo.queue) r = Math.max(r, Math.hypot(q[0] - a.x, q[1] - a.z))
    for (const zn of p.geo.queueZones ?? []) r = Math.max(r, Math.hypot(zn.x - a.x, zn.z - a.z) + Math.hypot(zn.hw, zn.hd))
    return r + NEAR_PAD_M
  })
  const cam: RideCamera = createRideCamera(o.camera, o.player)
  let cur: FlowProject | null = null
  let rider: Rider | null = null
  let clock = 0
  let cool = 0
  /** idle 时按 F 能排的项目（每帧 update 判；null = 附近没有）。 */
  let near: FlowProject | null = null
  /** 自动过闸被挡累计时长。 */
  let stuckT = 0
  let info = { ahead: 0, eta: 0 }
  const seatV = new THREE.Vector3()
  const fwdV = new THREE.Vector3()
  const prevSeat = new THREE.Vector3()
  const eyeV = new THREE.Vector3()
  const coneBuf = { id: '', stage: '', rideT: 0, slot: 0 } as FlowSeatBuf
  const snap: FlowShared = { id: '', stage: 'idle', queue: null, arc: -1, x: 0, z: 0, face: 0, seq: 0, t: 0 }
  /** 本人状态版本（每发一个 onSync 事件 +1）。 */
  let seq = 0
  const hub: PeerHub = !o.peers ? createPeerHub() : typeof o.peers === 'function' ? createPeerHub(o.peers) : o.peers
  /** 插队 / 挤开节流：NPC 下标 → 上次时刻。 */
  const cutAt = new Map<number, number>()
  const shoveAt = new Map<number, number>()
  const shoveBuf = { x: 0, z: 0, push: 0 }
  const listeners = new Set<FlowListener>()
  const emitSync = (ev: FlowSyncEvent): void => {
    o.onSync?.(ev)
    for (const l of listeners) l.sync?.(ev)
  }
  const emitCrowd = (ev: FlowCrowdEvent): void => {
    o.onCrowd?.(ev)
    for (const l of listeners) l.crowd?.(ev)
  }
  let fresh = true
  /** V2 上下车时序（life/sim.ts flowPlayerMoving）：小设施玩家也问 rideMovingHook、也算进同班一起开；sim 没这个接口 = null（照旧）。 */
  const boardSim = o.sim as CrowdSim & { flowPlayerMoving?: FlowPlayerMoving; flowSeat?: (i: number, out?: FlowSeatBuf) => unknown } & Partial<FlowFreeApi>
  boardSim.setQueuePeers?.(hub.list)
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

  /** 状态机朝向（yaw 系）⇄ 身体朝向（heading 系）。 */
  const faceOf = (yaw: number) => Math.atan2(-Math.sin(yaw), -Math.cos(yaw))
  const isBig = (p: FlowProject) => !!(p.spec.site && FLOW_BIG[p.spec.site])
  const arcNow = (): number => {
    if (!rider) return -1
    if (rider.stage === 'queue') return rider.qArc
    const h = rider.headLeft
    return Number.isNaN(h) ? -1 : h
  }
  /** 占着的队：排队中、放行后还没过闸（离闸弧长还在报）= 当前项目。 */
  const queueNow = (): string | null => (cur && rider && (rider.stage === 'queue' || rider.stage === 'gate') ? cur.spec.id : null)
  function sync(kind: FlowSyncEvent['kind']): void {
    seq++
    if ((!o.onSync && listeners.size === 0) || !cur) return
    const gone = kind === 'leave' || kind === 'release'
    emitSync({
      who: 'self',
      id: cur.spec.id,
      kind,
      queue: gone ? null : queueNow(),
      arc: gone ? -1 : arcNow(),
      x: o.player.x,
      z: o.player.z,
      stage: gone ? 'idle' : (rider?.stage ?? 'idle'),
      seq,
      t: clock,
    })
  }

  /** 插队信号：玩家越过 NPC i（同一 NPC CUT_QUIET_S 内来回只发一次，每次越过重新计时）。 */
  function crowdCut(i: number): void {
    const last = cutAt.get(i)
    if (cutAt.size > 64) cutAt.clear()
    cutAt.set(i, clock)
    if (last !== undefined && clock - last < CUT_QUIET_S) return
    const a = o.sim.agents[i]
    if (!a || (!o.onCrowd && listeners.size === 0) || !cur || !rider) return
    emitCrowd({ kind: 'cut', queue: cur.spec.id, npc: i, x: a.x, z: a.z, arc: rider.qArc, t: clock })
  }

  /** 挤开信号：玩家在走、被推离 NPC（shoveBuf = 推离前位置）；取离那点最近的地面 NPC，同一 NPC SHOVE_QUIET_S 节流。 */
  function crowdShove(): void {
    const speed = o.player.speed
    if ((!o.onCrowd && listeners.size === 0) || !(speed >= SHOVE_MIN_MPS)) return
    const ag = o.sim.agents
    let best = -1
    let bd = SHOVE_NEAR_M * SHOVE_NEAR_M
    for (let i = 0; i < ag.length; i++) {
      const a = ag[i]
      if (a.activity === 'ride') continue
      const dx = a.x - shoveBuf.x
      const dz = a.z - shoveBuf.z
      const d2 = dx * dx + dz * dz
      if (d2 < bd) {
        bd = d2
        best = i
      }
    }
    if (best < 0) return
    const last = shoveAt.get(best)
    if (last !== undefined && clock - last < SHOVE_QUIET_S) return
    if (shoveAt.size > 64) shoveAt.clear()
    shoveAt.set(best, clock)
    const a = ag[best]
    emitCrowd({ kind: 'shove', npc: best, x: a.x, z: a.z, queue: a.activity === 'queue' ? (a.target ?? null) : null, speed, push: shoveBuf.push, t: clock })
  }

  /** idle 按 F 能排的项目（附近项目粗筛 + canQueueAt）：排队区里优先（多个重叠取离迷宫折线最近的），其次离牌坊最近的。 */
  function nearAt(x: number, z: number): FlowProject | null {
    let best: FlowProject | null = null
    let bd = Infinity
    for (let i = 0; i < list.length; i++) {
      const p = list[i]
      const a = p.geo.arch
      const da = Math.hypot(a.x - x, a.z - z)
      if (da > reachR[i]) continue
      const track = tracks.get(p.spec.id)!
      let score: number
      if (queueJoinLeft(p.geo, track, x, z) !== null) score = PROJ.d
      else if (canQueueAt(p.geo, track, x, z)) score = 1e3 + da
      else continue
      if (score < bd) {
        bd = score
        best = p
      }
    }
    return best
  }

  function release(kind: FlowSyncEvent['kind'] = 'release'): void {
    if (cur && rider) {
      // 走完 / 离队 = 报 idle（同班不再算他）；半路被踢（sim 重建等）= 告诉 sim 别等、队首闸前虚位撤掉
      if (rider.stage === 'idle' && !isBig(cur)) boardSim.flowPlayerMoving?.(cur.spec.id, rider, false, clock)
      else if (rider.stage !== 'idle') boardSim.flowPlayerDrop?.()
      sync(kind)
    }
    cam.exit()
    if (o.player.puppeted) o.player.unpuppet()
    o.player.concealed = false
    cur = null
    rider = null
    settled = false
    cool = REJOIN_COOL_S
  }

  /** 离队（排队中按 F / sim 把人踢了）：队里补位，人原地交还控制。 */
  function leave(): void {
    o.sim.leaveQueue?.()
    rider?.leave()
    release('leave')
  }

  /** 按 F 准备排队：脚本走 rider（queueWalk）先接上轨（排队区内就地、牌坊外直线到牌坊外点），再按它的剩余弧长就地插进 sim 队序。 */
  function join(p: FlowProject): boolean {
    const x = o.player.x
    const z = o.player.z
    const tk = tracks.get(p.spec.id)
    const inArea = !!tk && queueJoinLeft(p.geo, tk, x, z) !== null
    const r = createRider(withFlowGeo(p.geo, p.spec.id), {
      rideS: p.cfg.rideS ?? rideDuration(p.spec.cycleS),
      free: true,
      queueWalk: true,
      onEvent: ev => {
        if (ev === 'seat') {
          seatS = r.seatS
          fresh = true
          o.player.concealed = true
          const c = p.cfg.camera
          // 环绕首选角：离座走线 / 台面段（standY 有限）= 人的走向（镜头吊在身后看他沿台沿走），其余 = 项目 orbitYaw（没配 = 无偏好，同改前）
          const { orbitYaw: fn, ...rest } = c ?? {}
          cam.enter({ ...rest, orbitYaw: () => (Number.isFinite(r.standY) ? r.pose.yaw : fn ? fn(r.slot, clock) : null) })
          sync('seat')
        } else if (ev === 'unseat') {
          sync('unseat')
        } else if (ev === 'platform') {
          o.player.concealed = false
          cam.exit()
        }
      },
    })
    if (!r.join({ x, y: floorAt(x, z) + STAND_EYE_M, z, yaw: faceOf(o.player.heading) }, 0, inArea)) return false
    // 队序按物理弧长：前面只数真在前面的人（牌坊外按 F = 算上走到牌坊这段，远处还没走到的 NPC 排在身后）
    const slot = o.sim.joinQueue?.(p.spec.id, r.qArc)
    if (slot === undefined || slot < 0) return false
    cur = p
    rider = r
    near = null
    r.setPace(FLOW_WALK_MPS)
    const q = o.sim.playerQueue?.(r.qArc)
    if (q && !q.boarded) r.setCap(q.capLeft ?? -Infinity)
    info = { ahead: q && !q.boarded ? q.ahead : slot, eta: q && !q.boarded ? Math.ceil(q.etaS) : 0 }
    o.player.puppet(r.pose.x, r.pose.z, faceOf(r.pose.yaw))
    sync('join')
    return true
  }

  /** 自动过闸让人系数（0–1）：前方锥内有上客 / 排队的人就按距离降到 0（不穿人），被挡太久不再让。 */
  function coneK(dt: number): number {
    if (!rider) return 1
    const p = rider.pose
    const fx = -Math.sin(p.yaw)
    const fz = -Math.cos(p.yaw)
    let k = 1
    const ag = o.sim.agents
    for (let i = 0; i < ag.length; i++) {
      const a = ag[i]
      if (a.activity !== 'board' && a.activity !== 'queue') continue
      let ax = a.x
      let az = a.z
      if (a.activity === 'board' && boardSim.flowSeat) {
        const info = boardSim.flowSeat(i, coneBuf) as FlowSeatBuf | null
        if (!info || (info.stage !== 'gate' && info.stage !== 'load')) continue
        ax = info.x ?? ax
        az = info.z ?? az
      }
      const dx = ax - p.x
      const dz = az - p.z
      const d = Math.hypot(dx, dz)
      if (d > CONE_M || d < 1e-3 || (dx * fx + dz * fz) / d < CONE_COS) continue
      k = Math.min(k, Math.max(0, Math.min(1, (d - CONE_STOP_M) / CONE_SPAN_M)))
    }
    // 联机真人同样让（自动过闸时人被接管、不走实体推离）
    const ps = hub.list()
    for (let i = 0; i < ps.length; i++) {
      const q = ps[i]
      if (!peerOnFoot(q.stage)) continue
      const dx = q.x - p.x
      const dz = q.z - p.z
      const d = Math.hypot(dx, dz)
      if (d > CONE_M || d < 1e-3 || (dx * fx + dz * fz) / d < CONE_COS) continue
      k = Math.min(k, Math.max(0, Math.min(1, (d - CONE_STOP_M) / CONE_SPAN_M)))
    }
    stuckT = k < 0.05 ? stuckT + dt : 0
    if (stuckT > CONE_STUCK_S) k = 1
    return k
  }

  function stepFastForward(): void {
    if (!rider || !cur) return
    if (rider.stage === 'queue') o.sim.leaveQueue?.()
    const big = cur.spec.site ? FLOW_BIG[cur.spec.site] : undefined
    env.now = clock
    env.moving = cur.cfg.playerMoving?.(rider.stage) ?? (big ? rideMoving(big, clock) : (boardSim.flowPlayerMoving?.(cur.spec.id, rider, settled, clock) ?? null))
    if (rider.fastForward(env)) {
      const p = rider.pose
      if (rider.stage === 'idle') {
        release()
        o.player.place(p.x, p.z, p.yaw)
      } else {
        o.player.puppet(p.x, p.z, faceOf(p.yaw))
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
  const kindName = (p: FlowProject) => (p.spec.kind === 'show' || p.spec.kind === 'walkthrough' ? '参观' : '乘坐')

  return {
    update(dt, now) {
      clock = now ?? clock + dt
      if (cool > 0) cool -= dt
      cam.post(dt)
      // 挤开记录每帧取走（没人订阅也清）
      if (hub.takeShove(shoveBuf)) crowdShove()
      if (!rider || !cur) {
        // ① 附近能 F 排队的项目（被别的系统接管 / 藏起 / 换场中 / 刚离队不提示）
        near = o.blocked() || cool > 0 || o.player.puppeted || o.player.concealed ? null : nearAt(o.player.x, o.player.z)
        return
      }
      const st0 = rider.stage
      if (st0 === 'queue') {
        // ② 排队：脚本沿迷宫走向队首，sim 给的 capLeft 封在前一个人（NPC / 联机真人）身后 0.8 m；离得远小跑跟上
        const q = o.sim.playerQueue?.(rider.qArc) ?? null
        const passed = boardSim.flowPlayerPassed?.() ?? -1
        if (passed >= 0) crowdCut(passed)
        if (q && q.id === cur.spec.id && q.boarded) {
          // ③ 轮到：锁定，自动过闸
          rider.admit(q.seat ?? 0)
          boardSim.flowPlayerFree?.(rider.headLeft)
          stuckT = 0
          sync('admit')
        } else if (q && q.id === cur.spec.id) {
          info = { ahead: q.ahead, eta: Math.ceil(q.etaS) }
          rider.setCap(q.capLeft ?? -Infinity)
          rider.setPace(rider.gap > QUEUE_CATCH_M ? QUEUE_JOG_MPS : FLOW_WALK_MPS)
        } else {
          // sim 那边已不在这条队（重建 / 被别的流程顶掉）：照离队收尾
          leave()
          return
        }
      } else if (st0 === 'gate') {
        // 过闸：队首的人照玩家离闸弧长 + 0.8 m 停；迷宫里小跑、过了队首闸按跑速，前面有人跟着降速
        boardSim.flowPlayerFree?.(rider.headLeft)
        const h = rider.headLeft
        rider.setPace(coneK(dt) * (Number.isNaN(h) ? MLD_PLAYER.run : QUEUE_JOG_MPS))
      } else if (st0 === 'load') boardSim.flowPlayerFree?.(NaN)
      else if (st0 === 'unseating' || st0 === 'exit') {
        // 离场单列（12-10 晚）：报离出口终点的剩余米数，跟在前人身后（不穿人）走完出口通道，出了出口闸才交还；前面空就小跑
        const l = rider.exitLeft
        const cap = boardSim.flowPlayerExit?.(cur.spec.id, l) ?? -Infinity
        rider.setExitCap(cap)
        rider.setPace(l - cap > QUEUE_CATCH_M ? QUEUE_JOG_MPS : FLOW_WALK_MPS)
      }
      const big = cur.spec.site ? FLOW_BIG[cur.spec.site] : undefined
      env.moving = cur.cfg.playerMoving?.(st0) ?? (big ? rideMoving(big, clock) : (boardSim.flowPlayerMoving?.(cur.spec.id, rider, settled, clock) ?? null))
      env.now = clock
      // ④ 上座点停 LOAD_SEAT_S 自动上座（车没停稳 / 大设施没开窗就等）
      if (st0 === 'load' && rider.stageT >= LOAD_SEAT_S) rider.seat(env)
      // 项目自定停站自动离座（蹦极：下艇走到岸端就离座，不干等 20 s）
      if (st0 === 'landed' && cur.cfg.autoUnseatS !== undefined && rider.stageT >= cur.cfg.autoUnseatS && rider.canUnseat(env)) rider.unseat(env)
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
      // 角色：F 排队起全程按状态机位姿（排队跟随、过闸、车上、起身走线、甲板下坡）；离场单列走完出口通道（出了出口闸）released 才交还
      o.player.puppet(p.x, p.z, faceOf(p.yaw))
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
      if (!rider || !cur) return near ? `排队${kindName(near)} · ${near.spec.name}` : null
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
          return `离队 · 前面 ${info.ahead} 人 · 约 ${info.eta} 秒`
        case 'gate':
          return `轮到你了 · ${name()}`
        case 'load':
          return rider.canSeat(env) ? `上座 · ${name()}` : `等停稳 · ${name()}`
        case 'seating':
        case 'ride':
          return `C 换视角 · R 回正 · ${name()}`
        case 'landed':
          return rider.canUnseat(env) ? `离座 · ${name()}` : `等停稳 · ${name()}`
        case 'unseating':
        case 'exit':
          return `依次离场 · ${name()}`
        default:
          return null
      }
    },
    interact() {
      if (o.blocked()) return false
      if (!rider || !cur) return near ? join(near) : false
      if (fastFlow) {
        stepFastForward()
        return true
      }
      const st = rider.stage
      const k = flowKeyAct(st, st === 'landed' && rider.canUnseat(env))
      if (k === 'leave') leave()
      else if (k === 'unseat') rider.unseat(env)
      // 放行后（过闸 / 上座点 / 车上 / 出站）锁定：F 吞掉，不让别的互动抢走，也不能取消
      return true
    },
    get busy() {
      return rider !== null
    },
    state() {
      return { stage: rider?.stage ?? 'idle', id: cur?.spec.id ?? null, camera: cam.active ? cam.mode : null, slot: rider?.slot ?? 0 }
    },
    shared() {
      snap.id = cur?.spec.id ?? ''
      snap.stage = rider?.stage ?? 'idle'
      snap.queue = queueNow()
      snap.arc = arcNow()
      snap.x = o.player.x
      snap.z = o.player.z
      snap.face = o.player.heading
      snap.seq = seq
      snap.t = clock
      return snap
    },
    peers: hub,
    listen(l) {
      listeners.add(l)
      return () => {
        listeners.delete(l)
      }
    },
    touch() {
      const st = rider?.stage ?? 'idle'
      const act =
        st === 'idle'
          ? near
            ? '排队'
            : null
          : fastFlow
            ? st === 'ride'
              ? '下车'
              : '下一步'
            : st === 'queue'
              ? '离队'
              : st === 'landed' && rider?.canUnseat(env)
                ? '离座'
                : null
      return { act, cam: cam.active && (st === 'ride' || st === 'landed') ? cam.mode : null, free: false }
    },
  }
}
