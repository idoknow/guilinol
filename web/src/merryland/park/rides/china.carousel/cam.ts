/**
 * 旋转木马（china.carousel）环绕镜头首选方位（V2-CAMFIX 第二段 B）。
 *
 * 原无首选角 = 世界系定向、臂长缺省 6 m：转盘一转（3.2 rpm），吊臂就从座后甩到盘外 r 7.8 的 8 根朱红承重柱之间，
 * 双档环绕帧朱红柱占 1/5–1/4。改为吊在座位「内前侧」：从骑手指向转盘心、再向前进方向偏 skew，臂长 CAROUSEL_ORBIT_M。
 * 镜头在柱圈里面朝外拍人，朱红柱只在人身后远景里。skew 按座半径定：外圈 / 中圈用 CAROUSEL_ORBIT_SKEW，
 * 内圈（r 3.3）加大到镜头水平落点恰在 CAROUSEL_CAM_MIN_R（镜柱芯 r 1.75 外、内圈金杆 r 3.3 内）。
 * 座位位置与 lands/china/rides.ts 座位回调同式（座表 carouselSeatSpots、转角 carouselState、place ry = 0）。
 */
import { carouselSeatSpots } from '../../lands/china/rides.ts'
import { carouselState } from '../../lands/china/spec.ts'
import { carouselSlotSwap } from './game.ts'

/** 环绕臂长（米）。 */
export const CAROUSEL_ORBIT_M = 2.8
/** 内侧吊臂向前进方向偏的最小角（rad）：看到骑手侧前脸，不正对后脑。 */
export const CAROUSEL_ORBIT_SKEW = 0.45
/** 镜头水平落点离转盘心的下限（米）：镜柱芯雕花板在 r ≤ 1.7。 */
export const CAROUSEL_CAM_MIN_R = 2.6

/** lands/china/rides.ts carousel() 的 rings（桌面三圈 / 移动一圈）镜像，单测与座表互锁。 */
export const CAROUSEL_RINGS = {
  desk: [[3.3, 6], [4.75, 8], [6.15, 10]] as const,
  mobile: [[5.6, 10]] as const,
}

/** 每座：方位（转盘系）与吊臂偏角的 cos / sin（mount 时按档预算，帧内零分配）。 */
let spotA = new Float64Array(0)
/** 本档马数（座表前 spotH 座是马背）。 */
let spotH = 0
let spotC = new Float64Array(0)
let spotS = new Float64Array(0)

/** 骑手半径 R 处让镜头水平落点 ≥ CAROUSEL_CAM_MIN_R 的偏角（余弦定理：r² = R² − 2Rh·cos s + h²）。 */
export function carouselSkew(R: number, h = CAROUSEL_ORBIT_M): number {
  const c = (R * R + h * h - CAROUSEL_CAM_MIN_R * CAROUSEL_CAM_MIN_R) / (2 * R * h)
  return c >= 1 ? CAROUSEL_ORBIT_SKEW : Math.max(CAROUSEL_ORBIT_SKEW, Math.acos(Math.max(-1, c)))
}

/** 按档切座表（mount 时调；片区同档同式）。未 mount 先读时惰性按桌面档建表（只建一次）。 */
export function setCarouselCamTier(mobile: boolean): void {
  const spots = mobile ? carouselSeatSpots(CAROUSEL_RINGS.mobile, false) : carouselSeatSpots(CAROUSEL_RINGS.desk, true)
  spotA = new Float64Array(spots.length)
  spotC = new Float64Array(spots.length)
  spotS = new Float64Array(spots.length)
  spotH = spots.filter(sp => sp.horse).length
  spots.forEach((sp, k) => {
    // 眼位极坐标（座位回调同式）：马上外移 0.15、沿前进方向后退 0.28 → 半径 hypot(r, back)、方位角少 atan2(back, r)
    const r = sp.r + (sp.horse ? 0.15 : 0)
    const back = sp.horse ? 0.28 : 0
    const s = carouselSkew(Math.hypot(r, back))
    spotA[k] = sp.a - Math.atan2(back, r)
    spotC[k] = Math.cos(s)
    spotS[k] = Math.sin(s)
  })
}

/**
 * 环绕首选吊臂角（世界系 yaw，同 player.yaw：相机在眼位 (sin p, ·, cos p) 方向）。t = 园区时钟（与座位回调同一个 clock）。纯函数、零分配。
 * 骑手方位 A = 转盘角 + 座位角：径向外 (sin A, cos A)，前进方向 (cos A, −sin A)；吊臂 = 径向内 · cos s + 前进 · sin s。
 */
export function carouselOrbitYaw(slot: number, t = 0): number | null {
  if (!spotA.length) setCarouselCamTier(false)
  const n = spotA.length
  if (!Number.isFinite(t) || !n) return null
  const k = Math.max(0, Math.floor(Number.isFinite(slot) ? slot : 0)) % n
  const A = carouselState(t).angle + spotA[k]
  const sa = Math.sin(A)
  const ca = Math.cos(A)
  return Math.atan2(-sa * spotC[k] + ca * spotS[k], -ca * spotC[k] - sa * spotS[k])
}

/** 本机玩家的环绕首选角：玩家分到马间站位时按 carouselSlotSwap 换到同序马背（与座位回调 / rider 同口径）。 */
export function carouselMyOrbitYaw(slot: number, t = 0): number | null {
  if (!spotA.length) setCarouselCamTier(false)
  return carouselOrbitYaw(carouselSlotSwap(slot, slot, spotH, spotA.length, false), t)
}
