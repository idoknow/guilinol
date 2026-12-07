import {touchUi} from '../ui/input-mode'

/** IDOK-943: P 档 / 边撑锁车时的提示。手机上电动车没有刹车键（踏板只在桌面显示），刹车 = 摇杆往回拉；P / 边撑键在仪表匾上。 */
export function parkHint(parkActive: boolean): string {
  const touch = typeof matchMedia === 'function' && touchUi()
  if (parkActive) {
    return touch
      ? 'P 档锁车中 · 摇杆先往回拉一下（刹车）或点仪表上的「P」解锁，再往前推'
      : 'P 档防误拧保护中 · 轻捏刹车(S) / 按 P / 按 1-4 解锁出发'
  }
  return touch
    ? '边撑已放下 · 摇杆先往回拉一下（刹车）或点仪表上的「边撑」收起'
    : '边撑已放下 · 按 K 或轻捏刹车(S) 收起边撑'
}
