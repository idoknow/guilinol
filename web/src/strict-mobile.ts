import {isMobileDevice} from './lib/gpu-probe'

/**
 * 手机 / 平板判定（IDOK-235 / IDOK-672）：触屏笔记本（电脑 UA + 精细指针）不算。
 * 手机 UA 优先：带手写笔（S Pen、M-Pen）或接过蓝牙鼠标的手机报 any-pointer: fine，只看媒体查询会被当成电脑，
 * 拿到电脑的渲染距离和流式预算。
 */
export function isStrictMobileDevice(): boolean {
  if (typeof matchMedia !== 'function') return false
  const coarseOnly = matchMedia('(pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches
  if (coarseOnly || typeof navigator === 'undefined') return coarseOnly
  const uaData = (navigator as Navigator & {userAgentData?: {mobile?: boolean}}).userAgentData
  return isMobileDevice(navigator.userAgent || '', uaData, false, navigator.maxTouchPoints ?? 0)
}
