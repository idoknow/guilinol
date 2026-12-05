import type { DrinksCupSlot } from '../shop/anchors.ts'
import type { DrinksStaffAnchors } from './anchors.ts'
import type { CraftBenchSnapshot, CraftStage } from './craft.ts'

/**
 * 打工走位（IDOK-947）：每道工序对应一个真实工位站点，人物必须走到站点才能操作。
 *
 * 坐标全部是 shop-local 米制；`faceYaw` 按 shop-local 计：0 = 朝 +Z（面向顾客 / 前台），π = 朝 −Z（面向后场备料吧台）。
 * 到位后镜头连同人物转到 `faceYaw`（镜头在人物身后）。
 */
export type StaffWorkSpotId =
  | 'order_desk'
  | 'topping_station'
  | 'tea_milk_station'
  | 'shake_station'
  | 'ice_cream_station'
  | 'seal_station'
  | 'pickup_counter'

export interface StaffWorkSpot {
  readonly id: StaffWorkSpotId
  /** 工位中文名（HUD「走向 xx」）。 */
  readonly label: string
  /** 站立点。 */
  readonly x: number
  readonly z: number
  readonly faceYaw: number
  /** 本站点放杯的台面位（接单站点没有杯）。 */
  readonly cupSlot: DrinksCupSlot | null
}

/** 后场备料吧台前沿 z = −2.96，玩家胶囊半径 0.34 m：站在 −2.5 留 12 cm 余量，伸手够得到杯位。 */
export const STAFF_BACK_BAR_STAND_Z = -2.5
/** 前台收银 / 取餐台内沿 z = −0.75（后场边界）：站在 −1.1。 */
export const STAFF_FRONT_COUNTER_STAND_Z = -1.1
/**
 * 前台工位朝向：斜 45° 朝向店堂中央的顾客区，而不是正对台面。
 * 镜头始终在人物身后；正对前台（0）时镜头碰撞射线擦着台面只剩 1.4 m，斜 45° 时退到 4.1–4.4 m 能同时看到人物和顾客
 * （SwiftShader 实测，收银台 x = −1.45 与取餐台 x = 2.35 两处一致）。
 */
export const STAFF_TILL_FACE_YAW = Math.PI / 4
export const STAFF_PICKUP_FACE_YAW = -Math.PI / 4
/** 到位半径：进入即可操作。 */
export const STAFF_SPOT_ARRIVE_M = 0.32
/** 离位半径：超出才判定离开工位（滞回，防止贴边来回闪）。 */
export const STAFF_SPOT_LEAVE_M = 0.7
/** 走位超时：卡住（被 NPC / 碰撞挡住）超过这个时间直接判定到位，绝不把玩家卡死在半路。 */
export const STAFF_TRAVEL_TIMEOUT_SEC = 6

export const STAFF_PHASES = ['接单', '取料', '制作', '出杯', '交付'] as const

/** 工序 → 玩家看到的五段流程序号（制作 = 注液 + 摇/点缀）。 */
export function staffPhaseIndex(stage: CraftStage): number {
  if (stage === 'accept') return 0
  if (stage === 'prep') return 1
  if (stage === 'pour' || stage === 'finish') return 2
  if (stage === 'seal') return 3
  return 4
}

function backSpot(id: StaffWorkSpotId, label: string, slot: DrinksCupSlot): StaffWorkSpot {
  return { id, label, x: slot.x, z: STAFF_BACK_BAR_STAND_Z, faceYaw: Math.PI, cupSlot: slot }
}

/** 当前工序要求人物站到哪个工位。 */
export function resolveStaffWorkSpot(anchors: DrinksStaffAnchors, bench: Pick<CraftBenchSnapshot, 'stage' | 'recipe'>): StaffWorkSpot {
  const { stage, recipe } = bench
  if (stage === 'accept') {
    return {
      id: 'order_desk',
      label: '收银台',
      x: anchors.orderDesk.x,
      z: STAFF_FRONT_COUNTER_STAND_Z,
      faceYaw: STAFF_TILL_FACE_YAW,
      cupSlot: null,
    }
  }
  if (stage === 'prep') return backSpot('topping_station', '加料台', anchors.toppingStation.cupSlot)
  if (stage === 'pour') {
    return recipe.pour.mode === 'soft_serve'
      ? backSpot('ice_cream_station', '冰淇淋机', anchors.iceCreamStation.cupSlot)
      : backSpot('tea_milk_station', '茶奶台', anchors.teaMilkStation.cupSlot)
  }
  if (stage === 'finish') {
    if (recipe.finish.kind === 'shake') return backSpot('shake_station', '摇杯台', anchors.shakeStation.cupSlot)
    if (recipe.finish.icon === 'softserve') return backSpot('ice_cream_station', '冰淇淋机', anchors.iceCreamStation.cupSlot)
    return backSpot('tea_milk_station', '茶奶台', anchors.teaMilkStation.cupSlot)
  }
  if (stage === 'seal') return backSpot('seal_station', '封口机', anchors.sealStation.cupSlot)
  return {
    id: 'pickup_counter',
    label: '取餐台',
    x: anchors.pickupCounter.x,
    z: STAFF_FRONT_COUNTER_STAND_Z,
    faceYaw: STAFF_PICKUP_FACE_YAW,
    cupSlot: anchors.pickupCupSlot,
  }
}

export interface StaffTravelState {
  readonly spot: StaffWorkSpot
  /** 人物在站点上，可以操作。 */
  readonly atSpot: boolean
  /** 本段走位已用时间（到位后归零）。 */
  readonly travelSec: number
  /** 距站点水平距离（m）。 */
  readonly distanceM: number
  /** 本段走位起点（用于判断手里是否端着杯：接单之后、到位之前）。 */
  readonly fromSpotId: StaffWorkSpotId | null
}

/**
 * 走位到位判定（纯状态，零 DOM / Three.js）：
 * - 站点切换时重新判定；距离 ≤ {@link STAFF_SPOT_ARRIVE_M} 到位，到位后超出 {@link STAFF_SPOT_LEAVE_M} 才算离开；
 * - 走位超过 {@link STAFF_TRAVEL_TIMEOUT_SEC} 强制到位。
 */
export class StaffStationPresence {
  private spot: StaffWorkSpot | null = null
  private fromSpotId: StaffWorkSpotId | null = null
  private atSpot = false
  private travelSec = 0
  private distanceM = Infinity
  private forced = false

  reset(): void {
    this.spot = null
    this.fromSpotId = null
    this.atSpot = false
    this.travelSec = 0
    this.distanceM = Infinity
    this.forced = false
  }

  /** 返回值 `arrived` = 本次调用从「走位中」变为「到位」。 */
  update(spot: StaffWorkSpot, playerX: number, playerZ: number, dtSec: number): { arrived: boolean } {
    if (!this.spot || this.spot.id !== spot.id) {
      this.fromSpotId = this.spot ? this.spot.id : null
      this.spot = spot
      this.atSpot = false
      this.forced = false
      this.travelSec = 0
    } else {
      this.spot = spot
    }
    const d = Math.hypot(playerX - spot.x, playerZ - spot.z)
    this.distanceM = Number.isFinite(d) ? d : Infinity
    const was = this.atSpot
    if (this.atSpot) {
      if (!this.forced && this.distanceM > STAFF_SPOT_LEAVE_M) {
        this.atSpot = false
        this.travelSec = 0
      }
    } else {
      this.travelSec += Math.max(0, Number.isFinite(dtSec) ? dtSec : 0)
      if (this.distanceM <= STAFF_SPOT_ARRIVE_M) {
        this.atSpot = true
      } else if (this.travelSec >= STAFF_TRAVEL_TIMEOUT_SEC) {
        this.atSpot = true
        this.forced = true
      }
    }
    if (this.atSpot) this.travelSec = 0
    return { arrived: !was && this.atSpot }
  }

  /** 无走位驱动时（单元测试 / 探针）直接判定到位。 */
  forceArrive(spot: StaffWorkSpot): void {
    if (!this.spot || this.spot.id !== spot.id) this.fromSpotId = this.spot?.id ?? null
    this.spot = spot
    this.atSpot = true
    this.forced = true
    this.travelSec = 0
  }

  getState(): StaffTravelState | null {
    if (!this.spot) return null
    return {
      spot: this.spot,
      atSpot: this.atSpot,
      travelSec: Math.round(this.travelSec * 100) / 100,
      distanceM: Number.isFinite(this.distanceM) ? Math.round(this.distanceM * 100) / 100 : -1,
      fromSpotId: this.fromSpotId,
    }
  }
}
