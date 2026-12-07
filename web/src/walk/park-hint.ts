import {touchUi} from '../ui/input-mode'

/** IDOK-943: P 档 / 边撑锁车时的提示。触屏玩家没有 S/P/K 键，提示要指到屏幕上的刹车键和 P 键。 */
export function parkHint(parkActive: boolean): string {
  const touch = typeof matchMedia === 'function' && touchUi()
  if (parkActive) {
    return touch
      ? 'P 档保护中，车不会走 · 按住「刹车」片刻或点「P」键解锁，再推摇杆/踩油门'
      : 'P 档防误拧保护中 · 轻捏刹车(S) / 按 P / 按 1-4 解锁出发'
  }
  return touch ? '边撑已放下，车不会走 · 按住「刹车」片刻或点边撑键收起' : '边撑已放下 · 按 K 或轻捏刹车(S) 收起边撑'
}
