// 笑满天触屏判定：跟主城输入模式单一事实来源（ui/input-mode.ts）走。
// 旧判定只看 (pointer: coarse) && !(any-pointer: fine)，部分安卓机 / 带笔的平板报 any-pointer: fine，
// 结果手机上露出桌面「W A S D 行走 / Shift 跑 …」键位条、也没摇杆。现在：手机 UA 或纯触屏媒体查询任一成立即触屏，
// 运行中手指一碰屏切触屏、真实键鼠切回桌面（input-mode 已滤掉触屏后的模拟鼠标）。
import { TOUCH_UI_QUERY, touchUi } from '../../ui/input-mode.ts'

/** 立即按当前模式回调一次，之后随 glol:input-mode 回调；返回解绑。 */
export function watchTouchMode(cb: (touch: boolean) => void): () => void {
  const media = typeof matchMedia === 'function' && matchMedia(TOUCH_UI_QUERY).matches
  cb(touchUi() || media)
  if (typeof window === 'undefined') return () => {}
  const on = (e: Event) => cb((e as CustomEvent<{ mode?: string }>).detail?.mode === 'touch')
  window.addEventListener('glol:input-mode', on)
  return () => window.removeEventListener('glol:input-mode', on)
}
