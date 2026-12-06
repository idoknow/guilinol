/**
 * D式漂移：NPC 上下车钩子（play/ride-flow rideMovingHook）的判定。
 * index.ts 的 kartHelm.pose 常挂：karts.ts 每次问第 k 辆乘坐车位姿时记下 (t, v1u, 大奖赛返回)；
 * 钩子只读这份记录，不碰 race.pose（它有接管 / 交还副作用）。
 * - 大奖赛接管中：返回值照抄（true = 出站 / 绕圈 / 进站，false = 停在车位等灯 / 已进位停好）；
 * - V1：本趟行程中按 v1AtBay 判（倒数 = false，离开车位 = true）；跑满全程（u ≥ kartSlotDuration）= 进位停好 false
 *   （6 号车终点离车位 4.5 cm，v1AtBay 的 1 mm 判不中，按全程时长兜住）；没这一趟 = null；
 * - 记录过期（车没在画、也没人读座）= null，宿主照 rideS 计时。
 */
import { KART_SEATS, kartSlotDuration } from '../../lands/europe/kart.ts'
import { v1AtBay } from './race.ts'

/** 记录超过这么久没更新算过期（秒）。 */
export const KART_LOG_STALE_S = 0.5

/** 本批座位号 → 车号（同 karts.ts registerSeat：clamp 到 0..KART_SEATS−1，再按本档车数取模）。 */
export function kartOfSlot(slot: number, seats: number): number {
  return Math.max(0, Math.min(KART_SEATS - 1, Math.floor(slot) || 0)) % Math.max(1, seats)
}

/** raceRes：−1 = 大奖赛没接管（照 V1），0 = 停在车位，1 = 在跑。 */
export function kartNpcMoving(k: number, t: number, logT: number, v1u: number, raceRes: number): boolean | null {
  if (!(Math.abs(t - logT) <= KART_LOG_STALE_S)) return null
  if (raceRes >= 0) return raceRes === 1
  if (!Number.isFinite(v1u)) return null
  return v1u < kartSlotDuration(k) && !v1AtBay(k, v1u)
}
