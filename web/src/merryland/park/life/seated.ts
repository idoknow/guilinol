/**
 * IDOK-644 V2-A 真人乘客（L0 · 纯逻辑 · 零 DOM；只用 THREE.Vector3 类型）。
 *
 * 坐上车 / 座位的流程游客不再隐去：人群渲染每帧按「这位游客的项目 + 本批座位号 + 乘坐秒数」读片区登记的座位
 * （与玩家第一视角同一个 SeatFn，同一时钟），把同一套桂林 OL 烘焙游客摆成坐姿贴到座位上；空座就空着，不补假人。
 *
 * - 只在 ride 阶段画（上座过渡 / 停稳待下 / 离座时不读座位：那几段座位回调按座位号记走位，和下一批同号的人会串）。
 * - 只认登记过的真实座位（cfg.seat / registerSeat），且项目在 SEATED_RIDES 里（逐个核过：座位回调按 slot 分状态、
 *   NPC 只在 ride 阶段读不会串玩家走位）；其余项目照 V1 隐去，免得一批人叠在骨骼最远点上或坐着滑过步行路线。
 * - 座位回调可回写身姿（seats.ts SeatPose）：'walk' / 'stand' 画站立（走位带步态），默认坐姿。
 * - 同座只画一人（座少于 capacity 时 slot 回绕到同座）；贴着镜头的座（玩家第一视角那座）不画。
 * - 身体朝向：座位视线 fwd 的偏航 + 俯仰（视线自带的 ±0.15 rad 低头量不算进身体）；fwd 为零时沿用上一帧偏航。
 * - 坐姿：腿在顶点着色器里折（mesh.ts crowdMaterial，aGait.y < 0 = 坐）；这里只算实例矩阵。
 * - npcWalk 项目的上下座走位按 ride-flow 同一套公式复算（同一走线、同一步速、同一 stageT），与 NPC rider 位姿逐帧一致。
 */
import type * as THREE from 'three'
import { flowGeoExtra, walkLine, walkLineAt, npcBoardMps, NPC_WALK_MPS, NPC_WALK_MAX_MPS, NPC_SIT_S, NPC_STAND_S } from '../play/ride-flow.ts'
import type { WalkAt } from '../play/ride-flow.ts'
import type { SeatCtx, SeatFn, SeatPose } from './seats.ts'

/** 成人髋关节高（= mesh.ts GUEST.hipY；不 import mesh.ts，保持本文件零 DOM 依赖可单测）。 */
export const SEAT_HIP_Y = 0.86
/** 座位眼位到座面（seats.ts 约定：眼 = 座面 + 约 0.75 m）。 */
export const SEAT_EYE_M = 0.75
/** 臀底到髋关节（成人；按身高系数缩）。 */
export const SEAT_BUTT_M = 0.1
/** 髋在眼位后多少（成人）：头略前倾。 */
export const SEAT_BACK_M = 0.06
/** 视线自带的低头 / 抬头量，不算进身体俯仰。 */
export const SEAT_LOOK_DEAD = 0.15

/** 同座判定半径：并排两座眼位最近 ≈ 0.6 m（过山车 / 飞椅 / 轰天雷），0.3 m 内算同一座。 */
export const SEAT_SAME_M = 0.3
/** 离镜头多近的座不画（第一视角眼位 = 座位眼位 + 抬高 ≤ 0.2 m）。 */
export const SEAT_CAM_M = 0.45

/** buf[0..3n) 里有没有离 (x, y, z) 不到 r 的点。 */
export function nearAny(buf: ArrayLike<number>, n: number, x: number, y: number, z: number, r: number): boolean {
  const r2 = r * r
  for (let k = 0; k < n; k++) {
    const dx = buf[k * 3] - x
    const dy = buf[k * 3 + 1] - y
    const dz = buf[k * 3 + 2] - z
    if (dx * dx + dy * dy + dz * dz < r2) return true
  }
  return false
}

/** 站姿眼位离脚底（各座位回调的 STAND_EYE_M / EYE_M 都是 1.6）。 */
export const SEAT_STAND_EYE_M = 1.6

/**
 * 画真人乘客的项目（逐个核过座位回调）。west.journey 起（V2-A 线）座位回调 NPC 分支只给活座位、不碰共用走位 / 发车计时，进表；上下座走位由 npcWalk 画。
 * 不在表里的照 V1 隐去：pacific.bungee（倒挂跳客另由场景乘客画，NPC 再画会叠人）、
 * europe.venice（座位按调用间断判开始、全模块共用一份时钟，只能给玩家用；商店不走排队流程、没有同班 NPC）。
 * mantuoluo.yuelao：V2-RIDEPAX 补画后验收帧里没有同行入镜，统筹拍板先不放出，留在表外。
 * europe.panda 登廊是步行：按 ctx.rideT / slot 各走各的，进 WALK_RIDES 画走姿。
 * V2-RIDEPAX 起整趟步行的游览项目进表（见 TOUR_RIDES）：座位回调是 (rideT, slot) 的纯函数，NPC 读座不碰任何共用状态。
 */
export const SEATED_RIDES: ReadonlySet<string> = new Set([
  'pirate.ship', 'pirate.storm',
  'pacific.coaster', 'pacific.laser', 'pacific.surf',
  'china.spin', 'china.swing', 'china.shenma', 'china.carousel',
  'dream.scream', 'dream.flying',
  'west.htl', 'west.journey',
  'europe.kart',
  'mantuoluo.cruise',
  'europe.panda',
  // V2-RIDEPAX（按优先级逐项进表）
  'dream.castle', 'dream.water', 'mantuoluo.fuman', 'west.castle',
])

/** 乘坐全程是步行的项目：座位回调给站姿眼位（脚底 + SEAT_STAND_EYE_M），默认画走姿带步态。 */
export const WALK_RIDES: ReadonlySet<string> = new Set(['europe.panda', 'dream.castle', 'dream.water', 'mantuoluo.fuman'])

/**
 * V2-RIDEPAX 步行游览项目：座位回调是 (rideT, slot) 的纯函数（多读几次不改任何状态），NPC 读座后按 tourFacing 改朝向 / 身姿：
 * 座位回调的 fwd 是第一视角视线（看殿内金身 / 回望庭院 / 看台上），身体不能跟着它横着走；走位时朝前进方向画走姿，原地候走画站姿不踏步。
 * 熊猫不进表：它的回调按 slot 记放行相位（admissions），多读一次 rideT + Δ 会重置。
 * 梦幻水世界滑槽里坐着滑（回调对 NPC 写 'sit'），坐姿段不改朝向。
 * 西部魔术城堡坐在椅子上看演出（回调写 pose：走进 / 走出 'walk'、入座 'sit'），坐姿段不改朝向。
 */
export const TOUR_RIDES: ReadonlySet<string> = new Set(['dream.castle', 'dream.water', 'mantuoluo.fuman', 'west.castle'])

/** tourFacing：前进方向采样步长（秒）/ 低于这个速度算原地站（m/s）/ 原地站时朝多久后的去向（秒）。 */
export const TOUR_FACE_DT = 0.25
export const TOUR_MOVE_MPS = 0.25
export const TOUR_AHEAD_S = 3

/** 画在座位上的乘坐阶段：V2-A 起上下座过渡也画（seating 走进座位、ride / landed 坐着、unseating 走回站台），不再隐去。 */
export const seatedStage = (stage: string | null | undefined): boolean => stage === 'seating' || stage === 'ride' || stage === 'landed' || stage === 'unseating'

/** 上下座走位时长：同玩家过渡（play/ride-flow blendTime：距离 / 3 m/s，夹在 0.8–5 s）；NPC 落座段只有最短的 0.8 s。 */
export const SEAT_WALK_MPS = 3
export const SEAT_WALK_MIN_S = 0.8
export const SEAT_WALK_MAX_S = 5
/** 座位眼位往下到车厢地板（坐姿眼高 + 座面离地约 0.45 m）：走位进出座位时脚踩这里。 */
export const SEAT_FLOOR_M = SEAT_EYE_M + 0.45

/** 走位进度（0 = 在站台点，1 = 在座位上）：seating 0 → 1（0.8 s），unseating 1 → 0（按距离），其余恒 1。 */
export function seatWalkU(stage: string, stageT: number, dist: number): number {
  if (stage !== 'seating' && stage !== 'unseating') return 1
  const dur = stage === 'seating' ? SEAT_WALK_MIN_S : Math.min(SEAT_WALK_MAX_S, Math.max(SEAT_WALK_MIN_S, dist / SEAT_WALK_MPS))
  const u = Math.min(1, Math.max(0, stageT / dur))
  return stage === 'seating' ? u : 1 - u
}

/** 游客此刻的座位读数（sim.flowSeat）。 */
export interface FlowSeatInfo {
  readonly id: string
  readonly stage: string
  readonly rideT: number
  readonly slot: number
  /** 本阶段已过秒数（上下座走位进度用）。 */
  readonly stageT?: number
  /** 游客流程位置（上座点 / 走向下客点）：上下座走位的站台端。 */
  readonly x?: number
  readonly z?: number
  /** 游客脚离地高（米：loadY 台面等座 / 带高度离座线；缺省 0）。 */
  readonly h?: number
}
/** 可写复用槽（供 sim.flowSeat(i, out) 每帧零分配写入）。 */
export type FlowSeatBuf = { -readonly [K in keyof FlowSeatInfo]: FlowSeatInfo[K] }

/** 项目 id → 座位回调（cfg.seat 优先，其次片区登记）。 */
export type RiderSeatFn = (id: string, t: number, eye: THREE.Vector3, fwd: THREE.Vector3, ctx: SeatCtx & SeatPose) => boolean

export function riderSeats(cfgSeats: ReadonlyMap<string, SeatFn | undefined>, seats: ReadonlyMap<string, SeatFn> | undefined, allow: ReadonlySet<string> = SEATED_RIDES): RiderSeatFn {
  return (id, t, eye, fwd, ctx) => {
    if (!allow.has(id)) return false
    const fn = cfgSeats.get(id) ?? seats?.get(id)
    if (!fn) return false
    fwd.set(0, 0, 0)
    return TOUR_RIDES.has(id) ? tourFacing(fn, t, eye, fwd, ctx) : fn(t, eye, fwd, ctx)
  }
}

/** tourFacing 暂存（首次调用按 eye / fwd 克隆，之后每帧零分配）。 */
let tourA: THREE.Vector3 | null = null
let tourF: THREE.Vector3 | null = null
const tourCtx: { stage: SeatCtx['stage']; rideT: number; slot: number; npc: boolean; pose: NonNullable<SeatPose['pose']> } = { stage: 'ride', rideT: 0, slot: 0, npc: true, pose: 'walk' }

/**
 * V2-RIDEPAX 步行游览 NPC 读座（TOUR_RIDES）：先照常读座位；NPC 且非坐姿时再读 rideT + TOUR_FACE_DT 的位置定前进方向——
 * 走得动（≥ TOUR_MOVE_MPS）身体朝前进方向、画走姿；原地（候走 / 走到头 / 停稳）画站姿，朝 TOUR_AHEAD_S 后的去向（没有去向就取视线的水平分量）。
 * 只改 fwd 与 ctx.pose，不改眼位；回调是纯函数，多读两次不改任何状态。
 */
export function tourFacing(fn: SeatFn, t: number, eye: THREE.Vector3, fwd: THREE.Vector3, ctx: SeatCtx & SeatPose): boolean {
  if (!fn(t, eye, fwd, ctx)) return false
  if (!ctx.npc || (ctx.pose ?? 'sit') === 'sit') return true
  tourA ??= eye.clone()
  tourF ??= fwd.clone()
  tourCtx.stage = ctx.stage
  tourCtx.slot = ctx.slot
  tourCtx.npc = true
  tourCtx.pose = ctx.pose ?? 'walk'
  tourCtx.rideT = ctx.rideT + TOUR_FACE_DT
  let dx = 0
  let dz = 0
  if (ctx.stage === 'ride' && fn(t + TOUR_FACE_DT, tourA, tourF, tourCtx)) {
    dx = tourA.x - eye.x
    dz = tourA.z - eye.z
  }
  const step = TOUR_MOVE_MPS * TOUR_FACE_DT
  if (dx * dx + dz * dz > step * step) {
    fwd.set(dx, 0, dz)
    ctx.pose = 'walk'
    return true
  }
  ctx.pose = 'stand'
  dx = 0
  dz = 0
  tourCtx.stage = 'ride'
  tourCtx.pose = 'walk'
  tourCtx.rideT = ctx.rideT + TOUR_AHEAD_S
  if (ctx.stage !== 'landed' && fn(t + TOUR_AHEAD_S, tourA, tourF, tourCtx)) {
    dx = tourA.x - eye.x
    dz = tourA.z - eye.z
  }
  if (dx * dx + dz * dz > 0.01) fwd.set(dx, 0, dz)
  else fwd.set(fwd.x, 0, fwd.z)
  return true
}

/** 渲染端复用的读座 ctx（npc 恒 true；pose 由座位回调回写）。 */
export interface RiderSeatCtx {
  stage: SeatCtx['stage']
  rideT: number
  slot: number
  npc: boolean
  pose: NonNullable<SeatPose['pose']>
}

/** 模块级暂存对象：npcWalk 与 npcSeatOf 每帧复算零分配。 */
const seatE = { x: 0, y: 0, z: 0 }
const seatF = { x: 0, y: 0, z: 0 }
const walkAt: WalkAt = { x: 0, z: 0, h: 0, dx: 0, dz: -1 }
const npcCtx: RiderSeatCtx = { stage: 'seating', rideT: 0, slot: 0, npc: true, pose: 'sit' }

/**
 * V2 NPC 读真座位（供 flow-session 登记到 flowGeoExtra.npcSeat，零分配）：
 * 调 SeatFn（npc = true），把眼位换算成 NPC 口径位姿（x/z = 座位眼位水平位置，y = 脚离地高，yaw 按水平视线）。
 */
export function npcSeatOf(
  fn: SeatFn,
  id: string,
  ctx: SeatCtx,
  t: number,
  ground: (x: number, z: number) => number,
  eye: THREE.Vector3,
  fwd: THREE.Vector3,
  out: { x: number; y: number; z: number; yaw: number },
): boolean {
  if (!Number.isFinite(t)) return false
  npcCtx.stage = ctx.stage
  npcCtx.rideT = ctx.rideT
  npcCtx.slot = ctx.slot
  npcCtx.npc = true
  npcCtx.pose = WALK_RIDES.has(id) ? 'walk' : 'sit'
  fwd.set(0, 0, 0)
  if (!(TOUR_RIDES.has(id) ? tourFacing(fn, t, eye, fwd, npcCtx) : fn(t, eye, fwd, npcCtx))) return false
  if (!(Number.isFinite(eye.x) && Number.isFinite(eye.y) && Number.isFinite(eye.z))) return false
  const standing = npcCtx.pose !== 'sit'
  const h = eye.y - (standing ? SEAT_STAND_EYE_M : SEAT_FLOOR_M) - ground(eye.x, eye.z)
  if (!Number.isFinite(h)) return false
  out.x = eye.x
  out.y = Math.max(0, h)
  out.z = eye.z
  const f2 = fwd.x * fwd.x + fwd.z * fwd.z
  if (Number.isFinite(f2) && f2 > 1e-8) out.yaw = Math.atan2(-fwd.x, -fwd.z)
  return true
}

/**
 * 读一位游客的座位：不在乘坐阶段（seatedStage）/ 项目没登记座位 / 不在 SEATED_RIDES → false（不画）。
 * 写 eye（园区局部系，同 SeatFn）、fwd 与 ctx.pose。
 * 配了 npcWalk 的项目上下座段按走线复算（与 ride-flow 同公式）；其余项目沿用原 seatWalkU 直线过渡。
 */
export function readRiderSeat(info: FlowSeatInfo | null, resolve: RiderSeatFn | null, t: number, eye: THREE.Vector3, fwd: THREE.Vector3, ctx: RiderSeatCtx, ground?: (x: number, z: number) => number): boolean {
  if (!info || !resolve || !seatedStage(info.stage)) return false
  // 座位回调只认 seating / ride / landed：离座过渡按停稳读座
  ctx.stage = info.stage === 'ride' || info.stage === 'landed' ? info.stage : info.stage === 'unseating' ? 'landed' : 'seating'
  ctx.rideT = info.rideT
  ctx.slot = info.slot
  ctx.npc = true
  ctx.pose = WALK_RIDES.has(info.id) ? 'walk' : 'sit'
  if (!resolve(info.id, t, eye, fwd, ctx)) return false
  // V2-A npcWalk：先拿活座位（已通过 resolve / SEATED_RIDES 判定），再按 stageT 复算走线与坐下 / 起身过渡
  const w = flowGeoExtra.get(info.id)?.npcWalk
  if (w && ground && (info.stage === 'seating' || info.stage === 'unseating')) {
    seatE.x = eye.x
    seatE.y = eye.y
    seatE.z = eye.z
    seatF.x = fwd.x
    seatF.y = fwd.y
    seatF.z = fwd.z
    const st = info.stageT ?? 0
    const t0 = t - st
    if (info.stage === 'seating') {
      const line = walkLine(w.board(info.slot, t0))
      if (line) {
        const rawV = npcBoardMps(line.len, w.left?.(t0) ?? Infinity)
        const v = Number.isFinite(rawV) ? rawV : NPC_WALK_MAX_MPS
        const walkS = line.len / v
        if (st < walkS) {
          walkLineAt(line, st * v, walkAt)
          eye.set(walkAt.x, ground(walkAt.x, walkAt.z) + walkAt.h + SEAT_STAND_EYE_M, walkAt.z)
          fwd.set(walkAt.dx, 0, walkAt.dz)
          ctx.pose = 'walk'
          return true
        }
        const u = Math.min(1, Math.max(0, (st - walkS) / NPC_SIT_S))
        if (u >= 1) {
          eye.set(seatE.x, seatE.y, seatE.z)
          fwd.set(seatF.x, seatF.y, seatF.z)
          ctx.pose = 'sit'
          return true
        }
        walkLineAt(line, line.len, walkAt)
        const sx = walkAt.x
        const sy = ground(sx, walkAt.z) + walkAt.h + SEAT_STAND_EYE_M
        const sz = walkAt.z
        const k = u * u * (3 - 2 * u)
        eye.set(sx + (seatE.x - sx) * k, sy + (seatE.y - sy) * k, sz + (seatE.z - sz) * k)
        const fx = walkAt.dx * (1 - k) + seatF.x * k
        const fy = seatF.y * k
        const fz = walkAt.dz * (1 - k) + seatF.z * k
        if (fx * fx + fy * fy + fz * fz > 1e-8) fwd.set(fx, fy, fz)
        else fwd.set(seatF.x, seatF.y, seatF.z)
        ctx.pose = k < 0.5 ? 'stand' : 'sit'
        return true
      }
    } else {
      const line = walkLine(w.unseat(info.slot, t0))
      if (line) {
        if (st < NPC_STAND_S) {
          const u = Math.min(1, Math.max(0, st / NPC_STAND_S))
          const k = u * u * (3 - 2 * u)
          walkLineAt(line, 0, walkAt)
          const ex = walkAt.x
          const ey = ground(ex, walkAt.z) + walkAt.h + SEAT_STAND_EYE_M
          const ez = walkAt.z
          eye.set(seatE.x + (ex - seatE.x) * k, seatE.y + (ey - seatE.y) * k, seatE.z + (ez - seatE.z) * k)
          const fx = seatF.x * (1 - k) + walkAt.dx * k
          const fy = seatF.y * (1 - k)
          const fz = seatF.z * (1 - k) + walkAt.dz * k
          if (fx * fx + fy * fy + fz * fz > 1e-8) fwd.set(fx, fy, fz)
          else if (k < 0.5) fwd.set(seatF.x, seatF.y, seatF.z)
          else fwd.set(walkAt.dx, 0, walkAt.dz)
          ctx.pose = k < 0.5 ? 'sit' : 'stand'
          return true
        }
        walkLineAt(line, Math.min(line.len, (st - NPC_STAND_S) * NPC_WALK_MPS), walkAt)
        eye.set(walkAt.x, ground(walkAt.x, walkAt.z) + walkAt.h + SEAT_STAND_EYE_M, walkAt.z)
        fwd.set(walkAt.dx, 0, walkAt.dz)
        ctx.pose = 'walk'
        return true
      }
    }
  }
  if (!ground || info.x === undefined || info.z === undefined) return true
  if (ctx.pose !== 'sit') {
    // V2-RIDEPAX 步行游览：上下座过渡画在 sim 流程位置（sim 的 NPC 从上客点直线走到座位起点 / 从终点走向出口，与玩家过渡同一条直线），
    // 不直接画在座位上（座位起点离上客点几米到十几米，会一帧跳过去）；熊猫上下座点 = 闸口，画法不变
    if (!TOUR_RIDES.has(info.id) || (info.stage !== 'seating' && info.stage !== 'unseating')) return true
    const px = info.x
    const pz = info.z
    const dx = eye.x - px
    const dz = eye.z - pz
    const away = dx * dx + dz * dz > 1e-4
    eye.set(px, ground(px, pz) + (info.h ?? 0) + SEAT_STAND_EYE_M, pz)
    if (away) {
      const s = info.stage === 'seating' ? 1 : -1
      fwd.set(dx * s, 0, dz * s)
    }
    ctx.pose = away ? 'walk' : 'stand'
    return true
  }
  const px = info.x
  const pz = info.z
  const dx = eye.x - px
  const dz = eye.z - pz
  const u = seatWalkU(info.stage, info.stageT ?? 0, Math.hypot(dx, dz))
  if (u >= 1) return true
  const k = u * u * (3 - 2 * u)
  const py = ground(px, pz) + (info.h ?? 0)
  const fy = py + (eye.y - SEAT_FLOOR_M - py) * k
  eye.set(px + dx * k, fy + SEAT_STAND_EYE_M, pz + dz * k)
  const s = info.stage === 'seating' ? 1 : -1
  fwd.set(dx * s, 0, dz * s)
  ctx.pose = 'walk'
  return true
}

/**
 * 坐姿实例矩阵（列主序写 out[o..o+15]）：T · Ry(yaw) · Rx(−pitch) · S(k)。
 * s = 身高系数（1 = GUEST 成人基准），k = 几何缩放（烘焙模板已含主城身高时 ≠ s）。
 * 返回本帧用的偏航（fwd 为零时 = prevYaw）。
 */
export function seatedMatrix(out: Float32Array | number[], o: number, eye: { x: number; y: number; z: number }, fwd: { x: number; y: number; z: number }, s: number, k: number, prevYaw: number): number {
  const fh = Math.hypot(fwd.x, fwd.z)
  let yaw = prevYaw
  let p = 0
  if (fh > 1e-4) {
    yaw = Math.atan2(fwd.x, fwd.z)
    p = Math.atan2(fwd.y, fh)
  } else if (Math.abs(fwd.y) > 1e-4) {
    p = fwd.y > 0 ? Math.PI / 2 : -Math.PI / 2
  }
  const pb = Math.sign(p) * Math.max(0, Math.abs(p) - SEAT_LOOK_DEAD)
  const cy = Math.cos(yaw)
  const sy = Math.sin(yaw)
  const cp = Math.cos(pb)
  const sp = Math.sin(pb)
  // 列：x = (cy, 0, −sy)，y（身体上）= (−sy·sp, cp, −cy·sp)，z（身体前）= (sy·cp, sp, cy·cp)
  const ux = -sy * sp
  const uy = cp
  const uz = -cy * sp
  const fx = sy * cp
  const fy = sp
  const fz = cy * cp
  const up = -SEAT_EYE_M + SEAT_BUTT_M * s - SEAT_HIP_Y * s
  const back = -SEAT_BACK_M * s
  out[o] = cy * k
  out[o + 1] = 0
  out[o + 2] = -sy * k
  out[o + 3] = 0
  out[o + 4] = ux * k
  out[o + 5] = uy * k
  out[o + 6] = uz * k
  out[o + 7] = 0
  out[o + 8] = fx * k
  out[o + 9] = fy * k
  out[o + 10] = fz * k
  out[o + 11] = 0
  out[o + 12] = eye.x + ux * up + fx * back
  out[o + 13] = eye.y + uy * up + fy * back
  out[o + 14] = eye.z + uz * up + fz * back
  out[o + 15] = 1
  return yaw
}

/** 中圈色块（无腿）坐着：在坐姿矩阵基础上把身体纵向压到 SEAT_MID_KY，脚底抬到座面。 */
export const SEAT_MID_KY = 0.62
export function seatedMidMatrix(out: Float32Array | number[], o: number, eye: { x: number; y: number; z: number }, fwd: { x: number; y: number; z: number }, s: number, prevYaw: number): number {
  const yaw = seatedMatrix(out, o, eye, fwd, s, s, prevYaw)
  // 原点（脚底）抬到臀底：沿身体上方向 + 髋高 − 臀底
  const lift = (SEAT_HIP_Y - SEAT_BUTT_M) * s
  const ux = out[o + 4] / s
  const uy = out[o + 5] / s
  const uz = out[o + 6] / s
  out[o + 12] += ux * lift
  out[o + 13] += uy * lift
  out[o + 14] += uz * lift
  for (const c of [4, 5, 6]) out[o + c] *= SEAT_MID_KY
  return yaw
}

// ── V2 同舱画全（12-05 seatx）：玩家同班同舱 / 近旁的乘客先拿近模名额 ─────────────────────

/** 近旁半径（米，座位眼位到玩家脚底的水平距离）：玩家这一班里离玩家这么近的乘客（同舱、邻舱、前后节）先画。 */
export const CREW_M = 8
/**
 * 玩家在车上的判据（米）：离玩家脚底最近的在座同班乘客座位 ≤ CREW_ON_M（画舫排距 2.2 m、斜对座 2.9 m，再留脚底到座位眼位的偏差）。
 * 更远 = 玩家还没走到座上 / 已先下车站到站台外 / 退队在栏杆外看，这一班不先画任何人（不乘坐时近模名额与改前逐一相同）。
 */
export const CREW_ON_M = 3.5

/** 同班名单（ride-groups RideBatch 的只读子集）。 */
export interface CrewBatch {
  readonly layout: { readonly car: number }
  readonly seats: readonly { readonly seat: number; readonly kind: string; readonly id: number }[]
}

/** 一位入选乘客：游客下标 / 是否同节车厢 / 离玩家眼位距离平方。 */
export interface CrewPick {
  id: number
  car: boolean
  d2: number
}

/** 名单上这位游客还在本项目、本座号上（离开本班 = 不再是这班的人）。 */
const onBatch = (info: FlowSeatInfo | null, rideId: string, seat: number): info is FlowSeatInfo => !!info && info.id === rideId && info.slot === seat

/**
 * 玩家同班同舱 / 近旁的流程乘客（人群渲染先给他们发近模名额，再轮到园里的行人）。
 * - flowSeat：游客此刻的座位读数（sim.flowSeat）；seatAt(info, id)：读座眼位（同 readRiderSeat，失败 = null，返回值读完即弃）。
 *   只读名单上在座阶段（seatedStage）的乘客，和人群主循环读座同一口径，不替玩家读座（不少项目的座位回调按首位读者校准班次时钟）。
 * - 玩家在车上才有人入选，否则 0：aboard = 调用方确知玩家坐在这个项目上（人流会话给的）；
 *   不知道时按「最近的坐稳（ride / landed）同班乘客 ≤ CREW_ON_M」推断。
 * - 入选：座位眼位离玩家脚底 (px, pz) 水平 ≤ CREW_M（玩家坐在车上 / 船上时同舱、邻舱都在这个圈里）；
 *   同节车厢（layout.car）在前，再由近到远；视锥外的也在单里，由调用方剔。
 * 返回 -1 = 这一班已散（名单上没人还在本项目本座号，调用方记过期、不再读座）；0 = 没人在座 / 玩家不在车上；
 * n > 0 = 入选人数（写进 out[0..n)，out 里的对象按下标复用）。
 */
export function pickCrew(
  rideId: string,
  batch: CrewBatch,
  flowSeat: (i: number) => FlowSeatInfo | null,
  seatAt: (info: FlowSeatInfo, id: number) => { readonly x: number; readonly y: number; readonly z: number } | null,
  px: number,
  pz: number,
  out: CrewPick[],
  aboard = false,
): number {
  let ps = -1
  for (const s of batch.seats) if (s.kind === 'player') ps = s.seat
  if (ps < 0) return -1
  const car = Math.max(1, Math.floor(batch.layout.car))
  const myCar = Math.floor(ps / car)
  let alive = false
  let n = 0
  let near = Infinity
  for (const s of batch.seats) {
    if (s.kind !== 'npc') continue
    const info = flowSeat(s.id)
    if (!onBatch(info, rideId, s.seat)) continue
    alive = true
    if (!seatedStage(info.stage)) continue
    const e = seatAt(info, s.id)
    if (!e) continue
    const d2 = (e.x - px) ** 2 + (e.z - pz) ** 2
    // 在车上的证据只认坐稳的座（上下座过渡的眼位插在站台走位上，玩家站台边候车 / 下车也会挨着）
    if (d2 < near && (info.stage === 'ride' || info.stage === 'landed')) near = d2
    if (d2 > CREW_M * CREW_M) continue
    const o = out[n] ?? (out[n] = { id: 0, car: false, d2: 0 })
    o.id = s.id
    o.car = Math.floor(s.seat / car) === myCar
    o.d2 = d2
    n++
  }
  if (!alive) return -1
  if (!aboard && near > CREW_ON_M * CREW_ON_M) return 0
  // 插入排序（≤ 一班人数）：同舱在前，再由近到远
  for (let i = 1; i < n; i++) {
    const o = out[i]
    let j = i - 1
    while (j >= 0 && (out[j].car === o.car ? out[j].d2 > o.d2 : o.car)) {
      out[j + 1] = out[j]
      j--
    }
    out[j + 1] = o
  }
  return n
}

/**
 * 近模名额判定（crowd.ts 每帧共用一套计数）：used = 本帧已发近模数，cap = 行人名额（压力 / 峰值档会收），
 * size = 实例容量（LIFE_DRAW.near），lent / seatX = 座上乘客已借 / 可借。
 * - walk：园里的人，名额内才画近模；
 * - seat：座上的人，名额满了再按 seatX 借位（不超实例容量）；
 * - crew：玩家同班同舱 / 近旁的乘客（pickCrew），只受实例容量限——他们先发，行人的名额相应少几个。
 * 返回 0 = 不画近模，1 = 名额内，2 = 借位（调用方 lent + 1）。
 */
export function nearAdmit(kind: 'walk' | 'seat' | 'crew', used: number, cap: number, size: number, lent: number, seatX: number): 0 | 1 | 2 {
  if (kind === 'crew') return used < size ? 1 : 0
  if (used < cap) return 1
  if (kind === 'walk' || lent >= seatX || used >= size) return 0
  return 2
}
