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
 */
import type * as THREE from 'three'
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
 * 画真人乘客的项目（逐个核过座位回调）。不在表里的照 V1 隐去：
 * west.journey（共用一份走位与发车计时）、dream.castle / west.castle / mantuoluo.fuman / mantuoluo.yuelao / dream.water（整趟步行）、
 * pacific.bungee（倒挂跳客另由场景乘客画，NPC 再画会叠人）、europe.venice（座位按调用间断判开始、全模块共用一份时钟，只能给玩家用）。
 * europe.panda 登廊是步行：按 ctx.rideT / slot 各走各的，进 WALK_RIDES 画走姿。
 */
export const SEATED_RIDES: ReadonlySet<string> = new Set([
  'pirate.ship', 'pirate.storm',
  'pacific.coaster', 'pacific.laser', 'pacific.surf',
  'china.spin', 'china.swing', 'china.shenma', 'china.carousel',
  'dream.scream', 'dream.flying',
  'west.htl',
  'europe.kart',
  'mantuoluo.cruise',
  'europe.panda',
])

/** 乘坐全程是步行的项目：座位回调给站姿眼位（脚底 + SEAT_STAND_EYE_M），默认画走姿带步态。 */
export const WALK_RIDES: ReadonlySet<string> = new Set(['europe.panda'])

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
}

/** 项目 id → 座位回调（cfg.seat 优先，其次片区登记）。 */
export type RiderSeatFn = (id: string, t: number, eye: THREE.Vector3, fwd: THREE.Vector3, ctx: SeatCtx & SeatPose) => boolean

export function riderSeats(cfgSeats: ReadonlyMap<string, SeatFn | undefined>, seats: ReadonlyMap<string, SeatFn> | undefined, allow: ReadonlySet<string> = SEATED_RIDES): RiderSeatFn {
  return (id, t, eye, fwd, ctx) => {
    if (!allow.has(id)) return false
    const fn = cfgSeats.get(id) ?? seats?.get(id)
    if (!fn) return false
    fwd.set(0, 0, 0)
    return fn(t, eye, fwd, ctx)
  }
}

/** 渲染端复用的读座 ctx（npc 恒 true；pose 由座位回调回写）。 */
export interface RiderSeatCtx {
  stage: SeatCtx['stage']
  rideT: number
  slot: number
  npc: boolean
  pose: NonNullable<SeatPose['pose']>
}

/**
 * 读一位游客的座位：不在乘坐阶段（seatedStage）/ 项目没登记座位 / 不在 SEATED_RIDES → false（不画）。
 * 写 eye（园区局部系，同 SeatFn）、fwd 与 ctx.pose。
 * 上下座过渡（给了 ground 与 info.x / z）：座位回调报坐姿时，按 seatWalkU 在站台点与座前地板之间走位，
 * 写站姿眼位（脚底 + SEAT_STAND_EYE_M）、朝走向、pose = 'walk'。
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
  if (ctx.pose !== 'sit' || !ground || info.x === undefined || info.z === undefined) return true
  const px = info.x
  const pz = info.z
  const dx = eye.x - px
  const dz = eye.z - pz
  const u = seatWalkU(info.stage, info.stageT ?? 0, Math.hypot(dx, dz))
  if (u >= 1) return true
  const k = u * u * (3 - 2 * u)
  const py = ground(px, pz)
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
