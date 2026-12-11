/**
 * 飞艇冲浪调度（12-10 重做）：3 条船同一条乘坐时钟（园区 uTime）连续循环，有没有人坐都在跑，谁也不冻住。
 *
 * - 船位姿：timing.ts 时间轴 + 片区水道（boats.ts surfPose），外加码头 / 漂流段轻晃、击水瞬间船头上扬回落。
 * - 玩家：flow.playerMoving 按流程段答「船停着 / 在开」：上座点有船在可上座窗 → 记下这条船、可以坐；
 *   坐好等它离港（ride-start）→ 回到码头停稳（ride-end）→ 1.5 s 后自动离座。
 * - NPC：rideMovingHook 按座位号记船号（sim 每帧每座位问一次），同一套「停着 / 在开」；钩子里不分配对象。
 * - 座位：4 排 × 4 座，座位号行优先（boat.ts surfSeatEye），眼位与视线直接取船矩阵（乘坐相机自带平滑）。
 */
import * as THREE from 'three'
import type {SeatFn} from '../../life/seats.ts'
import type {RideMovingFn} from '../../play/ride-flow.ts'
import {SURF_LOOK, SURF_SEATS, surfSeatEye} from './boat.ts'
import {
  SURF_BOARD_FROM,
  SURF_BOARD_TO,
  SURF_BOATS,
  SURF_CYCLE,
  SURF_DWELL,
  SURF_GAP,
  SURF_T,
  surfDocked,
  surfU,
} from './timing.ts'

/** 水道位姿：乘坐时钟 t、船号 → 船局部系（原点槽心，+z 船头）。 */
type PoseFn = (t: number, boat: number, out: THREE.Matrix4) => void

/** NPC 座位号多久没被问就忘掉它的船（秒）：乘完离座后下一班同号的人重新挑船。 */
const SLOT_FORGET_S = 4
/** NPC 上座窗比玩家早关 1 s（上座走位 + 坐稳要时间）。 */
const NPC_BOARD_TO = SURF_BOARD_TO - 1

/** 模块级现场（flow.playerMoving 是静态配置，读这里）：t = 最近一次乘坐时钟；boat = 玩家这一趟的船（-1 = 没定）。 */
export const surfLive: {t: number; boat: number; api: SurfDispatch | null} = {t: Number.NaN, boat: -1, api: null}

export interface SurfDispatch {
  /** 船体位姿（片区 partRig 与座位共用）。 */
  boatPose(t: number, boat: number, out: THREE.Matrix4): void
  readonly seat: SeatFn
  /** NPC 上下船钩子（index mount 时挂 rideMovingHook）。 */
  readonly npcMoving: RideMovingFn
  /** 此刻能上的船（-1 = 没有）。 */
  boardable(t: number, late?: number): number
  /** 此刻停在码头的船（-1 = 没有）。 */
  docked(t: number): number
  /** 船 b 在 t 时刻离码头最近的一次离港时刻（≤ t）。 */
  departedAt(t: number, b: number): number
  /** 最近一条有 NPC 坐着的船被问到的时刻（场景乘客 / 统计用）。 */
  readonly boatAsk: Float64Array
}

const TMP = new THREE.Matrix4()
const BOB = new THREE.Matrix4()
const HEAVE = new THREE.Matrix4()
/** 船身晃动：x = 俯仰（正 = 船头下压）、z = 侧倾。 */
const EUL = new THREE.Euler(0, 0, 0, 'YXZ')

/** 片区调 surfDispatch(pose) 拿一份；最新一份同时挂到 surfLive.api（插件读）。 */
export function surfDispatch(pose: PoseFn): SurfDispatch {
  const slotBoat = new Int8Array(SURF_SEATS).fill(-1)
  const slotAsk = new Float64Array(SURF_SEATS).fill(Number.NEGATIVE_INFINITY)
  const boatAsk = new Float64Array(SURF_BOATS).fill(Number.NEGATIVE_INFINITY)
  const m = new THREE.Matrix4()

  function boatPose(t: number, boat: number, out: THREE.Matrix4): void {
    pose(t, boat, out)
    const u = surfU(t, boat)
    // 码头 / 漂流段水面轻晃；击水后船头上扬再回落（链条坡、俯冲段在槽里，不晃）
    let heave = 0
    let pitch = 0
    let roll = 0
    const ph = t * 1.7 + boat * 2.1
    if (u < SURF_T.out || u >= SURF_T.calm) {
      const k = u < SURF_T.out ? 0.6 : Math.min(1, (u - SURF_T.calm) / 2)
      heave = 0.025 * k * Math.sin(ph)
      roll = 0.018 * k * Math.sin(ph * 0.73 + 1.1)
      pitch = 0.012 * k * Math.sin(ph * 0.61 + 0.4)
    }
    const tau = u - SURF_T.splash
    if (tau >= 0 && tau < 1.6) {
      // 先扎头 0.35 s，再抬头回落（1.6 s 内衰减）
      if (tau < 0.35) pitch -= 0.09 * Math.sin((tau / 0.35) * Math.PI)
      if (tau > 0.3) pitch += 0.11 * Math.exp(-2.4 * (tau - 0.3)) * Math.sin(4.2 * (tau - 0.3))
      heave += -0.12 * Math.exp(-3 * tau) * Math.sin(tau * 9)
    }
    if (heave !== 0 || pitch !== 0 || roll !== 0)
      out.multiply(BOB.makeRotationFromEuler(EUL.set(-pitch, 0, roll))).multiply(HEAVE.makeTranslation(0, heave, 0))
  }

  function boardable(t: number, late = 0): number {
    for (let b = 0; b < SURF_BOATS; b++) {
      const u = surfU(t, b)
      if (u >= SURF_BOARD_FROM && u <= SURF_BOARD_TO - late) return b
    }
    return -1
  }

  function docked(t: number): number {
    for (let b = 0; b < SURF_BOATS; b++) if (surfDocked(surfU(t, b))) return b
    return -1
  }

  const departedAt = (t: number, b: number): number => t - ((surfU(t, b) - SURF_DWELL + SURF_CYCLE) % SURF_CYCLE)

  /** 下一条进港的船（码头空着时座位读它）。 */
  function nextIn(t: number): number {
    let best = 0
    let bu = -1
    for (let b = 0; b < SURF_BOATS; b++) {
      const u = surfU(t, b)
      if (u > bu) {
        bu = u
        best = b
      }
    }
    return best
  }

  const norm = (slot: number): number => ((Math.floor(slot) % SURF_SEATS) + SURF_SEATS) % SURF_SEATS

  const npcMoving: RideMovingFn = (slot, t) => {
    if (!Number.isFinite(slot) || !Number.isFinite(t)) return null
    const k = norm(slot)
    surfLive.t = t
    let b = slotBoat[k]
    if (b >= 0 && (t - slotAsk[k] > SLOT_FORGET_S || t < slotAsk[k])) b = -1
    slotAsk[k] = t
    if (b < 0) {
      b = boardable(t, SURF_BOARD_TO - NPC_BOARD_TO)
      slotBoat[k] = b
      if (b < 0) return true
    }
    boatAsk[b] = t
    return !surfDocked(surfU(t, b))
  }

  /** 这一次读座位用哪条船：玩家 = 流程记的船；NPC = 座位号记的船；都没有 = 按开船时刻 / 码头推。 */
  function boatFor(t: number, npc: boolean, slot: number, stage: string | undefined, rideT: number): number {
    if (!npc && surfLive.boat >= 0) return surfLive.boat
    if (npc) {
      const k = norm(slot)
      const b = slotBoat[k]
      if (b >= 0 && t - slotAsk[k] <= SLOT_FORGET_S) return b
    }
    if (stage === 'ride' && Number.isFinite(rideT)) {
      // 开船时刻 ≈ t − rideT：找那时刚离港的船
      const n = Math.round((t - rideT - SURF_DWELL) / SURF_GAP)
      return ((n % SURF_BOATS) + SURF_BOATS) % SURF_BOATS
    }
    const d = docked(t)
    return d >= 0 ? d : nextIn(t)
  }

  const seat: SeatFn = (t, out, fwd, ctx) => {
    if (!Number.isFinite(t)) return false
    surfLive.t = t
    const b = boatFor(t, ctx?.npc === true, ctx?.slot ?? 0, ctx?.stage, ctx?.rideT ?? Number.NaN)
    boatPose(t, b, m)
    surfSeatEye(norm(ctx?.slot ?? 0), out).applyMatrix4(m)
    fwd.set(SURF_LOOK[0], SURF_LOOK[1], SURF_LOOK[2]).normalize().transformDirection(m)
    return true
  }

  const api: SurfDispatch = {boatPose, seat, npcMoving, boardable, docked, departedAt, boatAsk}
  surfLive.api = api
  return api
}

/**
 * 玩家流程（flow.playerMoving）：true = 船在开（不能上座、坐着的不下）/ false = 停稳（可上座 / 到站下）/ null = 照公共周期。
 * gate 段不管（过闸走到上座点要几秒，到点再挑船）。
 */
export function surfPlayerMoving(stage: string): boolean | null {
  const api = surfLive.api
  const t = surfLive.t
  if (!api || !Number.isFinite(t)) return null
  if (stage === 'load') {
    const b = api.boardable(t)
    if (b >= 0) {
      surfLive.boat = b
      return false
    }
    surfLive.boat = -1
    return true
  }
  if (stage === 'seating' || stage === 'ride' || stage === 'landed') {
    if (surfLive.boat < 0) surfLive.boat = api.docked(t)
    if (surfLive.boat < 0) return null
    return !surfDocked(surfU(t, surfLive.boat))
  }
  if (stage === 'idle' || stage === 'queue' || stage === 'exit') surfLive.boat = -1
  return null
}

/** 船 b 的船心此刻的位置（园区局部），没建好返回 null。 */
export function surfBoatAt(t: number, b: number, out: THREE.Vector3): THREE.Vector3 | null {
  const api = surfLive.api
  if (!api) return null
  api.boatPose(t, b, TMP)
  return out.setFromMatrixPosition(TMP)
}

/** 座位 slot 在船 b 上的眼位（园区局部）。 */
export function surfEyeAt(
  t: number,
  b: number,
  slot: number,
  out: THREE.Vector3,
  fwd?: THREE.Vector3,
): THREE.Vector3 | null {
  const api = surfLive.api
  if (!api) return null
  api.boatPose(t, b, TMP)
  surfSeatEye(slot, out).applyMatrix4(TMP)
  if (fwd) fwd.set(SURF_LOOK[0], SURF_LOOK[1], SURF_LOOK[2]).normalize().transformDirection(TMP)
  return out
}

/** 船 b 的船体矩阵（园区局部）。 */
export function surfBoatMatrix(t: number, b: number, out: THREE.Matrix4): THREE.Matrix4 | null {
  const api = surfLive.api
  if (!api) return null
  api.boatPose(t, b, out)
  return out
}
